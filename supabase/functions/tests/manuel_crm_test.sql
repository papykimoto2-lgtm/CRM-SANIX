-- Manuel de procédures du CRM : contenu amorcé, recherche par mots et par onglet, droits, écriture réservée à la direction.
begin;
do $test$
declare v_dir uuid := gen_random_uuid(); v_com uuid := gen_random_uuid(); v_n int; v_ok boolean; r record; v_code text;
begin
  insert into auth.users(id) values (v_dir), (v_com);
  insert into public.ai_operators(user_id, nom, role) values (v_dir, 'Direction manuel', 'direction'), (v_com, 'Commercial manuel', 'commercial');
  select count(*) into v_n from public.ai_manuel;
  if v_n < 50 then raise exception 'Manuel amorcé attendu (>= 50 sections), % trouvées', v_n; end if;
  if not exists (select 1 from public.ai_manuel where vue = 'commandes') then raise exception 'Section Commandes absente'; end if;

  foreach v_code in array array['proc_salle_controle', 'proc_jarvis_utilisation', 'proc_connecteurs', 'proc_planification_envois', 'proc_whatsapp_dg', 'proc_relance_auto', 'proc_parametrage_agents', 'proc_memoire_jarvis'] loop
    if not exists (select 1 from public.ai_manuel where code = v_code and length(contenu) > 300) then raise exception 'Section % absente', v_code; end if;
  end loop;
  -- service_role (Jarvis) : recherche par mots de la question
  perform set_config('request.jwt.claim.role', 'service_role', true);
  select * into r from public.ai_manuel_chercher('Comment enregistrer un paiement sur une commande ?', null, 3) limit 1;
  if r.code is null or r.contenu not like '%paiement%' then raise exception 'Section paiement attendue, obtenu %', r.code; end if;
  select count(*) into v_n from public.ai_manuel_chercher('xyzzy qwerty', null, 3); if v_n <> 0 then raise exception 'Aucun résultat attendu pour une question hors manuel'; end if;
  select code into r from public.ai_manuel_chercher('xyzzy', 'licences', 3) limit 1;
  if r.code <> 'vue_licences' then raise exception 'Repli sur l''onglet affiché attendu, obtenu %', r.code; end if;
  select count(*) into v_n from public.ai_manuel_chercher('comment faire', null, 99); if v_n > 8 then raise exception 'Plafond de 8 sections'; end if;

  -- anon / authenticated non direction : refusé ; direction : autorisé
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_com::text, true);
  v_ok := false; begin perform * from public.ai_manuel_chercher('paiement'); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Un commercial ne doit pas interroger le manuel directement'; end if;
  v_ok := false; begin perform public.ai_manuel_ecrire('proc_x_test', 'Procédure test', 'Étape 1 : faire ceci. Étape 2 : faire cela.'); exception when sqlstate '42501' then v_ok := true; end;
  if not v_ok then raise exception 'Un commercial ne doit pas écrire dans le manuel'; end if;
  perform set_config('request.jwt.claim.sub', v_dir::text, true);
  perform public.ai_manuel_ecrire('proc_x_test', 'Procédure test', 'Étape 1 : faire ceci. Étape 2 : faire cela.');
  perform public.ai_manuel_ecrire('proc_x_test', 'Procédure test v2', 'Étape 1 : faire ceci autrement. Étape 2 : faire cela.');
  select titre into r from public.ai_manuel where code = 'proc_x_test'; if r.titre <> 'Procédure test v2' then raise exception 'Mise à jour attendue'; end if;
  if not exists (select 1 from public.ai_actions where action = 'manuel_ecrit') then raise exception 'Écriture non journalisée'; end if;
  v_ok := false; begin set local role authenticated; perform 1 from public.ai_manuel limit 1; exception when insufficient_privilege then v_ok := true; end; reset role;
  if not v_ok then raise exception 'Lecture directe de la table interdite'; end if;
end
$test$;
rollback;
