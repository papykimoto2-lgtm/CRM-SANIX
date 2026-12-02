-- Autopilote mémoire : validation automatique sur preuves, corroboration, sujets sensibles épargnés, archivage, revalidation, droits.
begin;
do $test$
declare v_dir uuid := gen_random_uuid(); v_com uuid := gen_random_uuid(); v_ag1 uuid; v_ag2 uuid; r jsonb; v_ok boolean; v_id bigint;
  m1 bigint; m2 bigint; m3 bigint; m4 bigint; m5 bigint; m6 bigint; m7 bigint; m8 bigint; m9 bigint; m10 bigint; m11 bigint; j1 bigint; j2 bigint;
begin
  insert into auth.users(id) values (v_dir), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction autopilote', 'direction'), (v_com, 'Commercial autopilote', 'commercial');
  select id into v_ag1 from public.ai_agents where code = 'sanix_ai_sales_director'; select id into v_ag2 from public.ai_agents where code = 'sanix_ai_general_director';
  perform set_config('request.jwt.claim.role', 'service_role', true);
  update public.ai_agent_memory set created_at = now();   -- neutralise l'existant

  -- R1 : source officielle (niveau 1) vieille de 2 jours
  insert into public.ai_agent_memory(agent_id, contenu, source, niveau_preuve, created_at) values (v_ag1, '[Web] La BCEAO publie ses décisions de politique monétaire sur son site officiel', 'https://www.bceao.int/fr/politique', 1, now() - interval '2 days') returning id into m1;
  -- niveau 4 isolé : reste à vérifier
  insert into public.ai_agent_memory(agent_id, contenu, source, niveau_preuve, created_at) values (v_ag1, '[Web] Le marché des logiciels de gestion de garage progresse en Afrique de l''Ouest selon un blog sectoriel', 'https://blog.exemple.com/garage', 4, now() - interval '2 days') returning id into m2;
  -- R2 : corroboration par deux sources différentes
  insert into public.ai_agent_memory(agent_id, contenu, source, niveau_preuve, created_at) values (v_ag1, '[Web] Les concessionnaires automobiles abidjanais adoptent la facturation électronique obligatoire pour la gestion commerciale', 'https://presse-a.exemple.com/a', 4, now() - interval '2 days') returning id into m3;
  insert into public.ai_agent_memory(agent_id, contenu, source, niveau_preuve, created_at) values (v_ag2, '[Web] Facturation électronique obligatoire adoptée par les concessionnaires automobiles abidjanais pour la gestion commerciale', 'https://presse-b.exemple.org/b', 4, now() - interval '2 days') returning id into m4;
  -- R2 mais sujet sensible (prix) : jamais validé automatiquement
  insert into public.ai_agent_memory(agent_id, contenu, source, niveau_preuve, created_at) values (v_ag1, '[Web] Le tarif de la licence logiciel garage atteint 250000 FCFA par an chez les concurrents locaux principaux', 'https://presse-a.exemple.com/p', 4, now() - interval '2 days') returning id into m5;
  insert into public.ai_agent_memory(agent_id, contenu, source, niveau_preuve, created_at) values (v_ag2, '[Web] Concurrents locaux principaux : tarif de la licence logiciel garage 250000 FCFA par an', 'https://presse-b.exemple.org/p', 4, now() - interval '2 days') returning id into m6;
  -- R1 mais sensible avec niveau 1 (source officielle) : autorisé
  insert into public.ai_agent_memory(agent_id, contenu, source, niveau_preuve, created_at) values (v_ag1, '[Web] Le taux de TVA applicable en Côte d''Ivoire est fixé par le code général des impôts officiel', 'https://www.dgi.gouv.ci/tva', 1, now() - interval '2 days') returning id into m7;
  -- Trop récent (moins d'un jour) : épargné
  insert into public.ai_agent_memory(agent_id, contenu, source, niveau_preuve, created_at) values (v_ag1, '[Web] Source officielle toute récente à confirmer demain', 'https://www.bceao.int/fr/x', 1, now() - interval '2 hours') returning id into m8;
  -- R3 : vieux non corroboré → archivé ; vieux sensible (60 j) → conservé ; souvenir de mission épargné
  insert into public.ai_agent_memory(agent_id, contenu, importance, created_at) values (v_ag1, 'Note ancienne sans preuve ni corroboration sur un salon professionnel local', 2, now() - interval '50 days') returning id into m9;
  insert into public.ai_agent_memory(agent_id, contenu, importance, created_at) values (v_ag1, 'Ancienne note sur le prix d''un concurrent sans source', 2, now() - interval '60 days') returning id into m10;
  insert into public.ai_agent_memory(agent_id, contenu, statut, valide_at, niveau_preuve, created_at) values (v_ag1, 'Souvenir validé par un humain il y a longtemps', 'valide', now() - interval '400 days', 4, now() - interval '400 days') returning id into m11;
  -- R4 : Jarvis appris seul
  insert into public.ai_jarvis_memory(contenu, categorie, source, created_at) values ('Préfère les rapports courts le matin (ancien)', 'preference', 'auto', now() - interval '8 days') returning id into j1;
  insert into public.ai_jarvis_memory(contenu, categorie, source, created_at) values ('Préfère un point le lundi (récent)', 'preference', 'auto', now() - interval '3 days') returning id into j2;

  update public.ai_agent_memory set valide_mode = 'humain' where id = m11;   -- l'existant validé est humain

  r := public.ai_memoire_autopilote();
  if (select statut from public.ai_agent_memory where id = m1) <> 'valide' or (select valide_mode from public.ai_agent_memory where id = m1) <> 'auto' then raise exception 'R1 : source officielle validée automatiquement'; end if;
  if (select statut from public.ai_agent_memory where id = m2) <> 'a_verifier' then raise exception 'Un souvenir isolé de niveau 4 ne doit pas être validé'; end if;
  if (select statut from public.ai_agent_memory where id = m3) <> 'valide' or (select statut from public.ai_agent_memory where id = m4) <> 'valide' then raise exception 'R2 : deux sources concordantes doivent se corroborer'; end if;
  if (select niveau_preuve from public.ai_agent_memory where id = m3) <> 3 then raise exception 'R2 : niveau de preuve corroboré = 3 au mieux'; end if;
  if (select statut from public.ai_agent_memory where id = m5) <> 'a_verifier' or (select statut from public.ai_agent_memory where id = m6) <> 'a_verifier' then raise exception 'Un sujet sensible (prix) ne doit jamais être validé automatiquement sans source officielle'; end if;
  if (select statut from public.ai_agent_memory where id = m7) <> 'valide' then raise exception 'Un sujet sensible établi par une source officielle (niveau 1) peut être validé'; end if;
  if (select statut from public.ai_agent_memory where id = m8) <> 'a_verifier' then raise exception 'Moins d''un jour : épargné'; end if;
  if exists (select 1 from public.ai_agent_memory where id = m9) or not exists (select 1 from public.ai_agent_memory_archive where id = m9 and motif like 'Autopilote%') then raise exception 'R3 : le souvenir ancien non corroboré est archivé (avec motif), pas perdu'; end if;
  if not exists (select 1 from public.ai_agent_memory where id = m10) then raise exception 'R3 : un sujet sensible garde 120 jours'; end if;
  if (select statut from public.ai_agent_memory where id = m11) <> 'valide' or (select valide_mode from public.ai_agent_memory where id = m11) <> 'humain' then raise exception 'Une validation humaine n''est jamais défaite'; end if;
  if (select source from public.ai_jarvis_memory where id = j1) <> 'president' or (select source from public.ai_jarvis_memory where id = j2) <> 'auto' then raise exception 'R4 : seul le souvenir de plus de 7 jours est confirmé'; end if;
  if (r ->> 'officiel')::int <> 2 or (r ->> 'corrobore')::int <> 2 or (r ->> 'archives')::int <> 1 or (r ->> 'jarvis_confirmes')::int <> 1 then raise exception 'Compteurs inattendus : %', r; end if;
  if (r ->> 'a_arbitrer')::int < 3 then raise exception 'Les sujets sensibles non établis restent à arbitrer : %', r; end if;
  if not exists (select 1 from public.ai_actions where action = 'memoire_autopilote') then raise exception 'L''exécution doit être journalisée'; end if;

  -- Idempotence
  r := public.ai_memoire_autopilote(); if (r ->> 'officiel')::int + (r ->> 'corrobore')::int + (r ->> 'archives')::int + (r ->> 'jarvis_confirmes')::int <> 0 then raise exception 'Idempotence : %', r; end if;

  -- R5 : revalidation des validations automatiques de plus de 180 jours
  update public.ai_agent_memory set valide_at = now() - interval '200 days' where id in (m1, m3);   -- m1 niveau 1 ; m3 niveau 3
  r := public.ai_memoire_autopilote();
  if (select statut from public.ai_agent_memory where id = m1) <> 'valide' or (select valide_at from public.ai_agent_memory where id = m1) < now() - interval '1 day' then raise exception 'R5 : niveau 1 revalidé automatiquement'; end if;
  if (select statut from public.ai_agent_memory where id = m3) <> 'a_verifier' then raise exception 'R5 : niveau > 2 redescend « à vérifier »'; end if;

  -- Validation humaine par l'écran : marquée « humain »
  perform set_config('request.jwt.claim.role', 'authenticated', true); perform set_config('request.jwt.claim.sub', v_dir::text, true);
  perform public.ai_memoire_valider(m2, true, null, 3::smallint, null);
  if (select valide_mode from public.ai_agent_memory where id = m2) <> 'humain' then raise exception 'Une validation par la direction est « humain »'; end if;

  -- Droits
  v_ok := false; begin perform public.ai_memoire_autopilote(); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'L''autopilote ne doit pas être appelable par un utilisateur connecté'; end if;
  if (select count(*) from public.ai_memoire_a_arbitrer(10)) < 1 then raise exception 'La direction voit les sujets à arbitrer'; end if;
  r := public.ai_memoire_autopilote_etat(); if (r ->> 'valides_auto')::int < 1 then raise exception 'État de l''autopilote : %', r; end if;
  perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform * from public.ai_memoire_a_arbitrer(); exception when sqlstate '42501' then v_ok := true; end; if not v_ok then raise exception 'À arbitrer : réservé à la direction'; end if;
  v_ok := false; begin perform public.ai_memoire_autopilote_etat(); exception when sqlstate '42501' then v_ok := true; end; if not v_ok then raise exception 'État : réservé à la direction'; end if;
end
$test$;
rollback;
