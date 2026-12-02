-- Gardien des missions : orphelines, figées (plafond par journal), non réclamées, annulation par la direction.
begin;
create function public.t_vieillir(p uuid, d interval default interval '5 hours') returns void language plpgsql as $f$
begin
  set local session_replication_role = replica;
  update public.ai_agent_tasks set updated_at = now() - d where id = p;
  set local session_replication_role = origin;
end $f$;
do $test$
declare v_dir uuid := gen_random_uuid(); v_dept text; v_dg uuid; v_ag uuid; v_ag2 uuid; v_t1 uuid; v_t2 uuid; v_t3 uuid; v_t4 uuid; r jsonb; v_n int; v_ok boolean;
begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  select id into v_dept from public.ai_departments order by id limit 1;
  if v_dept is null then insert into public.ai_departments(id, nom, mission, couleur) values ('test_gar', 'Département test gardien', 'Test', '#000000') returning id into v_dept; end if;
  select id into v_dg from public.ai_agents where niveau = 1 and archived_at is null order by created_at limit 1;
  if v_dg is null then insert into public.ai_agents(code, nom, fonction, departement_id, niveau) values ('test_gar_dg', 'DG test', 'Direction', v_dept, 1) returning id into v_dg; end if;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id) values ('test_gar_a1', 'Agent actif', 'Test', v_dept, 2, v_dg) returning id into v_ag;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id) values ('test_gar_a2', 'Agent suspendu', 'Test', v_dept, 2, v_dg) returning id into v_ag2;
  update public.ai_agents set etat = 'actif' where id = v_ag;
  insert into public.ai_agent_tasks(agent_id, type, titre, description, statut, priorite) values (v_ag2, 'mission', 'Mission orpheline test', 'Description de test', 'a_faire', 3) returning id into v_t1;
  update public.ai_agents set etat = 'suspendu' where id = v_ag2;   -- suspendu APRÈS la création de sa mission (le moteur refuse d'en créer pour un agent suspendu)
  insert into public.ai_agent_tasks(agent_id, type, titre, description, statut, priorite, started_at) values (v_ag, 'mission', 'Mission figée test', 'Description de test', 'en_cours', 3, now()) returning id into v_t2;
  insert into public.ai_agent_tasks(agent_id, type, titre, description, statut, priorite, echeance) values (v_ag, 'mission', 'Mission non réclamée test', 'Description de test', 'a_faire', 3, now() - interval '3 days') returning id into v_t3;
  perform public.t_vieillir(v_t1); perform public.t_vieillir(v_t2); perform public.t_vieillir(v_t3, interval '3 days');

  r := public.ai_missions_gardien();
  if (r ->> 'orphelines_annulees')::int < 1 then raise exception 'Orpheline non annulée : %', r; end if;
  if (select statut from public.ai_agent_tasks where id = v_t1) <> 'annulee' then raise exception 'Statut annulee attendu'; end if;
  if (select statut from public.ai_agent_tasks where id = v_t2) <> 'bloquee' then raise exception 'Figée -> bloquée attendu'; end if;
  if (select statut from public.ai_agent_tasks where id = v_t3) <> 'a_faire' then raise exception 'Non réclamée : jamais annulée'; end if;
  if (select count(*) from public.ai_incidents where task_id = v_t3 and type = 'mission_non_reclamee') <> 1 then raise exception 'Un incident attendu'; end if;

  -- idempotence : l'incident n'est pas dupliqué
  perform public.ai_missions_gardien();
  if (select count(*) from public.ai_incidents where task_id = v_t3 and type = 'mission_non_reclamee') <> 1 then raise exception 'Incident dupliqué'; end if;

  -- plafond de 3 figements, compté dans le JOURNAL : la 4e fois la mission est clôturée avec décision
  for i in 1..2 loop
    update public.ai_agent_tasks set statut = 'en_cours' where id = v_t2; perform public.t_vieillir(v_t2);
    perform public.ai_missions_gardien();
  end loop;
  update public.ai_agent_tasks set statut = 'en_cours', progression = '' where id = v_t2; perform public.t_vieillir(v_t2);   -- le texte est effacé : le journal fait foi
  perform public.ai_missions_gardien();
  if (select statut from public.ai_agent_tasks where id = v_t2) <> 'echouee' then raise exception 'Après 3 figements : échouée attendu, obtenu %', (select statut from public.ai_agent_tasks where id = v_t2); end if;
  if not exists (select 1 from public.ai_incidents where task_id = v_t2 and type = 'decision_requise') then raise exception 'Décision du président attendue'; end if;

  -- annulation par la direction ; refus pour un non-direction ; mission déjà clôturée
  insert into auth.users(id) values (v_dir);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction gardien', 'direction');
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  r := public.ai_mission_annuler(v_t3, 'doublon');
  if not (r ->> 'ok')::boolean or (select statut from public.ai_agent_tasks where id = v_t3) <> 'annulee' then raise exception 'Annulation attendue : %', r; end if;
  r := public.ai_mission_annuler(v_t3);
  if (r ->> 'ok')::boolean then raise exception 'Mission déjà clôturée : refus attendu'; end if;
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  v_ok := false; begin perform public.ai_mission_annuler(v_t3); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Non-direction : refus attendu'; end if;
  v_ok := false; begin perform public.ai_missions_gardien(); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Gardien réservé au service'; end if;
end
$test$;
rollback;
