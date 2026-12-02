-- Tests de continuité de mémoire (mission critique) : persistance, récupération, mémoire d'équipe cloisonnée, honnêteté, traçabilité.
begin;
do $test$
declare
  v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid(); v_com uuid := gen_random_uuid();
  v_dg uuid; v_sales uuid; v_dir2 uuid; v_ag1 uuid; v_ag2 uuid; v_ag3 uuid;
  r jsonb; v_id bigint; v_n int; v_ok boolean; v_txt text; v_conv1 uuid; v_conv2 uuid;
begin
  insert into auth.users(id) values (v_a), (v_b), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_a, 'Direction A', 'direction'), (v_b, 'Direction B', 'direction'), (v_com, 'Commercial', 'commercial');
  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- ───── TEST 1 : l'information donnée hier est retrouvée « demain » (nouvelle session, hors fil récent) ─────
  v_id := public.ai_jarvis_fil_ecrire(v_a, 'user', 'Nous avons décidé de faire évoluer le Skills Engine vers une architecture de sélection intelligente des agents. La priorité est de terminer V4 avant V5.', 'llm', 'message', 'session-hier');
  perform public.ai_jarvis_fil_ecrire(v_a, 'assistant', 'Noté : sélection intelligente des agents, V4 avant V5.', 'llm', 'message', 'session-hier');
  perform public.ai_jarvis_fil_ecrire(v_a, 'user', 'Combien de prospects avons-nous créés ce matin ?', 'llm', 'message', 'session-hier');
  update public.ai_jarvis_fil set created_at = date_trunc('day', now()) - interval '23 hours' where user_id = v_a;   -- « hier » (01 h, plus de 12 h avant maintenant)
  if (select count(*) from public.ai_jarvis_fil_lire(v_a, 16)) <> 0 then raise exception 'T1 : hier est hors du fil récent (12 h)'; end if;
  r := public.ai_jarvis_rappel(v_a, 'Rappelle-moi ce que nous avions décidé hier concernant les compétences des agents',
         date_trunc('day', now()) - interval '1 day', date_trunc('day', now()), '{}');
  if not exists (select 1 from jsonb_array_elements(r -> 'anciens') x where x ->> 'extrait' like '%V4 avant V5%' and x ->> 'extrait' like '%Skills Engine%') then raise exception 'T1 : la décision doit être retrouvée : %', r; end if;
  if not exists (select 1 from jsonb_array_elements(r -> 'anciens') x where x ->> 'ref' = 'msg#' || v_id) then raise exception 'T1 : référence msg#% attendue', v_id; end if;

  -- ───── TEST 5 : question dépendant d'une discussion ancienne SANS fenêtre temporelle : recherche plein texte, pas de réponse générique ─────
  r := public.ai_jarvis_rappel(v_a, 'Où en est notre choix sur la sélection des agents pour le Skills Engine ?', null, null, '{}');
  if jsonb_array_length(r -> 'anciens') < 1 or (r -> 'anciens' -> 0 ->> 'extrait') not like '%Skills Engine%' then raise exception 'T5 : le message pertinent doit être classé en premier : %', r; end if;
  if exists (select 1 from jsonb_array_elements(r -> 'anciens') x where x ->> 'extrait' like '%prospects avons-nous créés%') then raise exception 'T5 : un message sans rapport ne doit pas remonter'; end if;
  -- exclusion des messages déjà dans le fil récent
  r := public.ai_jarvis_rappel(v_a, 'Skills Engine sélection agents', null, null, array[v_id]);
  if exists (select 1 from jsonb_array_elements(r -> 'anciens') x where x ->> 'ref' = 'msg#' || v_id) then raise exception 'T5 : un message exclu ne doit pas être renvoyé'; end if;

  -- ───── TEST 6 : rien de pertinent → listes vides (Jarvis dira qu'il ne retrouve pas) ─────
  r := public.ai_jarvis_rappel(v_a, 'Quel était le budget du voyage à Dakar ?', null, null, '{}');
  if (r -> 'nb' ->> 'anciens')::int <> 0 or (r -> 'nb' ->> 'dg')::int <> 0 then raise exception 'T6 : aucun souvenir ne doit être fabriqué : %', r; end if;
  r := public.ai_jarvis_rappel(v_a, '   ', null, null, '{}');
  if (r -> 'nb' ->> 'anciens')::int <> 0 then raise exception 'T6 : requête vide = aucun résultat'; end if;

  -- Isolation entre utilisateurs de la direction
  r := public.ai_jarvis_rappel(v_b, 'Skills Engine sélection agents', null, null, '{}');
  if (r -> 'nb' ->> 'anciens')::int <> 0 then raise exception 'T4 : le fil de A ne doit pas être visible de B'; end if;

  -- ───── TEST 2 : une tâche/action et son état survivent au « redémarrage » (nouvelle lecture, aucun état en mémoire) ─────
  perform public.ai_jarvis_fil_ecrire(v_a, 'assistant', '[Action exécutée] crm_update sur 3 fiches (statut) : mode confirme', 'llm', 'action', 'session-hier');
  r := public.ai_jarvis_rappel(v_a, 'où en est la mise à jour des fiches ?', null, null, '{}');
  if jsonb_array_length(r -> 'engagements') < 1 or (r -> 'engagements' -> 0 ->> 'extrait') not like '%crm_update%' then raise exception 'T2 : engagement/action à retrouver : %', r; end if;

  -- Conversation : continuité 12 h, rupture sans perte
  select conversation_id into v_conv1 from public.ai_jarvis_fil where user_id = v_a order by id desc limit 1;
  update public.ai_jarvis_fil set created_at = now() - interval '1 hour' where user_id = v_a;
  perform public.ai_jarvis_fil_ecrire(v_a, 'user', 'Reprenons : où en est V4 ?', 'llm', 'message', 'session-aujourdhui');
  select conversation_id into v_conv2 from public.ai_jarvis_fil where user_id = v_a order by id desc limit 1;
  if v_conv1 <> v_conv2 then raise exception 'Moins de 12 h : même conversation attendue'; end if;
  -- l'action (écrite plus de 12 h après la veille) a ouvert la conversation courante : action + « Reprenons » = 2 tours
  if (select count(*) from public.ai_jarvis_fil_lire(v_a, 16)) <> 2 then raise exception 'Le fil récent doit contenir exactement les tours de la conversation courante'; end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true); perform set_config('request.jwt.claim.sub', v_a::text, true);
  perform public.ai_jarvis_fil_nouvelle();
  perform set_config('request.jwt.claim.role', 'service_role', true);
  if (select count(*) from public.ai_jarvis_fil_lire(v_a, 16)) <> 0 then raise exception 'Après « nouvelle conversation », le fil récent doit être vide'; end if;
  select count(*) into v_n from public.ai_jarvis_fil where user_id = v_a and type <> 'rupture';
  if v_n < 5 then raise exception 'La rupture ne doit rien effacer (% messages)', v_n; end if;
  r := public.ai_jarvis_rappel(v_a, 'Skills Engine sélection agents', null, null, '{}');
  if jsonb_array_length(r -> 'anciens') < 1 then raise exception 'Après rupture, l''historique reste retrouvable par la recherche'; end if;
  perform public.ai_jarvis_fil_ecrire(v_a, 'user', 'Nouveau sujet', 'llm', 'message', 'session-3');
  select conversation_id into v_conv2 from public.ai_jarvis_fil where user_id = v_a order by id desc limit 1;
  if v_conv1 = v_conv2 then raise exception 'Après rupture : nouvelle conversation attendue'; end if;

  -- Secrets masqués, métadonnées bornées
  v_id := public.ai_jarvis_fil_ecrire(v_a, 'user', 'mot de passe: hunter2 et sk-abcdefghijklmnop', 'llm', 'message', 'session-3', '{"rappel":["msg#1"]}');
  select contenu into v_txt from public.ai_jarvis_fil where id = v_id;
  if v_txt like '%hunter2%' or v_txt like '%sk-abcdefghijklmnop%' then raise exception 'Secret non masqué : %', v_txt; end if;
  v_ok := false; begin perform public.ai_jarvis_fil_ecrire(v_a, 'user', 'x', 'llm', 'message', null, jsonb_build_object('x', repeat('a', 5000))); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Métadonnées trop volumineuses : refus attendu'; end if;

  -- ───── TESTS 3 et 4 : mémoire d'équipe (même périmètre autorisé, autre direction refusée) ─────
  select id into v_dg from public.ai_agents where code = 'sanix_ai_general_director';
  select id into v_sales from public.ai_agents where code = 'sanix_ai_sales_director';
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id, outils) values ('t_dir2', 'DIRECTEUR TEST 2', 'Directeur test', 'direction', 2, v_dg, '{}') returning id into v_dir2;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id, outils) values ('t_ag1', 'AGENT TEST 1', 'Agent test', 'commercial', 4, v_sales, '{}') returning id into v_ag1;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id, outils) values ('t_ag2', 'AGENT TEST 2', 'Agent test', 'commercial', 4, v_sales, '{}') returning id into v_ag2;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id, outils) values ('t_ag3', 'AGENT TEST 3', 'Agent test', 'marketing', 4, v_dir2, '{}') returning id into v_ag3;
  insert into public.ai_agent_memory(agent_id, contenu, tags) values (v_ag1, 'Le garage Atlantique à Abidjan utilise un logiciel de facturation obsolète et cherche une solution de gestion de stock', '{}');
  insert into public.ai_agent_memory(agent_id, contenu, tags) values (v_ag3, 'Information confidentielle du marketing sur le garage Atlantique et son budget publicitaire', '{}');
  -- T3 : ag2 (même direction) retrouve la conclusion d'ag1
  select count(*) into v_n from public.ai_memoire_equipe(v_ag2, 'garage Atlantique logiciel gestion de stock', 6) where contenu like '%facturation obsolète%' and agent_nom = 'AGENT TEST 1' and ref like 'mem#%';
  if v_n <> 1 then raise exception 'T3 : un agent autorisé doit retrouver la conclusion d''un collègue de sa direction'; end if;
  -- T4 : ag3 (autre direction) ne voit pas la mémoire d'ag1 ; ag2 ne voit pas celle d'ag3 ; un agent ne se relit pas lui-même
  if exists (select 1 from public.ai_memoire_equipe(v_ag3, 'garage Atlantique logiciel gestion de stock', 6) where agent_nom = 'AGENT TEST 1') then raise exception 'T4 : cloisonnement violé (autre direction)'; end if;
  if exists (select 1 from public.ai_memoire_equipe(v_ag2, 'garage Atlantique budget publicitaire', 6) where agent_nom = 'AGENT TEST 3') then raise exception 'T4 : cloisonnement violé (mémoire d''une autre direction)'; end if;
  if exists (select 1 from public.ai_memoire_equipe(v_ag1, 'garage Atlantique logiciel', 6) where agent_nom = 'AGENT TEST 1') then raise exception 'T4 : un agent ne doit pas se relire (utiliser rappeler)'; end if;
  -- T4 : les conversations privées de Jarvis ne sont jamais renvoyées à un agent
  if exists (select 1 from public.ai_memoire_equipe(v_ag2, 'Skills Engine sélection agents V4', 8) where contenu like '%Skills Engine%') then raise exception 'T4 : le fil de Jarvis est privé'; end if;
  -- le DG voit toute l'entreprise
  if not exists (select 1 from public.ai_memoire_equipe(v_dg, 'garage Atlantique budget publicitaire', 6) where agent_nom = 'AGENT TEST 3') then raise exception 'Le DG doit voir toute l''entreprise'; end if;
  -- audit des consultations
  if (select count(*) from public.ai_actions where action = 'memoire_equipe' and agent_id = v_ag2) < 2 then raise exception 'Les consultations de la mémoire d''équipe doivent être journalisées'; end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  v_ok := false; begin perform * from public.ai_memoire_equipe(v_ag2, 'garage', 6); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'ai_memoire_equipe est réservé au service_role'; end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- ───── TEST 7 : traçabilité (références) et diagnostic sans contenu ─────
  r := public.ai_jarvis_rappel(v_a, 'Skills Engine sélection agents', null, null, '{}');
  if exists (select 1 from jsonb_array_elements(r -> 'anciens') x where x ->> 'ref' !~ '^msg#[0-9]+$') then raise exception 'T7 : références msg# attendues'; end if;
  if not exists (select 1 from jsonb_array_elements(r -> 'anciens') x join public.ai_jarvis_fil f on 'msg#' || f.id = x ->> 'ref' where f.user_id = v_a and left(f.contenu, 40) = left(x ->> 'extrait', 40)) then raise exception 'T7 : chaque référence doit pointer vers le message source'; end if;
  perform public.ai_jarvis_fil_ecrire(v_a, 'assistant', 'Réponse tracée', 'llm', 'message', 'session-3', jsonb_build_object('rappel', jsonb_build_array('msg#' || v_id), 'via', 'llm'));
  if not exists (select 1 from public.ai_jarvis_fil where user_id = v_a and meta -> 'rappel' ? ('msg#' || v_id)) then raise exception 'T7 : les références utilisées doivent être consignées avec la réponse'; end if;
  insert into public.ai_actions(agent, action, payload, ok, cout_usd) values ('jarvis', 'jarvis_contexte', '{"fil":4,"anciens":2,"dg":0,"engagements":1,"souvenirs":3,"ms":12}', true, 0);
  r := public.ai_memoire_diagnostic();
  if (r -> 'fil' ->> 'messages')::int < 7 or (r -> 'recuperation_24h' ->> 'appels')::int < 1 or r::text like '%Skills Engine%' then raise exception 'Diagnostic invalide ou fuite de contenu : %', r; end if;
  if (r -> 'generation_24h' ->> 'modele')::int < 1 then raise exception 'Diagnostic : réponses du modèle comptées'; end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true); perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform public.ai_memoire_diagnostic(); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Diagnostic réservé à la direction'; end if;
  v_ok := false; begin perform public.ai_jarvis_fil_ajouter('user', 'x'); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Un commercial ne doit pas écrire dans le fil'; end if;
  perform set_config('request.jwt.claim.sub', v_a::text, true);
  v_ok := false; begin perform * from public.ai_jarvis_fil_lire(v_a, 16); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'La lecture serveur du fil est réservée au service_role'; end if;
  v_ok := false; begin perform public.ai_jarvis_rappel(v_a, 'x', null, null, '{}'); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'ai_jarvis_rappel est réservé au service_role'; end if;
end
$test$;
rollback;
