-- Test d'intégration Skills Engine V6 : suggestion, lacunes, maîtrise.
begin;
set local request.jwt.claim.role = 'service_role';

do $test$
declare
  v_dept text; v_dg uuid; v_a uuid; v_b uuid; v_skill text := 'test_v6_devis_commercial'; v_n int; v_row record;
begin
  select id into v_dept from public.ai_departments order by id limit 1;
  if v_dept is null then
    insert into public.ai_departments(id, nom, mission, couleur) values ('test_v6', 'Département test V6', 'Test', '#000000') returning id into v_dept;
  end if;
  select id into v_dg from public.ai_agents where niveau = 1 and archived_at is null order by created_at limit 1;
  if v_dg is null then
    insert into public.ai_agents(code, nom, fonction, departement_id, niveau) values ('test_v6_dg', 'DG test V6', 'Direction', v_dept, 1) returning id into v_dg;
  end if;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id) values ('test_v6_a', 'Agent A V6', 'Agent A', v_dept, 3, v_dg) returning id into v_a;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id) values ('test_v6_b', 'Agent B V6', 'Agent B', v_dept, 3, v_dg) returning id into v_b;
  insert into public.ai_skills(code, nom, description, contenu, actif, statut_validation)
  values (v_skill, 'Devis commercial', 'Rédiger un devis commercial structuré pour un client.',
          'Méthode de test : recueillir le besoin du client, calculer le devis sur la grille officielle, vérifier les conditions, puis faire valider le devis commercial avant envoi.', true, 'validee');
  insert into public.ai_agent_skills(agent_id, skill_code, ordre) values (v_a, v_skill, 1);

  -- Suggestion : pertinente pour un devis, absente pour un sujet sans rapport.
  if not exists (select 1 from public.ai_skills_suggest('Préparer un devis commercial pour un client', v_a, 3, true, 0.1) where skill_code = v_skill) then
    raise exception 'V6 : la compétence devis doit être suggérée';
  end if;
  if exists (select 1 from public.ai_skills_suggest('Réparer la plomberie du bâtiment administratif', v_a, 3, true, 0.15) where skill_code = v_skill) then
    raise exception 'V6 : aucune suggestion attendue pour un sujet sans rapport';
  end if;
  -- Agent B n'a pas la compétence : rien parmi les affectées, mais visible hors portefeuille.
  if exists (select 1 from public.ai_skills_suggest('Préparer un devis commercial', v_b, 3, true, 0.1) where skill_code = v_skill) then
    raise exception 'V6 : une compétence non affectée ne doit pas être suggérée en mode portefeuille';
  end if;
  if not exists (select 1 from public.ai_skills_suggest('Préparer un devis commercial', v_b, 3, false, 0.1) where skill_code = v_skill) then
    raise exception 'V6 : la recherche hors portefeuille doit trouver la compétence';
  end if;

  -- Lacunes : B traite deux missions de devis sans la compétence ; une mission sans compétence pertinente.
  insert into public.ai_agent_tasks(agent_id, type, titre, description, priorite, statut, started_at, finished_at, rapport, resultats, cout_usd)
  select v_b, 'mission', 'Devis commercial client ' || g, 'Rédiger un devis commercial pour le client ' || g, 3, 'terminee',
         now() - interval '2 minutes', now(), 'Rapport de test vérifiable.', '["ok"]'::jsonb, 0.01 from generate_series(1, 2) g;
  insert into public.ai_agent_tasks(agent_id, type, titre, description, priorite, statut, started_at, finished_at, rapport, resultats, cout_usd)
  values (v_b, 'mission', 'Zzxqv plomberie xylophone', 'Zzxqv plomberie xylophone sans rapport', 3, 'terminee', now() - interval '2 minutes', now(), 'Rapport de test vérifiable.', '["ok"]'::jsonb, 0.01);
  select count(*) into v_n from public.ai_skill_gaps(30) where kind = 'non_affectee' and skill_code = v_skill and agent_id = v_b;
  if v_n <> 1 then raise exception 'V6 : lacune non affectée attendue pour B, % trouvée(s)', v_n; end if;
  if not exists (select 1 from public.ai_skill_gaps(30) where kind = 'manquante' and exemple like 'Zzxqv%') then
    raise exception 'V6 : la mission sans compétence pertinente doit apparaître comme manquante';
  end if;

  -- Maîtrise : 5 réussites à 90 → expert ; non_applicable ignoré.
  insert into public.ai_skill_evaluations(skill_code, skill_version, agent_id, resultat, score, latence_ms, cout_usd)
  select v_skill, 1, v_a, 'reussi', 90, 1000 * g, 0.01 from generate_series(1, 5) g;
  insert into public.ai_skill_evaluations(skill_code, skill_version, agent_id, resultat, score) values (v_skill, 1, v_a, 'non_applicable', 0);
  select * into v_row from public.ai_skill_stats(90) where skill_code = v_skill and agent_id = v_a;
  if v_row.evaluations <> 5 or v_row.niveau <> 'expert' or v_row.taux_reussite <> 100 or v_row.latence_moyenne_ms <> 3000 then
    raise exception 'V6 : statistiques inattendues (%, %, %, %)', v_row.evaluations, v_row.niveau, v_row.taux_reussite, v_row.latence_moyenne_ms;
  end if;
  if public.ai_skill_mastery_level(3, 70) <> 'confirme' or public.ai_skill_mastery_level(1, 50) <> 'apprentissage' or public.ai_skill_mastery_level(0, null) <> 'non_evalue' then
    raise exception 'V6 : niveaux de maîtrise inattendus';
  end if;

  -- V7 : proposition avec conditions, lecture par la direction, revue qui copie tests et conditions.
  declare v_prop uuid; v_op uuid := gen_random_uuid(); v_op2 uuid := gen_random_uuid(); v_res text;
  begin
    insert into auth.users(id) values (v_op), (v_op2);
    insert into public.ai_operators(user_id, nom, role) values (v_op, 'Direction test V7', 'direction'), (v_op2, 'Direction bis V7', 'direction');
    v_prop := public.ai_skill_propose('test_v7_relance_douce', 'Relance douce test', 'Relancer un prospect avec tact et sans pression.',
      'Méthode de test : relire l''historique, proposer une relance courte, respecter le refus et ne jamais relancer plus de trois fois sans réponse.', 'communication',
      'Lacune constatée sur les relances sans réponse.', '["cas 1"]'::jsonb, '["test acceptation 1"]'::jsonb, v_a, '["Jamais après un STOP", "Validation du président avant envoi"]'::jsonb);
    if not exists (select 1 from public.ai_skill_proposals_list() where id = v_prop and agent_nom = 'Agent A V6') then raise exception 'V7 : la proposition doit être listée avec son agent'; end if;
    v_res := public.ai_skill_review_proposal(v_prop, 'approuver', v_op, 'Validée en test.');
    if v_res <> 'test_v7_relance_douce' then raise exception 'V7 : approbation attendue, reçu %', v_res; end if;
    if not exists (select 1 from public.ai_skills where code = 'test_v7_relance_douce' and jsonb_array_length(conditions_usage) = 2 and jsonb_array_length(tests_acceptation) = 1) then
      raise exception 'V7 : conditions d''utilisation et tests doivent être copiés dans la compétence publiée';
    end if;
    -- Lecture directe de ai_skill_evaluations : direction oui, commercial non (politique RLS).
    declare v_com uuid := gen_random_uuid(); v_vus int;
    begin
      insert into auth.users(id) values (v_com);
      insert into public.ai_operators(user_id, nom, role) values (v_com, 'Commercial test V7', 'commercial');
      perform set_config('request.jwt.claim.sub', v_op::text, true);
      set local role authenticated;
      select count(*) into v_vus from public.ai_skill_evaluations;
      reset role;
      if v_vus < 5 then raise exception 'V7 : la direction doit lire les évaluations, % vues', v_vus; end if;
      perform set_config('request.jwt.claim.sub', v_com::text, true);
      set local role authenticated;
      select count(*) into v_vus from public.ai_skill_evaluations;
      reset role;
      if v_vus <> 0 then raise exception 'V7 : un commercial ne doit voir aucune évaluation, % vues', v_vus; end if;
    end;
  end;

  -- Sans rôle direction ni service : refus.
  reset role;
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin perform * from public.ai_skill_stats(90); raise exception 'V6 : accès non autorisé accepté';
  exception when sqlstate '42501' then null; end;
end
$test$;

rollback;
