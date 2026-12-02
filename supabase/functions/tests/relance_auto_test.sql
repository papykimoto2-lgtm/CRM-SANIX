-- Relance automatique : sélection des contacts, exclusions (réponse, désinscription, adresse invalide, plafond d'envois, délai), réglages et droits.
begin;
do $test$
declare v_dir uuid := gen_random_uuid(); v_com uuid := gen_random_uuid(); r jsonb; v_n int; v_ok boolean;
begin
  insert into auth.users(id) values (v_dir), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction relance', 'direction'), (v_com, 'Commercial relance', 'commercial');
  perform set_config('request.jwt.claim.role', 'service_role', true);
  -- a : dû (envoi il y a 10 j) ; b : a répondu ; c : trop récent ; d : 3 envois déjà ; e : > 45 j ; f : désinscrit ; g : adresse invalide ; h : dernier envoi en échec
  insert into public.crm_mails(to_email, subject, body, status, sent_at, relance_apres_jours) values
    ('a@ex.com', 'Sujet A', 'x', 'envoye', now() - interval '10 days', 4),
    ('b@ex.com', 'Sujet B', 'x', 'repondu', now() - interval '10 days', 4),
    ('c@ex.com', 'Sujet C', 'x', 'envoye', now() - interval '1 day', 4),
    ('d@ex.com', 'Sujet D', 'x', 'envoye', now() - interval '30 days', 4), ('d@ex.com', 'Sujet D', 'x', 'envoye', now() - interval '20 days', 4), ('d@ex.com', 'Sujet D', 'x', 'envoye', now() - interval '10 days', 4),
    ('e@ex.com', 'Sujet E', 'x', 'envoye', now() - interval '50 days', 4),
    ('f@ex.com', 'Sujet F', 'x', 'envoye', now() - interval '10 days', 4),
    ('g@ex.com', 'Sujet G', 'x', 'envoye', now() - interval '10 days', 4),
    ('h@ex.com', 'Sujet H', 'x', 'echec', now() - interval '10 days', 4),
    ('i@ex.com', 'Sujet I', 'x', 'envoye', now() - interval '20 days', 4), ('i@ex.com', 'Sujet I', 'x', 'envoye', now() - interval '9 days', 4);
  insert into public.ai_prospects(entreprise, email, opt_out) values ('F SA', 'f@ex.com', true);
  insert into public.ai_prospects(entreprise, email, email_statut) values ('G SA', 'g@ex.com', 'invalide');

  select count(*) into v_n from public.crm_relance_auto_candidats(25);
  if v_n <> 2 then raise exception 'Candidats attendus : a et i, obtenu %', v_n; end if;
  if not exists (select 1 from public.crm_relance_auto_candidats(25) where to_email = 'a@ex.com' and nb = 1 and retard_jours = 6) then raise exception 'a@ex.com : 1 envoi, retard 6 j attendu'; end if;
  if not exists (select 1 from public.crm_relance_auto_candidats(25) where to_email = 'i@ex.com' and nb = 2) then raise exception 'i@ex.com : 2 envois attendus (relance 2 autorisée)'; end if;
  if (select to_email from public.crm_relance_auto_candidats(1)) <> 'a@ex.com' then raise exception 'Le plus en retard d''abord'; end if;

  -- Une réponse tardive retire le contact
  insert into public.crm_mails(to_email, subject, body, status, sent_at, relance_apres_jours) values ('a@ex.com', 'Sujet A', 'x', 'repondu', now() - interval '2 days', 4);
  if exists (select 1 from public.crm_relance_auto_candidats(25) where to_email = 'a@ex.com') then raise exception 'Contact ayant répondu : jamais relancé'; end if;

  -- Réglages du service
  r := public.crm_relance_auto_cfg();
  if (r ->> 'plafond_jour')::int <> 25 or not (r ->> 'actif')::boolean or (r ->> 'envoyes_24h')::int <> 0 then raise exception 'Réglages par défaut : %', r; end if;
  insert into public.crm_mails(to_email, subject, body, status, sent_by, sent_at, relance_apres_jours) values ('z@ex.com', 'Z', 'x', 'envoye', 'Relance auto', now(), 4);
  if (public.crm_relance_auto_cfg() ->> 'envoyes_24h')::int <> 1 then raise exception 'Compteur des envois automatiques'; end if;

  -- Détail pour l'écran : file triée (le plus en retard d'abord), historique des envois automatiques
  perform set_config('request.jwt.claim.role', 'authenticated', true); perform set_config('request.jwt.claim.sub', v_dir::text, true);
  r := public.crm_relance_auto_detail();
  if jsonb_array_length(r -> 'file') <> 1 or (r -> 'file' -> 0 ->> 'email') <> 'i@ex.com' or (r -> 'file' -> 0 ->> 'rang')::int <> 1 then raise exception 'File attendue : i@ex.com seul (a a répondu) : %', r -> 'file'; end if;
  if jsonb_array_length(r -> 'historique') <> 1 or (r -> 'historique' -> 0 ->> 'email') <> 'z@ex.com' then raise exception 'Historique attendu : z@ex.com : %', r -> 'historique'; end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- Droits : candidats et réglages du service refusés à un authentifié ; état pour opérateur ; interrupteur direction seulement
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform * from public.crm_relance_auto_candidats(5); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Candidats réservés au service'; end if;
  r := public.crm_relance_auto_etat();
  if not (r ? 'en_attente') or (r ->> 'peut_regler')::boolean then raise exception 'État pour le commercial : %', r; end if;
  v_ok := false; begin perform public.crm_relance_auto_regler(false); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Interrupteur réservé à la direction'; end if;
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  r := public.crm_relance_auto_regler(false, 10);
  if (r ->> 'actif')::boolean or (r ->> 'plafond_jour')::int <> 10 then raise exception 'Réglage direction : %', r; end if;
  if not exists (select 1 from public.ai_actions where action = 'relance_auto_reglage') then raise exception 'Réglage non journalisé'; end if;
end
$test$;
rollback;
