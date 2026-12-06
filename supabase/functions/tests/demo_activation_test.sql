-- Activation des comptes démo : clés par logiciel, inscription, renvoi limité, activation (5 essais, expiration), conversion, droits.
begin;
do $test$
declare v_dir uuid := gen_random_uuid(); v_com uuid := gen_random_uuid(); v_cle text; r record; j jsonb; v_id uuid; v_n int; v_ok boolean;
begin
  insert into auth.users(id) values (v_dir), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction démo', 'direction'), (v_com, 'Commercial démo', 'commercial');

  -- clé : direction seulement ; la clé en clair n'est jamais stockée
  perform set_config('request.jwt.claim.sub', v_com::text, true); perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin perform public.crm_demo_cle_creer('hotelsuite-erp'); raise exception 'Le commercial ne doit pas créer de clé'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  v_cle := public.crm_demo_cle_creer('hotelsuite-erp');
  if v_cle !~ '^sdk_[0-9a-f]{64}$' then raise exception 'Format de clé : %', v_cle; end if;
  if exists (select 1 from public.crm_demo_cles where cle_hash = v_cle) then raise exception 'Clé stockée en clair'; end if;

  perform set_config('request.jwt.claim.role', 'service_role', true);
  if not public.crm_demo_cle_verifier('hotelsuite-erp', encode(sha256(convert_to(v_cle, 'utf8')), 'hex')) then raise exception 'Clé valide refusée'; end if;
  if public.crm_demo_cle_verifier('distripro-erp', encode(sha256(convert_to(v_cle, 'utf8')), 'hex')) then raise exception 'Clé acceptée pour un autre logiciel'; end if;

  -- inscription : compte + fiche prospect
  select * into r from public.crm_demo_enregistrer('hotelsuite-erp', 'u1', 'Awa Koné', 'Hôtel Palmier', 'awa@palmier.ci', '+225 07 79 18 10 75', 'whatsapp', repeat('a', 64), 15);
  v_id := r.id; if r.statut <> 'cree' then raise exception 'Statut initial : %', r.statut; end if;
  if not exists (select 1 from public.crm_demo_comptes c join public.ai_prospects p on p.id = c.prospect_id where c.id = v_id and p.source = 'demo:hotelsuite-erp') then raise exception 'Fiche prospect non créée'; end if;
  perform public.crm_demo_code_envoye(v_id);
  if (select statut from public.crm_demo_comptes where id = v_id) <> 'code_envoye' then raise exception 'code_envoye attendu'; end if;

  -- renvoi immédiat refusé (60 s)
  begin perform public.crm_demo_enregistrer('hotelsuite-erp', 'u1', null, null, null, null, 'whatsapp', repeat('b', 64)); raise exception 'Renvoi immédiat accepté';
  exception when sqlstate 'P0429' then null; end;

  -- mauvais code x2 puis bon code
  j := public.crm_demo_activer('hotelsuite-erp', 'u1', repeat('c', 64)); if (j->>'ok')::boolean or j->>'erreur' <> 'code_invalide' then raise exception 'Mauvais code : %', j; end if;
  j := public.crm_demo_activer('hotelsuite-erp', 'u1', repeat('a', 64)); if not (j->>'ok')::boolean or j->>'statut' <> 'active' then raise exception 'Bon code : %', j; end if;
  if (select code_hash from public.crm_demo_comptes where id = v_id) is not null then raise exception 'Haché du code conservé après activation'; end if;
  j := public.crm_demo_activer('hotelsuite-erp', 'u1', repeat('c', 64)); if not (j->>'deja')::boolean then raise exception 'Réactivation idempotente attendue : %', j; end if;

  -- 5 essais maximum
  perform public.crm_demo_enregistrer('hotelsuite-erp', 'u2', 'Koffi', null, 'koffi@ex.ci', null, 'email', repeat('d', 64));
  for i in 1..5 loop perform public.crm_demo_activer('hotelsuite-erp', 'u2', repeat('x', 64)); end loop;
  j := public.crm_demo_activer('hotelsuite-erp', 'u2', repeat('d', 64)); if j->>'erreur' <> 'trop_essais' then raise exception 'Blocage après 5 essais attendu : %', j; end if;

  -- expiration
  perform public.crm_demo_enregistrer('hotelsuite-erp', 'u3', 'Yao', null, 'yao@ex.ci', null, 'email', repeat('e', 64));
  update public.crm_demo_comptes set code_expire_at = now() - interval '1 minute' where erp_ref = 'u3';
  j := public.crm_demo_activer('hotelsuite-erp', 'u3', repeat('e', 64)); if j->>'erreur' <> 'expire' then raise exception 'Expiration attendue : %', j; end if;

  -- isolation par logiciel
  j := public.crm_demo_activer('distripro-erp', 'u1', repeat('a', 64)); if j->>'erreur' <> 'introuvable' then raise exception 'Un autre logiciel ne doit pas voir ce compte : %', j; end if;

  -- statistiques et conversion (opérateur)
  perform set_config('request.jwt.claim.role', 'authenticated', true); perform set_config('request.jwt.claim.sub', v_com::text, true);
  j := public.crm_demo_stats(7);
  if (j->>'total')::int <> 3 or (j->>'actives')::int <> 1 then raise exception 'Stats : %', j; end if;
  if jsonb_array_length(j->'par_jour') <> 7 then raise exception 'Série journalière : %', j->'par_jour'; end if;
  begin perform public.crm_demo_convertir((select id from public.crm_demo_comptes where erp_ref = 'u2')); raise exception 'Conversion d''un compte non activé';
  exception when others then if sqlerrm like 'Conversion%' then raise; end if; end;
  perform public.crm_demo_convertir(v_id);
  if (select statut from public.crm_demo_comptes where id = v_id) <> 'converti' then raise exception 'converti attendu'; end if;


  -- anti-abus : 3 comptes par contact et par heure
  perform set_config('request.jwt.claim.role', 'service_role', true);
  for i in 1..3 loop perform public.crm_demo_enregistrer('hotelsuite-erp', 'abus' || i, null, null, 'spam@ex.ci', null, 'email', repeat('f', 64)); end loop;
  begin perform public.crm_demo_enregistrer('hotelsuite-erp', 'abus4', null, null, 'spam@ex.ci', null, 'email', repeat('f', 64)); raise exception 'Le 4e compte du même contact doit être refusé';
  exception when sqlstate 'P0429' then null; end;
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  -- droits : le haché du code et les clés ne sont jamais lisibles par un opérateur
  set local role authenticated;
  begin perform code_hash from public.crm_demo_comptes limit 1; raise exception 'code_hash lisible';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.crm_demo_cles; raise exception 'crm_demo_cles lisible';
  exception when insufficient_privilege then null; end;
  begin perform public.crm_demo_activer('hotelsuite-erp', 'u1', 'x'); raise exception 'activer appelable par un opérateur';
  exception when insufficient_privilege then null; end;
  select count(*) into v_n from public.crm_demo_comptes; if v_n <> 6 then raise exception 'Lecture opérateur : % lignes', v_n; end if;
  reset role;
end
$test$;
rollback;
