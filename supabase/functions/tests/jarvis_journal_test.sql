-- Test d'intégration : journal des actions exécutées par Jarvis (direction uniquement).
begin;

do $test$
declare v_dir uuid := gen_random_uuid(); v_com uuid := gen_random_uuid(); v_ok boolean; v_n int;
begin
  insert into auth.users(id) values (v_dir), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction test journal', 'direction'), (v_com, 'Commercial test journal', 'commercial');

  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  perform public.ai_jarvis_journal('jarvis_execution', '{"kind":"crm","type":"crm_update","rids":["r1"],"champs":["statut"],"mode":"confirme"}'::jsonb, true);
  select count(*) into v_n from public.ai_actions where agent = 'jarvis' and action = 'jarvis_execution' and payload->>'par' = v_dir::text and payload->>'kind' = 'crm';
  if v_n <> 1 then raise exception 'Journal Jarvis : une ligne attendue, % trouvée(s)', v_n; end if;

  v_ok := false;
  begin perform public.ai_jarvis_journal('autre_action', '{}'::jsonb, true); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Journal Jarvis : une action inconnue doit être refusée'; end if;

  v_ok := false;
  begin perform public.ai_jarvis_journal('jarvis_execution', jsonb_build_object('x', repeat('a', 5000)), true); exception when others then v_ok := true; end;
  if not v_ok then raise exception 'Journal Jarvis : une charge trop volumineuse doit être refusée'; end if;

  perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false;
  begin perform public.ai_jarvis_journal('jarvis_execution', '{}'::jsonb, true); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Journal Jarvis : un commercial ne doit pas pouvoir journaliser'; end if;
end
$test$;

rollback;
