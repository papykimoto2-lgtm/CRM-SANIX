-- Test d'intégration Agents experts V2 : périmètre de transmission, auteur « agent », plafond de rapports.
begin;

do $test$
declare
  v_dept text; v_dg uuid; v_d1 uuid; v_d2 uuid; v_a uuid; v_a2 uuid; v_b uuid; v_task uuid; v_ok boolean; v_n int; v_r jsonb;
begin
  select id into v_dept from public.ai_departments order by id limit 1;
  if v_dept is null then
    insert into public.ai_departments(id, nom, mission, couleur) values ('test_exp', 'Département test experts', 'Test', '#000000') returning id into v_dept;
  end if;
  select id into v_dg from public.ai_agents where niveau = 1 and archived_at is null order by created_at limit 1;
  if v_dg is null then
    insert into public.ai_agents(code, nom, fonction, departement_id, niveau) values ('test_exp_dg', 'DG test', 'Direction', v_dept, 1) returning id into v_dg;
  end if;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id) values ('test_exp_d1', 'Directeur 1', 'Direction 1', v_dept, 2, v_dg) returning id into v_d1;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id) values ('test_exp_d2', 'Directeur 2', 'Direction 2', v_dept, 2, v_dg) returning id into v_d2;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id, mode_execution, outils)
    values ('test_exp_a', 'Agent A', 'Agent A', v_dept, 3, v_d1, 'abonnement', array['transmettre', 'rapport_president']) returning id into v_a;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id) values ('test_exp_a2', 'Agent A2', 'Agent A2', v_dept, 3, v_d1) returning id into v_a2;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id) values ('test_exp_b', 'Agent B', 'Agent B', v_dept, 3, v_d2) returning id into v_b;

  -- Périmètre : A voit sa direction (D1, A, A2), pas celle de D2.
  if not exists (select 1 from public.ai_collab_scope(v_a) s where s = v_a2) then raise exception 'Experts : A2 doit être dans le périmètre de A'; end if;
  if exists (select 1 from public.ai_collab_scope(v_a) s where s = v_b) then raise exception 'Experts : B ne doit pas être dans le périmètre de A'; end if;

  insert into public.ai_agent_tasks(agent_id, type, titre, description, priorite, statut, started_at)
  values (v_a, 'mission', 'Mission test experts', 'Test des outils.', 3, 'en_cours', now()) returning id into v_task;

  v_ok := false; begin perform public.ai_abonnement_transmettre(v_task, 'test_exp_b', 'Objet', 'Contenu de transmission suffisamment long.'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Experts : transmission hors direction doit être refusée'; end if;
  v_ok := false; begin perform public.ai_abonnement_transmettre(v_task, 'test_exp_d1', 'Objet', 'Contenu de transmission suffisamment long.'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Experts : transmission à un directeur doit être refusée'; end if;
  v_ok := false; begin perform public.ai_abonnement_transmettre(v_task, 'test_exp_a', 'Objet', 'Contenu de transmission suffisamment long.'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Experts : transmission à soi-même doit être refusée'; end if;
  v_r := public.ai_abonnement_transmettre(v_task, 'test_exp_a2', 'Objet', 'Contenu de transmission suffisamment long.');
  if (v_r->>'ok') <> 'true' then raise exception 'Experts : transmission dans la direction attendue, reçu %', v_r; end if;

  -- Rapport : auteur « agent » avec l'agent émetteur ; jamais « directeur ».
  v_r := public.ai_abonnement_rapport_president(v_task, 'Résultat chiffré de test : 12 fiches créées, 3 prospects chauds à contacter en priorité.');
  if not exists (select 1 from public.ai_executive_messages where id = (v_r->>'message_id')::bigint and auteur = 'agent' and agent_id = v_a) then
    raise exception 'Experts : le rapport doit être publié avec auteur agent et agent_id';
  end if;

  -- Plafond de 5 rapports par 24 h et par agent.
  insert into public.ai_executive_messages(auteur, agent_id, contenu, canal, wa_statut)
  select 'agent', v_a, 'Rapport de test ' || g, 'bureau', 'hors_fenetre' from generate_series(1, 5) g;
  v_ok := false;
  begin perform public.ai_abonnement_rapport_president(v_task, 'Nouveau rapport de test dépassant le plafond quotidien autorisé.');
  exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Experts : le plafond quotidien de rapports doit s''appliquer'; end if;

  -- Point du jour : idempotent sur 12 h.
  v_r := to_jsonb(public.ai_publier_point_du_jour('Point du jour de test : activité, résultats et décisions attendues de la journée.'));
  select count(*) into v_n from public.ai_executive_messages where contenu like 'POINT DU JOUR%';
  perform public.ai_publier_point_du_jour('Second point du jour de test : ne doit pas créer de deuxième message dans les 12 heures.');
  if (select count(*) from public.ai_executive_messages where contenu like 'POINT DU JOUR%') <> v_n then
    raise exception 'Experts : le point du jour ne doit être publié qu''une fois par 12 h';
  end if;
end
$test$;

rollback;
