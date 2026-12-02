-- Données sensibles : cartes (Luhn), IBAN (modulo 97), clés et jetons masqués ; aucun faux positif sur numéros ordinaires ; masquage à l'écriture en mémoire et dans le fil.
begin;
do $test$
declare v text; v_dir uuid := gen_random_uuid(); v_ag uuid; r jsonb; v_dept text; v_dg uuid;
begin
  -- cartes
  v := public.ai_masquer_sensible('Ma carte est la 4111 1111 1111 1111 exp 12/28');
  if v not like '%[carte masquée]%' or v like '%4111%' then raise exception 'Carte Visa de test non masquée : %', v; end if;
  v := public.ai_masquer_sensible('Paiement 5555-5555-5555-4444 reçu'); if v not like '%[carte masquée]%' then raise exception 'Carte Mastercard (tirets) : %', v; end if;
  v := public.ai_masquer_sensible('378282246310005'); if v <> '[carte masquée]' then raise exception 'Carte Amex 15 chiffres : %', v; end if;
  -- IBAN
  v := public.ai_masquer_sensible('IBAN GB82 WEST 1234 5698 7654 32 merci'); if v not like '%[IBAN masqué]%' or v like '%WEST%' then raise exception 'IBAN GB non masqué : %', v; end if;
  v := public.ai_masquer_sensible('FR1420041010050500013M02606'); if v <> '[IBAN masqué]' then raise exception 'IBAN FR : %', v; end if;
  -- clés et jetons
  v := public.ai_masquer_sensible('clé sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456 ok'); if v not like '%[clé masquée]%' or v like '%abcdefghij%' then raise exception 'Clé sk- : %', v; end if;
  v := public.ai_masquer_sensible('AKIAABCDEFGHIJKLMNOP'); if v <> '[clé masquée]' then raise exception 'Clé AWS : %', v; end if;
  v := public.ai_masquer_sensible('jeton eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U fin'); if v not like '%[jeton masqué]%' then raise exception 'JWT : %', v; end if;
  v := public.ai_masquer_sensible(E'-----BEGIN RSA PRIVATE KEY-----\nMIIEow...\n-----END RSA PRIVATE KEY-----'); if v <> '[clé masquée]' then raise exception 'Clé privée : %', v; end if;
  -- aucun faux positif
  foreach v in array array['Commande CMD-2026-001 de 25 000 000 FCFA', 'Appeler le +225 07 79 18 10 75', 'WhatsApp 2250779181075', 'Numéro 4111 1111 1111 1112 invalide (Luhn)', 'Référence AB12 3456 7890 non IBAN', 'Facture 20261202123456789 du 02/12/2026', 'Le 2026-12-02 à 10:00 : rien à masquer'] loop
    if public.ai_masquer_sensible(v) <> v then raise exception 'Faux positif : % → %', v, public.ai_masquer_sensible(v); end if;
  end loop;
  if public.ai_masquer_sensible(null) is not null or public.ai_masquer_sensible('') <> '' then raise exception 'null et vide inchangés'; end if;

  -- masquage à l'écriture : mémoire du président et fil de conversation
  insert into auth.users(id) values (v_dir);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction masquage', 'direction');
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  r := public.ai_jarvis_memoriser('Le client paie par carte 4111 1111 1111 1111 chaque mois', 'fait');
  if (select contenu from public.ai_jarvis_memory where id = (r ->> 'id')::bigint) like '%4111%' then raise exception 'Mémoire du président : carte stockée en clair'; end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform public.ai_jarvis_fil_ecrire(v_dir, 'user', 'Mon IBAN est GB82 WEST 1234 5698 7654 32', 'llm', 'message', 'sess-test', null);
  if exists (select 1 from public.ai_jarvis_fil where contenu like '%WEST 1234%') then raise exception 'Fil : IBAN stocké en clair'; end if;
  -- mémoire d'agent
  select id into v_dept from public.ai_departments order by id limit 1;
  if v_dept is null then insert into public.ai_departments(id, nom, mission, couleur) values ('test_msq', 'Département masquage', 'Test', '#000000') returning id into v_dept; end if;
  select id into v_dg from public.ai_agents where niveau = 1 and archived_at is null order by created_at limit 1;
  if v_dg is null then insert into public.ai_agents(code, nom, fonction, departement_id, niveau) values ('test_msq_dg', 'DG test', 'Direction', v_dept, 1) returning id into v_dg; end if;
  insert into public.ai_agent_memory(agent_id, contenu, importance) values (v_dg, 'Clé fournie : sk-live-abcdefghijklmnopqrstuvwxyz0123', 3);
  if exists (select 1 from public.ai_agent_memory where contenu like '%abcdefghijkl%') then raise exception 'Mémoire d''agent : clé stockée en clair'; end if;
end
$test$;
rollback;
