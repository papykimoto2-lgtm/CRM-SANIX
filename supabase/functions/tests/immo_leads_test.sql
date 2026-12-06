-- Leads immobiliers : création par l'agent, anonymisation des particuliers, doublons, droits. psql -d <base avec migrations> -f immo_leads_test.sql
begin;
do $test$
declare j jsonb; v_id uuid; v_dir uuid := '00000000-0000-0000-0000-0000000000a1'; v_com uuid := '00000000-0000-0000-0000-0000000000a2';
begin
  insert into auth.users(id) values (v_dir), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Président', 'direction'), (v_com, 'Commercial', 'commercial');
  perform set_config('request.jwt.claim.role', 'service_role', true);

  j := public.immo_lead_creer('{"type":"particulier","nom":"Koffi Yao","telephone":"07 07 00 00 01","email":"koffi@ex.ci","signal_achat":"Cherche une villa à Bingerville","commune":"Bingerville","crit_solvabilite":20,"crit_urgence":15,"source_url":"https://ex.ci/a"}');
  if not (j->>'ok')::boolean or not (j->>'anonymise')::boolean then raise exception 'Particulier sans opt-in : anonymisation attendue %', j; end if;
  if exists (select 1 from public.immo_leads where id = (j->>'lead_id')::uuid and (nom is not null or telephone is not null or email is not null)) then raise exception 'Coordonnées conservées pour un particulier sans opt-in'; end if;

  j := public.immo_lead_creer('{"type":"particulier","nom":"Awa Traoré","telephone":"07 07 00 00 02","signal_achat":"Formulaire : cherche maison 4 pièces","base_legale":"opt_in","preuve_consentement":"formulaire landing 06/12","source_type":"campagne"}');
  v_id := (j->>'lead_id')::uuid;
  if not exists (select 1 from public.immo_leads where id = v_id and nom = 'Awa Traoré' and consentement ? 'preuve') then raise exception 'Opt-in : coordonnées et preuve attendues'; end if;
  j := public.immo_lead_creer('{"type":"particulier","nom":"Autre nom","telephone":"+225 0707000002","signal_achat":"Doublon par téléphone","base_legale":"opt_in"}');
  if not (j->>'doublon')::boolean then raise exception 'Doublon téléphone non détecté %', j; end if;

  j := public.immo_lead_creer('{"type":"groupe","organisation":"Mutuelle Habitat Plateau","signal_achat":"Projet d''achat groupé de 40 maisons","type_bien":"groupe","nb_unites":40,"budget_estime":1200000000,"crit_solvabilite":25,"crit_urgence":15,"crit_decideur":15,"crit_taille":15,"crit_fiabilite":8,"source_url":"https://ex.ci/mutuelle"}');
  if (select priorite from public.immo_leads where id = (j->>'lead_id')::uuid) <> 'prioritaire' then raise exception 'Score 78 : prioritaire attendu'; end if;
  j := public.immo_lead_creer('{"type":"groupe","organisation":"Mutuelle Habitat Plateau","signal_achat":"Même page","source_url":"https://ex.ci/mutuelle"}');
  if not (j->>'doublon')::boolean then raise exception 'Doublon source non détecté'; end if;
  begin perform public.immo_lead_creer('{"type":"groupe","signal_achat":"Sans nom ni organisation"}'); raise exception 'Groupe sans identité accepté';
  exception when sqlstate '22023' then null; end;
  begin perform public.immo_lead_creer('{"type":"inconnu","nom":"x","signal_achat":"type invalide"}'); raise exception 'Type invalide accepté';
  exception when sqlstate '22023' then null; end;
  begin perform public.immo_lead_creer('{"type":"employeur","organisation":"Société X","signal_achat":"Logement du personnel","crit_taille":99}'); raise exception 'Critère hors borne accepté';
  exception when check_violation then null; end;
  begin update public.immo_leads set cession_autorisee = true where type = 'particulier' and base_legale = 'public_professionnel'; raise exception 'Cession d''une fiche anonyme acceptée';
  exception when check_violation then null; end;

  -- Droits : commercial sans accès, direction en lecture/revue, appelant authentifié sans création
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_com::text, true);
  if (select count(*) from public.immo_leads) <> 0 then raise exception 'Un commercial lit les leads'; end if;
  begin perform public.immo_lead_creer('{"type":"employeur","organisation":"Pirate","signal_achat":"création directe"}'); raise exception 'Création par un opérateur';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  if (select count(*) from public.immo_leads) <> 3 then raise exception 'La direction doit lire les 3 leads, obtenu %', (select count(*) from public.immo_leads); end if;
  update public.immo_leads set statut_revue = 'retenu', notes = 'à étudier' where id = v_id;
  if (select statut_revue from public.immo_leads where id = v_id) <> 'retenu' then raise exception 'Revue refusée à la direction'; end if;
  update public.immo_leads set cession_autorisee = true where id = v_id;
  begin update public.immo_leads set score_x = 1 where id = v_id; exception when undefined_column then null; end;
  begin update public.immo_leads set signal_achat = 'falsifié' where id = v_id; raise exception 'Modification du signal par la direction';
  exception when insufficient_privilege then null; end;
  reset role;
  raise notice 'immo_leads : OK';
end $test$;
rollback;
