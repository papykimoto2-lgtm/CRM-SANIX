-- Connecteurs d'écriture (Google Agenda, Mobile Money) : demandes confirmées par la direction, exécution atomique, paiements vérifiés.
begin;
do $test$
declare
  v_dir uuid := gen_random_uuid(); v_com uuid := gen_random_uuid(); v_ag uuid; r jsonb; v_d1 uuid; v_d2 uuid; v_d3 uuid; v_pay uuid; v_ok boolean; v_n int; v_s text; v_pros uuid;
  v_deb text := to_char(now() + interval '2 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'); v_fin text := to_char(now() + interval '2 days 1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
begin
  insert into auth.users(id) values (v_dir), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction écriture', 'direction'), (v_com, 'Commercial écriture', 'commercial');
  select id into v_ag from public.ai_agents where code = 'sanix_ai_sales_director';
  insert into public.ai_prospects(entreprise) values ('GARAGE PAIEMENT TEST') returning id into v_pros;
  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- Connecteur « à configurer » : aucune demande possible
  v_ok := false; begin perform public.ai_connector_demande_creer(v_ag, null, 'google_calendar', jsonb_build_object('titre', 'Démo test', 'debut', v_deb, 'fin', v_fin)); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Un connecteur à configurer ne doit accepter aucune demande'; end if;

  -- État de préparation : prêt → désactivé (jamais actif automatiquement) ; plus prêt → à configurer
  if public.ai_connector_sync_statut('google_calendar', true) <> 'desactive' then raise exception 'Prêt : statut désactivé attendu'; end if;
  if public.ai_connector_sync_statut('google_calendar', true) <> 'desactive' then raise exception 'Idempotent'; end if;
  update public.ai_connectors set statut = 'actif' where code in ('google_calendar', 'mobile_money');
  if public.ai_connector_sync_statut('mobile_money', false) <> 'a_configurer' then raise exception 'Plus prêt : à configurer attendu'; end if;
  update public.ai_connectors set statut = 'actif' where code = 'mobile_money';

  -- Agenda : validations
  foreach v_s in array array['{"titre":"ab","debut":"X","fin":"Y"}', '{"titre":"Démo","debut":"2020-01-01T10:00:00Z","fin":"2020-01-01T11:00:00Z"}'] loop
    v_ok := false; begin perform public.ai_connector_demande_creer(v_ag, null, 'google_calendar', v_s::jsonb); exception when others then v_ok := true; end;
    if not v_ok then raise exception 'Agenda : charge utile invalide acceptée : %', v_s; end if;
  end loop;
  v_ok := false; begin perform public.ai_connector_demande_creer(v_ag, null, 'google_calendar', jsonb_build_object('titre', 'Démo', 'debut', v_fin, 'fin', v_deb)); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Agenda : fin avant début acceptée'; end if;
  v_ok := false; begin perform public.ai_connector_demande_creer(v_ag, null, 'google_calendar', jsonb_build_object('titre', 'Démo', 'debut', v_deb, 'fin', to_char(now() + interval '2 days 6 hours', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Agenda : rendez-vous de plus de 4 h accepté'; end if;
  v_ok := false; begin perform public.ai_connector_demande_creer(v_ag, null, 'google_calendar', jsonb_build_object('titre', 'Démo', 'debut', v_deb, 'fin', v_fin, 'invite_email', 'pas-un-email')); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Agenda : e-mail invalide accepté'; end if;
  r := public.ai_connector_demande_creer(v_ag, null, 'google_calendar', jsonb_build_object('titre', 'Démo SANIX Garage', 'debut', v_deb, 'fin', v_fin, 'invite_email', 'client@garage.ci'));
  v_d1 := (r ->> 'demande_id')::uuid; if r ->> 'statut' <> 'en_attente' then raise exception 'Demande en attente attendue : %', r; end if;
  r := public.ai_connector_demande_creer(v_ag, null, 'google_calendar', jsonb_build_object('titre', 'Démo SANIX Garage', 'debut', v_deb, 'fin', v_fin, 'invite_email', 'client@garage.ci'));
  if not coalesce((r ->> 'doublon')::boolean, false) or (r ->> 'demande_id')::uuid <> v_d1 then raise exception 'Le doublon doit renvoyer la même demande'; end if;

  -- Mobile Money : validations de montant, objet, prospect
  foreach v_s in array array['99', '101', '1500.5', '6000000', '0', '"abc"'] loop
    v_ok := false; begin perform public.ai_connector_demande_creer(v_ag, null, 'mobile_money', jsonb_build_object('montant', v_s::jsonb, 'objet', 'Licence Garage Pro')); exception when others then v_ok := true; end;
    if not v_ok then raise exception 'Mobile Money : montant invalide accepté : %', v_s; end if;
  end loop;
  v_ok := false; begin perform public.ai_connector_demande_creer(v_ag, null, 'mobile_money', jsonb_build_object('montant', 5000, 'objet', 'x')); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Mobile Money : objet trop court accepté'; end if;
  v_ok := false; begin perform public.ai_connector_demande_creer(v_ag, null, 'mobile_money', jsonb_build_object('montant', 5000, 'objet', 'Licence Garage Pro', 'prospect_id', gen_random_uuid())); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Mobile Money : prospect inconnu accepté'; end if;
  v_ok := false; begin perform public.ai_connector_demande_creer(v_ag, null, 'sms', '{}'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Un connecteur sans écriture ne doit pas recevoir de demande'; end if;
  r := public.ai_connector_demande_creer(v_ag, null, 'mobile_money', jsonb_build_object('montant', 25000, 'objet', 'Licence Garage Pro — 1 an', 'prospect_id', v_pros));
  v_d2 := (r ->> 'demande_id')::uuid;

  -- Plafond de 5 demandes en attente par agent
  for i in 1..3 loop perform public.ai_connector_demande_creer(v_ag, null, 'mobile_money', jsonb_build_object('montant', 1000 + i * 5, 'objet', 'Paiement ' || i || ' test')); end loop;
  v_ok := false; begin perform public.ai_connector_demande_creer(v_ag, null, 'mobile_money', jsonb_build_object('montant', 7000, 'objet', 'Paiement de trop')); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Plafond de 5 demandes en attente non appliqué'; end if;

  -- Décision : direction seulement, une seule fois ; refus et expiration
  perform set_config('request.jwt.claim.role', 'authenticated', true); perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform public.ai_connector_demande_decider(v_d1, true); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Un commercial ne doit pas décider'; end if;
  v_ok := false; begin perform * from public.ai_connector_demandes_liste(); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Liste des demandes réservée à la direction'; end if;
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  if (select count(*) from public.ai_connector_demandes_liste(30) where statut = 'en_attente') < 5 then raise exception 'Les demandes en attente doivent apparaître'; end if;
  r := public.ai_connector_demande_decider(v_d1, true, 'ok'); if r ->> 'statut' <> 'approuvee' then raise exception 'Approbation attendue'; end if;
  v_ok := false; begin perform public.ai_connector_demande_decider(v_d1, false); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Une demande décidée ne peut plus l''être'; end if;
  select id into v_d3 from public.ai_connector_demandes where statut = 'en_attente' and connecteur = 'mobile_money' and id <> v_d2 limit 1;
  r := public.ai_connector_demande_decider(v_d3, false, 'non'); if r ->> 'statut' <> 'refusee' then raise exception 'Refus attendu'; end if;
  update public.ai_connector_demandes set created_at = now() - interval '4 days' where id = v_d2;
  v_ok := false; begin perform public.ai_connector_demande_decider(v_d2, true); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Une demande de plus de 3 jours doit expirer'; end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- Exécution atomique : seule une demande approuvée est prise, une seule fois ; résultat enregistré une seule fois
  v_ok := false; begin perform public.ai_connector_demande_prendre(v_d3); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Une demande refusée ne s''exécute pas'; end if;
  r := public.ai_connector_demande_prendre(v_d1); if r ->> 'connecteur' <> 'google_calendar' or r -> 'payload' ->> 'titre' <> 'Démo SANIX Garage' then raise exception 'Charge utile attendue : %', r; end if;
  v_ok := false; begin perform public.ai_connector_demande_prendre(v_d1); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Double exécution possible'; end if;
  perform public.ai_connector_demande_resultat(v_d1, true, '{"evenement":"sxabc"}');
  if (select statut from public.ai_connector_demandes where id = v_d1) <> 'executee' then raise exception 'Statut exécutée attendu'; end if;
  v_ok := false; begin perform public.ai_connector_demande_resultat(v_d1, true, '{}'); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Résultat enregistrable une seule fois'; end if;

  -- Paiements : création idempotente, mise à jour vérifiée, écart de montant, définitif une fois accepté
  update public.ai_connector_demandes set created_at = now(), statut = 'en_execution' where id = v_d2;
  v_pay := public.ai_paiement_creer(v_d2, 'SXtest00001', 'https://checkout.cinetpay.com/payment/abc', 25000, 'Licence Garage Pro — 1 an', null, v_pros);
  if public.ai_paiement_creer(v_d2, 'SXtest00002', 'https://autre', 25000, 'Licence Garage Pro — 1 an', null, v_pros) <> v_pay then raise exception 'Création idempotente par demande'; end if;
  if not public.ai_paiement_existe('SXtest00001') then raise exception 'Paiement en attente attendu'; end if;
  r := public.ai_paiement_maj('SXtest00001', 'attente', null, null, null, null); if r ->> 'statut' <> 'attente' then raise exception 'Attente attendue'; end if;
  r := public.ai_paiement_maj('SXtest00001', 'accepte', 25000, 'XOF', 'OM', now()); if r ->> 'statut' <> 'accepte' then raise exception 'Accepté attendu : %', r; end if;
  r := public.ai_paiement_maj('SXtest00001', 'refuse', 25000, 'XOF', null, null); if not coalesce((r ->> 'deja')::boolean, false) then raise exception 'Un paiement accepté est définitif'; end if;
  if public.ai_paiement_existe('SXtest00001') then raise exception 'Un paiement accepté n''est plus attendu'; end if;
  insert into public.ai_paiements_mm(transaction_id, client_rid, montant, objet) values ('SXtest00003', 'c_77', 10000, 'Paiement écart test');
  r := public.ai_paiement_maj('SXtest00003', 'accepte', 5000, 'XOF', 'MTN', now());
  if r ->> 'statut' <> 'ecart' or (r ->> 'ok')::boolean then raise exception 'Un montant différent ne doit jamais être accepté : %', r; end if;
  r := public.ai_paiement_maj('SXtest00003', 'accepte', 10000, 'EUR', null, now()); if r ->> 'statut' <> 'ecart' then raise exception 'Une devise différente est un écart'; end if;
  r := public.ai_paiement_maj('SXinconnu99', 'accepte', 1, 'XOF', null, null); if not coalesce((r ->> 'inconnu')::boolean, false) then raise exception 'Transaction inconnue ignorée'; end if;
  v_ok := false; begin perform public.ai_paiement_maj('SXtest00003', 'nimporte', 1, 'XOF', null, null); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Statut invalide refusé'; end if;
  v_ok := false; begin insert into public.ai_paiements_mm(transaction_id, montant, objet) values ('mauvais id', 1000, 'xxx'); exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'Identifiant de transaction non conforme accepté'; end if;

  -- Lecture agent (sans lien) et accès direction
  select count(*) into v_n from public.ai_paiement_statut_agent(null, v_pros) where statut = 'accepte' and reference = 'SXtest00001';
  if v_n <> 1 then raise exception 'L''agent doit voir le statut du paiement du prospect'; end if;
  if pg_get_function_result('public.ai_paiement_statut_agent(text, uuid)'::regprocedure) like '%lien%' then raise exception 'Le lien de paiement ne doit jamais être exposé aux agents'; end if;
  v_ok := false; begin perform * from public.ai_paiement_statut_agent(null, null); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Un critère est obligatoire'; end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true); perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform * from public.ai_paiements_liste(); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Paiements réservés à la direction'; end if;
  v_ok := false; begin perform public.ai_paiement_maj('SXtest00001', 'accepte', 1, 'XOF', null, null); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'La mise à jour d''un paiement est réservée au service_role'; end if;
  v_ok := false; begin perform public.ai_connector_sync_statut('google_calendar', true); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'La synchronisation est réservée au service_role'; end if;
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  if (select count(*) from public.ai_paiements_liste(10)) < 2 then raise exception 'La direction doit lister les paiements'; end if;

  -- Audit
  if (select count(*) from public.ai_actions where action in ('connecteur_decision', 'connecteur_execution', 'paiement_maj')) < 5 then raise exception 'Décisions, exécutions et paiements doivent être journalisés'; end if;
end
$test$;
rollback;
