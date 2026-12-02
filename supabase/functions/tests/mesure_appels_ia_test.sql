-- Mesure des appels IA : agrégation par agent et modèle, anciens appels (sans mesure) ignorés, accès direction / service.
begin;
do $test$
declare v_dir uuid := gen_random_uuid(); v_com uuid := gen_random_uuid(); r record; v_ok boolean;
begin
  insert into auth.users(id) values (v_dir), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction mesure', 'direction'), (v_com, 'Commercial mesure', 'commercial');
  perform set_config('request.jwt.claim.role', 'service_role', true);
  insert into public.ai_actions(agent, action, payload, ok, tokens_in, tokens_out, cout_usd) values
    ('agent:test_dg', 'llm_turn', '{"model":"claude-opus-5-5","entree_total":30000,"octets":{"systeme":12000,"outils":20000,"premier":60000,"suite":0}}', true, 3, 1200, 0.15),
    ('agent:test_dg', 'llm_turn', '{"model":"claude-opus-5-5","entree_total":50000,"octets":{"systeme":12000,"outils":20000,"premier":60000,"suite":40000}}', true, 3, 900, 0.07),
    ('agent:test_dg', 'llm_turn', '{"model":"claude-sonnet-5-5","entree_total":28000,"octets":{"systeme":12000,"outils":20000,"premier":55000,"suite":0}}', true, 3, 800, 0.04),
    ('agent:test_dg', 'llm_turn', '{"model":"claude-opus-5-5","cache_lu":0}', true, 3, 800, 9.99);   -- ancien appel : pas de mesure, ignoré
  select * into r from public.ai_llm_mesure(7) m where m.agent = 'agent:test_dg' and m.modele = 'claude-opus-5-5';
  if r.tours <> 2 or r.entree_moy <> 40000 or r.entree_max <> 50000 or r.systeme_car <> 12000 or r.outils_car <> 20000 or r.premier_car <> 60000 or r.suite_car <> 20000 or r.cout_usd <> 0.22 then raise exception 'Agrégat Opus inattendu : %', r; end if;
  if not exists (select 1 from public.ai_llm_mesure(7) m where m.agent = 'agent:test_dg' and m.modele = 'claude-sonnet-5-5' and m.tours = 1) then raise exception 'Ligne Sonnet attendue'; end if;
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform * from public.ai_llm_mesure(7); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Réservé à la direction'; end if;
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  if not exists (select 1 from public.ai_llm_mesure(7) m where m.agent = 'agent:test_dg') then raise exception 'La direction doit lire la mesure'; end if;
end
$test$;
rollback;
