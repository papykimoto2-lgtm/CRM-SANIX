-- Alertes (Telegram, Slack), SMS entrant (STOP) et passerelle MCP : files, plafonds, droits, liste blanche.
begin;
do $test$
declare
  v_dir uuid := gen_random_uuid(); v_com uuid := gen_random_uuid(); v_ag uuid; v_n int; v_ok boolean; r jsonb; v_id bigint; v_p uuid; v_pay uuid; v_dem uuid; v_msg bigint; v_tg int; v_sl int;
  v_deb text := to_char(now() + interval '2 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'); v_fin text := to_char(now() + interval '2 days 1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
begin
  insert into auth.users(id) values (v_dir), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction alertes', 'direction'), (v_com, 'Commercial alertes', 'commercial');
  select id into v_ag from public.ai_agents where code = 'sanix_ai_sales_director';
  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- ── Alertes : rien tant que les canaux ne sont pas actifs
  insert into public.ai_executive_messages(auteur, contenu, canal) values ('directeur', E'DÉCISION REQUISE\nValider le devis Garage Atlantique', 'bureau');
  if (select count(*) from public.ai_alertes) <> 0 then raise exception 'Aucune alerte ne doit être mise en file sans canal actif'; end if;
  update public.ai_connectors set statut = 'actif' where code in ('alertes_telegram', 'alertes_slack', 'google_calendar', 'mobile_money', 'sms', 'mcp_generique');

  insert into public.ai_executive_messages(auteur, contenu, canal) values ('directeur', E'DÉCISION REQUISE\nValider le devis Garage Atlantique mot de passe: hunter2', 'bureau') returning id into v_msg;
  select count(*) into v_tg from public.ai_alertes where canal = 'telegram' and source = 'dg'; select count(*) into v_sl from public.ai_alertes where canal = 'slack' and source = 'dg';
  if v_tg <> 1 or v_sl <> 1 then raise exception 'Une alerte par canal actif attendue (% / %)', v_tg, v_sl; end if;
  if exists (select 1 from public.ai_alertes where texte like '%hunter2%') then raise exception 'Les secrets doivent être masqués dans les alertes'; end if;
  insert into public.ai_executive_messages(auteur, contenu, canal) values ('directeur', 'Bonjour Monsieur, voici ma réponse à votre question.', 'bureau');
  if (select count(*) from public.ai_alertes where source = 'dg') <> 2 then raise exception 'Une réponse ordinaire du DG ne doit pas déclencher d''alerte'; end if;
  insert into public.ai_executive_messages(auteur, agent_id, contenu, canal) values ('agent', v_ag, 'Rapport : 12 prospects qualifiés cette semaine et 3 rendez-vous obtenus.', 'bureau');
  if (select count(*) from public.ai_alertes where source = 'agent') <> 2 then raise exception 'Un rapport d''agent doit être alerté sur chaque canal'; end if;
  perform public.ai_alerte_enqueue('dg', v_msg::text, 'doublon'); if (select count(*) from public.ai_alertes where source = 'dg') <> 2 then raise exception 'Mise en file dédupliquée (canal, source, identifiant)'; end if;

  -- Plafond par canal
  update public.ai_connectors set plafond_jour = (select count(*) from public.ai_alertes where canal = 'telegram') where code = 'alertes_telegram';
  perform public.ai_alerte_enqueue('test', 'plafond-1', 'au-delà du plafond');
  if exists (select 1 from public.ai_alertes where canal = 'telegram' and source = 'test') then raise exception 'Le plafond journalier de Telegram doit bloquer la mise en file'; end if;
  if not exists (select 1 from public.ai_alertes where canal = 'slack' and source = 'test') then raise exception 'Slack, sous son plafond, doit recevoir l''alerte'; end if;
  update public.ai_connectors set plafond_jour = 60 where code = 'alertes_telegram';

  -- Demandes et paiements déclenchent des alertes
  r := public.ai_connector_demande_creer(v_ag, null, 'google_calendar', jsonb_build_object('titre', 'Démo alerte', 'debut', v_deb, 'fin', v_fin)); v_dem := (r ->> 'demande_id')::uuid;
  if (select count(*) from public.ai_alertes where source = 'demande' and source_id = v_dem::text) <> 2 then raise exception 'Une demande en attente doit alerter la direction'; end if;
  insert into public.ai_paiements_mm(transaction_id, montant, objet) values ('SXalerte0001', 15000, 'Licence alerte') returning id into v_pay;
  update public.ai_paiements_mm set statut = 'accepte' where id = v_pay;
  update public.ai_paiements_mm set statut = 'accepte', methode = 'OM' where id = v_pay;
  if (select count(*) from public.ai_alertes where source = 'paiement') <> 2 then raise exception 'Un paiement accepté alerte une seule fois par canal'; end if;

  -- File : réservation, résultat, relances, abandon, expiration
  select count(*) into v_n from public.ai_alertes_reserver(3); if v_n <> 3 then raise exception 'Trois alertes réservées attendues'; end if;
  if (select count(*) from public.ai_alertes where statut = 'envoi') <> 3 then raise exception 'Les alertes réservées passent en « envoi »'; end if;
  select id into v_id from public.ai_alertes where statut = 'envoi' order by id limit 1;
  perform public.ai_alerte_resultat(v_id, true); if (select statut from public.ai_alertes where id = v_id) <> 'envoye' then raise exception 'Envoi réussi : statut envoyé'; end if;
  select id into v_id from public.ai_alertes where statut = 'envoi' order by id desc limit 1;
  perform public.ai_alerte_resultat(v_id, false, 'Telegram a refusé l''envoi : token: abc123secret');
  if (select statut from public.ai_alertes where id = v_id) <> 'en_attente' then raise exception 'Un échec (moins de 3 essais) remet l''alerte en file'; end if;
  if (select detail from public.ai_alertes where id = v_id) like '%abc123secret%' then raise exception 'Le détail d''un échec ne doit jamais contenir de secret'; end if;
  update public.ai_alertes set tentatives = 3, statut = 'envoi' where id = v_id; perform public.ai_alerte_resultat(v_id, false, 'encore'); if (select statut from public.ai_alertes where id = v_id) <> 'echec' then raise exception 'Après 3 essais : échec'; end if;
  update public.ai_alertes set statut = 'en_attente', tentatives = 0, created_at = now() - interval '7 hours' where id = (select min(id) from public.ai_alertes where statut = 'en_attente');
  perform public.ai_alertes_reserver(20); if not exists (select 1 from public.ai_alertes where statut = 'abandonne') then raise exception 'Une alerte de plus de 6 h est abandonnée (périmée)'; end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true); perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform * from public.ai_alertes_reserver(1); exception when sqlstate '42501' then v_ok := true; end; if not v_ok then raise exception 'ai_alertes_reserver réservé au service_role'; end if;
  v_ok := false; begin perform public.ai_alerte_resultat(1, true); exception when sqlstate '42501' then v_ok := true; end; if not v_ok then raise exception 'ai_alerte_resultat réservé au service_role'; end if;
  v_ok := false; begin perform * from public.ai_alertes_liste(); exception when sqlstate '42501' then v_ok := true; end; if not v_ok then raise exception 'Liste des alertes réservée à la direction'; end if;
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  if (select count(*) from public.ai_alertes_liste(50)) < 5 then raise exception 'La direction doit lister les alertes'; end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- ── SMS entrant : STOP désinscrit, message enregistré, inconnu ignoré, doublon sans effet
  insert into public.ai_prospects(entreprise, telephone) values ('GARAGE SMS TEST', '07 07 07 07 07') returning id into v_p;
  r := public.ai_sms_entrant('+2250707070707', 'Bonjour, quel est le prix ?', 'ATid1'); if not (r ->> 'ok')::boolean or (r ->> 'opt_out')::boolean then raise exception 'SMS entrant ordinaire : enregistré, sans désinscription : %', r; end if;
  if (select count(*) from public.ai_messages where prospect_id = v_p and canal = 'sms' and sens = 'entrant') <> 1 then raise exception 'SMS entrant enregistré dans le fil unifié'; end if;
  r := public.ai_sms_entrant('+2250707070707', 'STOP', 'ATid2'); if not (r ->> 'opt_out')::boolean then raise exception 'STOP doit désinscrire : %', r; end if;
  if not (select opt_out from public.ai_prospects where id = v_p) then raise exception 'Prospect non désinscrit'; end if;
  perform public.ai_sms_entrant('+2250707070707', 'STOP', 'ATid2'); if (select count(*) from public.ai_messages where prospect_id = v_p and canal = 'sms') <> 2 then raise exception 'Un identifiant déjà reçu ne crée pas de doublon'; end if;
  r := public.ai_sms_entrant('+22599999999', 'STOP', 'ATid3'); if not coalesce((r ->> 'inconnu')::boolean, false) then raise exception 'Numéro inconnu ignoré'; end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  v_ok := false; begin perform public.ai_sms_entrant('+2250707070707', 'x', 'y'); exception when sqlstate '42501' then v_ok := true; end; if not v_ok then raise exception 'ai_sms_entrant réservé au service_role'; end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- ── MCP : déclaration stricte, activation, liste blanche, plafond
  perform set_config('request.jwt.claim.role', 'authenticated', true); perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform public.ai_mcp_serveur_enregistrer('taux_bceao', 'Taux BCEAO', 'https://mcp.exemple.com/mcp', null, array['lire_taux'], true); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Un commercial ne déclare pas de serveur MCP'; end if;
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  foreach v_id in array array[1,2,3,4,5,6,7] loop
    v_ok := false;
    begin
      case v_id
        when 1 then perform public.ai_mcp_serveur_enregistrer('srv_test', 'Test', 'https://mcp.exemple.com/mcp', null, array['lire_taux'], false);
        when 2 then perform public.ai_mcp_serveur_enregistrer('srv_test', 'Test', 'http://mcp.exemple.com/mcp', null, array['lire_taux'], true);
        when 3 then perform public.ai_mcp_serveur_enregistrer('srv_test', 'Test', 'https://localhost/mcp', null, array['lire_taux'], true);
        when 4 then perform public.ai_mcp_serveur_enregistrer('srv_test', 'Test', 'https://10.1.2.3/mcp', null, array['lire_taux'], true);
        when 5 then perform public.ai_mcp_serveur_enregistrer('srv_test', 'Test', 'https://mcp.exemple.com:8443/mcp', null, array['lire_taux'], true);
        when 6 then perform public.ai_mcp_serveur_enregistrer('srv_test', 'Test', 'https://mcp.exemple.com/mcp', null, array['../../etc'], true);
        else perform public.ai_mcp_serveur_enregistrer('srv_test', 'Test', 'https://mcp.exemple.com/mcp', 'PAS_MCP_X', array['lire_taux'], true);
      end case;
    exception when others then v_ok := true; end;
    if not v_ok then raise exception 'Déclaration MCP invalide acceptée (cas %)', v_id; end if;
  end loop;
  r := public.ai_mcp_serveur_enregistrer('taux_bceao', 'Taux BCEAO', 'https://mcp.exemple.com/mcp', 'MCP_TAUX_TOKEN', array['lire_taux', 'historique'], true);
  if (r ->> 'actif')::boolean then raise exception 'Un serveur déclaré est désactivé par défaut'; end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_ok := false; begin perform public.ai_mcp_pour_appel(v_ag, null, 'taux_bceao', 'lire_taux'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Un serveur désactivé ne peut pas être appelé'; end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform public.ai_mcp_serveur_activer('taux_bceao', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  r := public.ai_mcp_pour_appel(v_ag, null, 'taux_bceao', 'lire_taux'); if r ->> 'url' <> 'https://mcp.exemple.com/mcp' or r ->> 'secret_nom' <> 'MCP_TAUX_TOKEN' then raise exception 'Résolution attendue : %', r; end if;
  v_ok := false; begin perform public.ai_mcp_pour_appel(v_ag, null, 'taux_bceao', 'supprimer_tout'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Un outil hors liste blanche doit être refusé'; end if;
  v_ok := false; begin perform public.ai_mcp_pour_appel(v_ag, null, 'inconnu', 'lire_taux'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Un serveur inconnu doit être refusé'; end if;
  update public.ai_connectors set statut = 'desactive' where code = 'mcp_generique';
  v_ok := false; begin perform public.ai_mcp_pour_appel(v_ag, null, 'taux_bceao', 'lire_taux'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Connecteur MCP désactivé : aucun appel'; end if;
  update public.ai_connectors set statut = 'actif', plafond_jour = 1 where code = 'mcp_generique';
  if (select count(*) from public.ai_actions where action = 'connecteur_usage' and payload ->> 'connecteur' = 'mcp_generique' and at > now() - interval '1 day') >= 1 then
    v_ok := false; begin perform public.ai_mcp_pour_appel(v_ag, null, 'taux_bceao', 'lire_taux'); exception when others then v_ok := true; end; if not v_ok then raise exception 'Plafond journalier MCP non appliqué'; end if;
  end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true); perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform public.ai_mcp_pour_appel(v_ag, null, 'taux_bceao', 'lire_taux'); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'ai_mcp_pour_appel réservé au service_role'; end if;
  v_ok := false; begin perform public.ai_mcp_serveur_activer('taux_bceao', false); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Un commercial ne gère pas les serveurs MCP'; end if;
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  if (select count(*) from public.ai_mcp_serveurs_liste()) <> 1 then raise exception 'La direction doit lister les serveurs'; end if;
  if (select count(*) from public.ai_actions where action in ('mcp_serveur_declare', 'mcp_serveur_statut')) < 2 then raise exception 'Déclarations et activations MCP journalisées'; end if;
end
$test$;
rollback;
