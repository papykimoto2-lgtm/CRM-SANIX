-- Envoi des factures : lien par jeton (lecture publique réservée au serveur), instantané, sélection automatique.
begin;
do $test$
declare v_f uuid; v_f2 uuid; v_tok text := repeat('ab', 24); v_tok2 text := repeat('cd', 24); r jsonb; v_n int; v_html text := '<!DOCTYPE html><html><body>' || repeat('Facture SA-FAC-T1 ', 80) || '</body></html>';
begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  insert into public.crm_recouvrement_factures(numero, client_rid, montant_ttc, date_echeance) values ('SA-FAC-T1', 'c1', 1000, current_date + 5) returning id into v_f;
  insert into public.crm_recouvrement_factures(numero, client_rid, montant_ttc, date_echeance) values ('SA-FAC-T2', 'c2', 2000, current_date - 5) returning id into v_f2;
  insert into public.crm_facture_liens(facture_id, token, html) values (v_f, v_tok, v_html), (v_f2, v_tok2, v_html);

  r := public.crm_facture_lien_lire(v_tok);
  if r ->> 'numero' <> 'SA-FAC-T1' or r ->> 'html' is null then raise exception 'Lecture par jeton KO : %', r; end if;
  if (select vues from public.crm_facture_liens where token = v_tok) <> 1 then raise exception 'Compteur de vues KO'; end if;
  if public.crm_facture_lien_lire(repeat('0', 48)) is not null then raise exception 'Jeton inconnu doit renvoyer null'; end if;
  if public.crm_facture_lien_lire('court') is not null then raise exception 'Jeton mal formé doit renvoyer null'; end if;

  -- expiré -> null ; facture annulée -> null
  update public.crm_facture_liens set expire_at = now() - interval '1 minute' where token = v_tok;
  if public.crm_facture_lien_lire(v_tok) is not null then raise exception 'Lien expiré doit renvoyer null'; end if;
  update public.crm_recouvrement_factures set statut = 'annulee' where id = v_f2;
  if public.crm_facture_lien_lire(v_tok2) is not null then raise exception 'Facture annulée : lien fermé'; end if;
  update public.crm_recouvrement_factures set statut = 'impayee' where id = v_f2;

  -- sélection automatique : impayée + lien valide + jamais envoyée
  if (select count(*) from public.crm_facture_a_envoyer(10) where facture_id = v_f2) <> 1 then raise exception 'F2 doit être à envoyer'; end if;
  if (select count(*) from public.crm_facture_a_envoyer(10) where facture_id = v_f) <> 0 then raise exception 'F1 (lien expiré) ne doit pas être à envoyer'; end if;
  insert into public.crm_facture_envois(facture_id, canal, mode, destinataire, statut, erreur) values (v_f2, 'email', 'automatique', 'a@b.ci', 'echec', 'x');
  if (select count(*) from public.crm_facture_a_envoyer(10) where facture_id = v_f2) <> 1 then raise exception 'Après un échec, nouvel essai attendu'; end if;
  insert into public.crm_facture_envois(facture_id, canal, mode, destinataire, statut) values (v_f2, 'email', 'automatique', 'a@b.ci', 'envoye');
  if (select count(*) from public.crm_facture_a_envoyer(10) where facture_id = v_f2) <> 0 then raise exception 'Déjà envoyée : jamais deux fois'; end if;
  update public.crm_recouvrement_factures set montant_regle = montant_ttc, statut = 'reglee' where id = v_f;

  -- contraintes
  begin insert into public.crm_facture_liens(facture_id, token, html) values (v_f, 'zz', v_html); raise exception 'Jeton invalide accepté'; exception when check_violation then null; end;
  begin insert into public.crm_facture_liens(facture_id, token, html) values (v_f, repeat('ef', 24), 'court'); raise exception 'HTML trop court accepté'; exception when check_violation then null; end;
  begin update public.crm_recouvrement_config set lien_base = 'http://evil' where id = 1; raise exception 'Base http acceptée'; exception when check_violation then null; end;
  begin update public.crm_recouvrement_config set facture_canal = 'sms' where id = 1; raise exception 'Canal inconnu accepté'; exception when check_violation then null; end;
  if (select facture_auto from public.crm_recouvrement_config where id = 1) then raise exception 'Envoi automatique doit être désactivé par défaut'; end if;

  -- droits : ni anon ni opérateur connecté ne lisent les liens ni n'appellent les fonctions
  set local role authenticated;
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin perform public.crm_facture_lien_lire(v_tok2); raise exception 'authenticated ne doit pas appeler la lecture'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.crm_facture_liens; raise exception 'authenticated ne doit pas lire les liens'; exception when insufficient_privilege then null; end;
  reset role;
  raise notice 'facture_envoi : OK';
end $test$;
rollback;
