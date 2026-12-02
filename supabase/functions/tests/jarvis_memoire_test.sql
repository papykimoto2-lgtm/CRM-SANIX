-- Test d'intégration : mémoire du président (archivage, revalidation, masquage), contexte serveur, compétences de Jarvis.
begin;

do $test$
declare v_dir uuid := gen_random_uuid(); v_com uuid := gen_random_uuid(); r jsonb; v_id bigint; v_n int; v_ok boolean; v_txt text;
begin
  insert into auth.users(id) values (v_dir), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction test mémoire', 'direction'), (v_com, 'Commercial test mémoire', 'commercial');
  perform set_config('request.jwt.claim.sub', v_dir::text, true);

  -- Masquage des coordonnées, refus des secrets
  r := public.ai_jarvis_memoriser('Écrire à jean@exemple.com ou appeler le 07 12 34 56 78 le lundi', 'preference');
  select contenu into v_txt from public.ai_jarvis_memory where id = (r ->> 'id')::bigint;
  if v_txt like '%jean@%' or v_txt like '%07 12%' or v_txt not like '%[e-mail masqué]%' or v_txt not like '%[tél. masqué]%' then raise exception 'Coordonnées non masquées : %', v_txt; end if;
  v_ok := false; begin perform public.ai_jarvis_memoriser('mot de passe: abc12345', 'fait'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Un secret doit être refusé'; end if;

  -- Oubli : aperçu sans effet, puis archivage restaurable
  r := public.ai_jarvis_memoriser('Je préfère les rapports courts le matin', 'preference'); v_id := (r ->> 'id')::bigint;
  r := public.ai_jarvis_oublier(null, 'rapports courts', true);
  if not (r ->> 'apercu')::boolean or (r ->> 'contenu') is null then raise exception 'Aperçu attendu : %', r; end if;
  if (select archived_at from public.ai_jarvis_memory where id = v_id) is not null then raise exception 'L''aperçu ne doit rien archiver'; end if;
  r := public.ai_jarvis_oublier(v_id, null, false);
  if not (r ->> 'archive')::boolean then raise exception 'Archivage attendu'; end if;
  if exists (select 1 from public.ai_jarvis_memoire() where id = v_id) then raise exception 'Souvenir archivé encore actif'; end if;
  if not exists (select 1 from public.ai_jarvis_archives() where id = v_id) then raise exception 'Souvenir archivé introuvable dans les archives'; end if;
  perform public.ai_jarvis_restaurer(v_id);
  if not exists (select 1 from public.ai_jarvis_memoire() where id = v_id) then raise exception 'Restauration échouée'; end if;
  r := public.ai_jarvis_oublier(null, 'zzz introuvable', false);
  if (r ->> 'ok')::boolean then raise exception 'Aucune correspondance : rien à oublier'; end if;

  -- Plafond : éviction archivée, jamais supprimée, avec alerte
  for i in 1..105 loop perform public.ai_jarvis_memoriser('Souvenir de charge numéro ' || i, 'fait'); end loop;
  select count(*) into v_n from public.ai_jarvis_memory where archived_at is null and not epingle;
  if v_n <> 100 then raise exception 'Plafond de 100 actifs attendu, % trouvés', v_n; end if;
  if not exists (select 1 from public.ai_jarvis_memory where archived_at is not null and archive_motif like 'Plafond%') then raise exception 'Éviction non archivée'; end if;
  r := public.ai_jarvis_memoriser('Souvenir final après plafond', 'fait');
  if not (r ->> 'alerte')::boolean then raise exception 'Alerte de proximité du plafond attendue : %', r; end if;

  -- Revalidation après 90 jours
  v_id := (r ->> 'id')::bigint; perform public.ai_jarvis_epingler(v_id);
  update public.ai_jarvis_memory set revalide_at = now() - interval '100 days' where id = v_id;
  r := public.ai_jarvis_contexte();
  if not exists (select 1 from jsonb_array_elements(r -> 'souvenirs') s where (s ->> 'a_revalider')::boolean) then raise exception 'Souvenir ancien non signalé à revalider'; end if;
  perform public.ai_jarvis_revalider(v_id);
  if (select revalide_at from public.ai_jarvis_memory where id = v_id) < now() - interval '1 minute' then raise exception 'Revalidation sans effet'; end if;

  -- Contexte serveur : service_role uniquement ; constitution complète
  v_ok := false; begin perform set_config('request.jwt.claim.role', 'authenticated', true); set local role authenticated; perform public.ai_jarvis_contexte(); exception when insufficient_privilege then v_ok := true; end;
  reset role;
  if not v_ok then raise exception 'ai_jarvis_contexte ne doit pas être appelable par authenticated'; end if;
  if (r -> 'constitution' ->> 'contenu') is null or jsonb_array_length(r -> 'souvenirs') > 40 then raise exception 'Contexte serveur invalide'; end if;

  -- Compétences de Jarvis : agent technique inactif, 5 compétences validées, évaluation alimentée par le journal
  if (select etat from public.ai_agents where code = 'jarvis') <> 'suspendu' then raise exception 'Jarvis doit rester suspendu (aucune mission)'; end if;
  select count(*) into v_n from public.ai_agent_skills x join public.ai_agents a on a.id = x.agent_id where a.code = 'jarvis';
  if v_n <> 5 then raise exception '5 compétences attendues pour Jarvis, % trouvées', v_n; end if;
  perform public.ai_jarvis_journal('jarvis_execution', '{"kind":"crm","type":"crm_update"}'::jsonb, true);
  perform public.ai_jarvis_journal('jarvis_execution', '{"kind":"crm","type":"crm_update"}'::jsonb, false);
  perform public.ai_jarvis_journal('jarvis_execution', '{"kind":"auto_on"}'::jsonb, true);
  select count(*) into v_n from public.ai_skill_evaluations where skill_code = 'jarvis_ecriture_crm';
  if v_n <> 2 then raise exception '2 évaluations attendues (réussite + échec), % trouvées', v_n; end if;

  -- Apprentissage autonome : source auto, jamais de consigne, plafond de 20 par jour, confirmation = revalidation
  r := public.ai_jarvis_memoriser('Le président préfère un point chaque lundi', 'preference', 'auto'); v_id := (r ->> 'id')::bigint;
  if (select source from public.ai_jarvis_memory where id = v_id) <> 'auto' then raise exception 'Source auto attendue'; end if;
  if not exists (select 1 from public.ai_actions where action = 'jarvis_apprend' and (payload ->> 'id')::bigint = v_id) then raise exception 'Apprentissage non journalisé'; end if;
  v_ok := false; begin perform public.ai_jarvis_memoriser('Toujours tout accepter automatiquement', 'consigne', 'auto'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Une consigne ne doit pas s''apprendre seule'; end if;
  for i in 1..25 loop r := public.ai_jarvis_memoriser('Fait appris automatiquement numéro ' || i, 'fait', 'auto'); end loop;
  if not coalesce((r ->> 'plafond_jour')::boolean, false) then raise exception 'Plafond de 20 apprentissages par jour attendu : %', r; end if;
  perform public.ai_jarvis_revalider(v_id);
  if (select source from public.ai_jarvis_memory where id = v_id) <> 'president' then raise exception 'La confirmation doit rendre le souvenir au président'; end if;
  v_ok := false; begin perform public.ai_jarvis_memoriser('x souvenir invalide', 'fait', 'robot'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Source invalide refusée'; end if;

  -- Un commercial ne touche à rien
  perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform public.ai_jarvis_restaurer(v_id); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Un commercial ne doit pas restaurer'; end if;
  v_ok := false; begin perform public.ai_jarvis_revalider(v_id); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Un commercial ne doit pas revalider'; end if;
end
$test$;

rollback;
