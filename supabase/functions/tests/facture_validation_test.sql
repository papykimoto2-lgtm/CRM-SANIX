-- Validation avant envoi : file des messages préparés, une seule en attente par facture, sélection automatique, droits.
begin;
do $test$
declare v_f uuid; v_html text := '<!DOCTYPE html><html><body>' || repeat('Facture SA-FAC-V1 ', 80) || '</body></html>'; v_l uuid; v_q uuid;
begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  insert into public.crm_recouvrement_factures(numero, client_rid, montant_ttc, date_echeance) values ('SA-FAC-V1', 'cv1', 1000, current_date - 3) returning id into v_f;
  insert into public.crm_facture_liens(facture_id, token, html) values (v_f, repeat('1f', 24), v_html) returning id into v_l;
  if not (select facture_validation from public.crm_recouvrement_config where id = 1) then raise exception 'La validation doit être activée par défaut'; end if;
  if (select count(*) from public.crm_facture_a_envoyer(10) where facture_id = v_f) <> 1 then raise exception 'Facture à préparer attendue'; end if;

  insert into public.crm_facture_file(facture_id, lien_id, canal, destinataire, objet, corps, reste) values (v_f, v_l, 'email', 'a@b.ci', 'Objet', 'Texte exact', 1000) returning id into v_q;
  if (select count(*) from public.crm_facture_a_envoyer(10) where facture_id = v_f) <> 0 then raise exception 'En attente de validation : pas de nouvelle préparation'; end if;
  begin insert into public.crm_facture_file(facture_id, canal, destinataire, corps, reste) values (v_f, 'email', 'a@b.ci', 'Doublon', 1000); raise exception 'Deux messages en attente pour une facture'; exception when unique_violation then null; end;

  update public.crm_facture_file set statut = 'rejete' where id = v_q;
  if (select count(*) from public.crm_facture_a_envoyer(10) where facture_id = v_f) <> 0 then raise exception 'Message rejeté : jamais re-préparé automatiquement'; end if;
  begin update public.crm_facture_file set statut = 'bizarre' where id = v_q; raise exception 'Statut inconnu accepté'; exception when check_violation then null; end;
  begin insert into public.crm_facture_file(facture_id, canal, destinataire, corps, reste) values (v_f, 'sms', 'x', 'y', 1); raise exception 'Canal inconnu accepté'; exception when check_violation then null; end;

  -- relances : type de message et palier
  update public.crm_facture_file set statut = 'a_valider', type_message = 'relance', palier = 15, modele = 'sanix_recouvrement_j15' where id = v_q;
  if (select type_message || palier from public.crm_facture_file where id = v_q) <> 'relance15' then raise exception 'Type de relance non enregistré'; end if;
  begin update public.crm_facture_file set palier = 20 where id = v_q; raise exception 'Palier inconnu accepté'; exception when check_violation then null; end;
  begin update public.crm_facture_file set type_message = 'autre' where id = v_q; raise exception 'Type de message inconnu accepté'; exception when check_violation then null; end;
  insert into public.crm_facture_envois(facture_id, canal, mode, destinataire, statut, palier) values (v_f, 'whatsapp', 'manuel', '2250100000000', 'envoye', 30);
  begin insert into public.crm_facture_envois(facture_id, canal, mode, destinataire, statut, palier) values (v_f, 'email', 'manuel', 'a@b.ci', 'envoye', 31); raise exception 'Palier invalide accepté dans le journal'; exception when check_violation then null; end;

  set local role authenticated;
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin insert into public.crm_facture_file(facture_id, canal, destinataire, corps, reste) values (v_f, 'email', 'x', 'y', 1); raise exception 'authenticated ne doit pas écrire la file'; exception when insufficient_privilege then null; end;
  reset role;
  raise notice 'facture_validation : OK';
end $test$;
rollback;
