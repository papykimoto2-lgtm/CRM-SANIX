-- Test d'intégration Mémoire agents V2 : filtre d'écriture, plafond archivé, recherche qualifiée.
begin;

do $test$
declare
  v_dept text; v_manager uuid; v_agent uuid; v_txt text; v_n int; v_arch int; r record;
begin
  select id into v_dept from public.ai_departments order by id limit 1;
  if v_dept is null then
    insert into public.ai_departments(id, nom, mission, couleur) values ('test_mem', 'Département test mémoire', 'Test', '#000000') returning id into v_dept;
  end if;
  select id into v_manager from public.ai_agents where niveau = 1 and archived_at is null order by created_at limit 1;
  if v_manager is null then
    insert into public.ai_agents(code, nom, fonction, departement_id, niveau)
    values ('test_mem_dg', 'DG test mémoire', 'Direction test', v_dept, 1) returning id into v_manager;
  end if;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id)
  values ('test_mem_agent', 'Agent test mémoire', 'Agent de test', v_dept, 3, v_manager) returning id into v_agent;

  -- Filtre d'écriture : secrets, e-mails, téléphones masqués ; montants intacts.
  insert into public.ai_agent_memory(agent_id, contenu)
  values (v_agent, 'Contact jean@exemple.ci au +225 07 07 07 07 07 et 0707070707, mot de passe: abc123, budget 1 000 000 000 FCFA')
  returning contenu into v_txt;
  if v_txt like '%jean@exemple.ci%' or v_txt like '%abc123%' or v_txt like '%0707070707%' or v_txt like '%+225 07%' then
    raise exception 'Mémoire : données sensibles non masquées : %', v_txt;
  end if;
  if v_txt not like '%1 000 000 000 FCFA%' then raise exception 'Mémoire : un montant a été masqué à tort : %', v_txt; end if;

  -- Plafond : 300 souvenirs manuels par agent, éviction archivée.
  insert into public.ai_agent_memory(agent_id, contenu, importance)
  select v_agent, 'Souvenir de test numéro ' || g, 1 from generate_series(1, 305) g;
  select count(*) into v_n from public.ai_agent_memory where agent_id = v_agent and task_id is null and source is null;
  if v_n <> 300 then raise exception 'Mémoire : plafond de 300 attendu, % trouvés', v_n; end if;
  select count(*) into v_arch from public.ai_agent_memory_archive where agent_id = v_agent and motif = 'Plafond de mémoire atteint';
  if v_arch < 6 then raise exception 'Mémoire : évictions non archivées (%)', v_arch; end if;

  -- Recherche qualifiée : statut et fiabilité présents, non validé plafonné à 49.
  select * into r from public.ai_memoire_recherche_interne(v_agent, 'Souvenir de test numéro', 3) limit 1;
  if r.statut is null or r.fiabilite is null or r.fiabilite > 49 then
    raise exception 'Mémoire : recherche non qualifiée (statut %, fiabilité %)', r.statut, r.fiabilite;
  end if;
end
$test$;

rollback;
