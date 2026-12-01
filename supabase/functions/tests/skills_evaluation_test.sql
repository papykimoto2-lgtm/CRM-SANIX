-- Test d'intégration Skills Engine V4 : revue humaine, preuves et idempotence.
begin;

do $test$
declare
  v_manager uuid;
  v_agent uuid;
  v_task uuid;
  v_skill text := 'test_skill_v4_evidence';
  v_dept text;
  v_eval jsonb;
  v_count integer;
  v_score smallint;
  v_resultat text;
  v_proof jsonb;
  v_task2 uuid;
  v_task3 uuid;
  v_ok boolean;
begin
  select id into v_dept from public.ai_departments order by id limit 1;
  if v_dept is null then
    insert into public.ai_departments(id, nom, mission, couleur) values ('test_v4', 'Département test V4', 'Test', '#000000') returning id into v_dept;
  end if;
  select id into v_manager from public.ai_agents
  where niveau = 1 and archived_at is null
  order by created_at limit 1;
  if v_manager is null then
    insert into public.ai_agents(code, nom, fonction, departement_id, niveau)
    values ('test_skills_v4_dg', 'DG test V4', 'Direction test', v_dept, 1)
    returning id into v_manager;
  end if;

  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id)
  values ('test_skills_v4_agent', 'Agent test V4', 'Agent de test', v_dept, 3, v_manager)
  returning id into v_agent;

  insert into public.ai_skills(code, nom, description, contenu, actif, statut_validation)
  values (v_skill, 'Compétence test V4', 'Compétence utilisée par le test V4.', 'Méthode de test documentée : contrôler les entrées, vérifier les résultats et conserver les preuves.', true, 'validee');

  insert into public.ai_agent_skills(agent_id, skill_code, ordre)
  values (v_agent, v_skill, 1);

  insert into public.ai_agent_tasks(agent_id, type, titre, description, priorite, statut, started_at, finished_at, rapport, resultats, cout_usd)
  values (v_agent, 'mission', 'Mission test V4', 'Vérifier la traçabilité de l''évaluation.', 3, 'terminee',
    now() - interval '2 minutes', now(), 'Rapport de test vérifiable.', '["Résultat de test confirmé"]'::jsonb, 0.012)
  returning id into v_task;

  insert into public.ai_task_skill_links(task_id, agent_id, skill_code, skill_version, linked_by)
  values (v_task, v_agent, v_skill, 1, 'test');

  v_eval := public.ai_skill_record_task_evaluation(v_task, 70::smallint, 'Revue humaine : résultat partiel, méthode correcte.', v_manager);
  if (v_eval->>'evaluations_creees')::integer <> 1 then
    raise exception 'V4 : une compétence liée devait être évaluée, reçu %', v_eval;
  end if;

  select count(*), max(score), max(resultat), (array_agg(preuves))[1]
    into v_count, v_score, v_resultat, v_proof
  from public.ai_skill_evaluations where task_id = v_task and skill_code = v_skill;
  if v_count <> 1 or v_score <> 70 or v_resultat <> 'partiel' then
    raise exception 'V4 : première évaluation incorrecte (count %, score %, résultat %)', v_count, v_score, v_resultat;
  end if;
  if v_proof->0->>'source' <> 'revue_humaine' or v_proof->0->>'rapport' <> 'Rapport de test vérifiable.' then
    raise exception 'V4 : les preuves de la mission ne sont pas conservées : %', v_proof;
  end if;

  v_eval := public.ai_skill_record_task_evaluation(v_task, 92::smallint, 'Revue humaine mise à jour : résultat excellent.', v_manager);
  select count(*), max(score), max(resultat)
    into v_count, v_score, v_resultat
  from public.ai_skill_evaluations where task_id = v_task and skill_code = v_skill;
  if v_count <> 1 or v_score <> 92 or v_resultat <> 'reussi' then
    raise exception 'V4 : la réévaluation doit mettre à jour la ligne existante, pas la dupliquer';
  end if;

  -- Négatifs : mission non clôturée, score hors plage, commentaire absent.
  insert into public.ai_agent_tasks(agent_id, type, titre, description, priorite, statut)
  values (v_agent, 'mission', 'Mission ouverte V4', 'Non clôturée.', 3, 'a_faire') returning id into v_task2;
  v_ok := false;
  begin perform public.ai_skill_record_task_evaluation(v_task2, 50::smallint, 'Commentaire valide', v_manager);
  exception when others then v_ok := true; end;
  if not v_ok then raise exception 'V4 : une mission non clôturée ne doit pas être évaluable'; end if;
  v_ok := false;
  begin perform public.ai_skill_record_task_evaluation(v_task, 101::smallint, 'Commentaire valide', v_manager);
  exception when others then v_ok := true; end;
  if not v_ok then raise exception 'V4 : score > 100 doit être refusé'; end if;
  v_ok := false;
  begin perform public.ai_skill_record_task_evaluation(v_task, 50::smallint, '  ', v_manager);
  exception when others then v_ok := true; end;
  if not v_ok then raise exception 'V4 : commentaire vide doit être refusé'; end if;

  -- Aucune compétence liée → 0 évaluation ; mission bloquée → non_applicable.
  insert into public.ai_agent_tasks(agent_id, type, titre, description, priorite, statut)
  values (v_agent, 'mission', 'Mission sans lien V4', 'Aucune compétence.', 3, 'terminee') returning id into v_task3;
  v_eval := public.ai_skill_record_task_evaluation(v_task3, 80::smallint, 'Revue sans compétence liée.', v_manager);
  if (v_eval->>'evaluations_creees')::integer <> 0 then
    raise exception 'V4 : aucune compétence liée → 0 évaluation, reçu %', v_eval;
  end if;
  update public.ai_agent_tasks set statut = 'bloquee' where id = v_task;
  perform public.ai_skill_record_task_evaluation(v_task, 90::smallint, 'Bloquée par dépendance externe.', v_manager);
  select resultat into v_resultat from public.ai_skill_evaluations where task_id = v_task and skill_code = v_skill;
  if v_resultat <> 'non_applicable' then
    raise exception 'V4 : mission bloquée → non_applicable, reçu %', v_resultat;
  end if;
  -- V5 : la suppression d'une compétence évaluée est refusée (preuves conservées).
  v_ok := false;
  begin delete from public.ai_skills where code = v_skill;
  exception when foreign_key_violation then v_ok := true; end;
  if not v_ok then raise exception 'V5 : une compétence évaluée ne doit pas être supprimable'; end if;

  -- V5 : un nouveau rattachement ne réécrit pas la version d'origine.
  update public.ai_skills set contenu = contenu || ' Étape supplémentaire.' where code = v_skill;
  perform public.ai_task_link_skill(v_task, v_skill, 'test');
  if (select skill_version from public.ai_task_skill_links where task_id = v_task and skill_code = v_skill) <> 1 then
    raise exception 'V5 : la version liée à la mission doit rester celle d''origine';
  end if;
end
$test$;

rollback;
