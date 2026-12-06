-- Activation manuelle : demande (en_attente) → approbation (code, 24 h) → activation ; limites anti-abus ; droits.
begin;
do $test$
declare r record; j jsonb; v_id uuid; v_n int;
begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  select * into r from public.crm_demo_demander('hotelsuite-erp', 'm1', 'Awa Koné', 'Hôtel Palmier', 'awa@palmier.ci', '+225 07 79 18 10 75', 'whatsapp');
  v_id := r.id; if r.statut <> 'en_attente' or not r.nouveau then raise exception 'en_attente attendu : % %', r.statut, r.nouveau; end if;
  if not exists (select 1 from public.crm_demo_comptes c join public.ai_prospects p on p.id = c.prospect_id where c.id = v_id and p.source = 'demo:hotelsuite-erp') then raise exception 'Fiche prospect non créée'; end if;
  select * into r from public.crm_demo_demander('hotelsuite-erp', 'm1', 'x', null, null, null, 'whatsapp');
  if r.id <> v_id or r.nouveau then raise exception 'Redemande idempotente attendue'; end if;
  j := public.crm_demo_activer('hotelsuite-erp', 'm1', repeat('a', 64)); if j->>'erreur' <> 'en_attente' then raise exception 'Activation avant approbation : %', j; end if;
  perform public.crm_demo_approuver(v_id, repeat('a', 64));
  if (select statut from public.crm_demo_comptes where id = v_id) <> 'code_envoye' then raise exception 'code_envoye attendu'; end if;
  if (select code_expire_at from public.crm_demo_comptes where id = v_id) < now() + interval '23 hours' then raise exception 'Validité 24 h attendue'; end if;
  j := public.crm_demo_activer('hotelsuite-erp', 'm1', repeat('b', 64)); if j->>'erreur' <> 'code_invalide' then raise exception 'Mauvais code : %', j; end if;
  j := public.crm_demo_activer('hotelsuite-erp', 'm1', repeat('a', 64)); if not (j->>'ok')::boolean then raise exception 'Bon code : %', j; end if;
  begin perform public.crm_demo_approuver(v_id, repeat('c', 64)); raise exception 'Approbation d''un compte activé acceptée';
  exception when sqlstate 'P0409' then null; end;
  begin perform public.crm_demo_approuver(gen_random_uuid(), repeat('c', 64)); raise exception 'Approbation d''un compte inconnu acceptée';
  exception when sqlstate 'P0002' then null; end;
  for i in 1..3 loop perform public.crm_demo_demander('hotelsuite-erp', 'spam' || i, null, null, 'spam@ex.ci', null, 'email'); end loop;
  begin perform public.crm_demo_demander('hotelsuite-erp', 'spam4', null, null, 'spam@ex.ci', null, 'email'); raise exception '4e demande du même contact acceptée';
  exception when sqlstate 'P0429' then null; end;
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  begin perform public.crm_demo_demander('hotelsuite-erp', 'z', null, null, 'z@ex.ci', null, 'email'); raise exception 'demander appelable par un opérateur';
  exception when insufficient_privilege then null; end;
  begin perform public.crm_demo_approuver(v_id, repeat('d', 64)); raise exception 'approuver appelable sans passer par la fonction Edge';
  exception when insufficient_privilege then null; end;
  reset role;
end
$test$;
rollback;
