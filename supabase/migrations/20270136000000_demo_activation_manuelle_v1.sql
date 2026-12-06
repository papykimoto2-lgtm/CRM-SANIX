-- Activation manuelle des comptes démo : le prospect demande un accès (statut en_attente) → le propriétaire est notifié → il approuve (code + lien) → le prospect active.
-- Relançable. Écriture : service_role uniquement (fonction Edge demo-activation).
do $$ begin
  alter table public.crm_demo_comptes drop constraint if exists crm_demo_comptes_statut_check;
  alter table public.crm_demo_comptes add constraint crm_demo_comptes_statut_check check (statut in ('en_attente', 'cree', 'code_envoye', 'active', 'converti'));
end $$;

-- Demande d'accès (page publique) : crée le compte « en_attente » et le prospect. Limites anti-abus : 3 / contact / heure, 100 / logiciel / heure, 300 au total / heure.
create or replace function public.crm_demo_demander(
  p_logiciel text, p_erp_ref text, p_nom text, p_entreprise text, p_email text, p_telephone text, p_canal text
) returns table(id uuid, statut text, canal text, nouveau boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v public.crm_demo_comptes; v_tel text := nullif(public.ai_norm_phone(p_telephone), ''); v_mail text := nullif(lower(trim(p_email)), ''); v_pid uuid; v_ent text;
begin
  select * into v from public.crm_demo_comptes c where c.logiciel = p_logiciel and c.erp_ref = p_erp_ref;
  if found then return query select v.id, v.statut, v.canal, false; return; end if;
  if (select count(*) from public.crm_demo_comptes c where c.created_at > now() - interval '1 hour' and ((v_mail is not null and c.email = v_mail) or (v_tel is not null and c.telephone = v_tel))) >= 3 then
    raise exception 'Trop de demandes pour ce contact : réessayez dans une heure' using errcode = 'P0429'; end if;
  if (select count(*) from public.crm_demo_comptes c where c.logiciel = p_logiciel and c.created_at > now() - interval '1 hour') >= 100
     or (select count(*) from public.crm_demo_comptes c where c.created_at > now() - interval '1 hour') >= 300 then
    raise exception 'Service momentanément saturé : réessayez dans une heure' using errcode = 'P0429'; end if;
  v_ent := coalesce(nullif(trim(p_entreprise), ''), nullif(trim(p_nom), ''), 'Démo ' || p_logiciel);
  if length(v_ent) < 2 then v_ent := 'Démo ' || p_logiciel; end if;
  select p.id into v_pid from public.ai_prospects p where (v_mail is not null and lower(p.email) = v_mail) or (v_tel is not null and p.phone_norm = v_tel) limit 1;
  if v_pid is null then
    begin
      insert into public.ai_prospects(entreprise, decideur, telephone, whatsapp, email, source, produits_recommandes, consentement)
      values (left(v_ent, 200), left(nullif(trim(p_nom), ''), 200), v_tel, case when p_canal = 'whatsapp' then v_tel end, v_mail, 'demo:' || p_logiciel, array[p_logiciel],
              jsonb_build_object(p_canal, jsonb_build_object('at', now(), 'preuve', 'Demande de compte démo ' || p_logiciel)))
      returning ai_prospects.id into v_pid;
    exception when unique_violation then v_pid := null; end;
  end if;
  return query insert into public.crm_demo_comptes as c(logiciel, erp_ref, nom, entreprise, email, telephone, canal, statut, prospect_id)
    values (p_logiciel, p_erp_ref, left(nullif(trim(p_nom), ''), 200), left(nullif(trim(p_entreprise), ''), 200), v_mail, v_tel, p_canal, 'en_attente', v_pid)
    returning c.id, c.statut, c.canal, true;
end $$;

-- Approbation par le propriétaire : pose le code (haché par la fonction Edge) valable p_ttl_min minutes (24 h par défaut).
create or replace function public.crm_demo_approuver(p_id uuid, p_code_hash text, p_ttl_min integer default 1440)
returns table(id uuid, logiciel text, erp_ref text, nom text, entreprise text, email text, telephone text, canal text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v public.crm_demo_comptes;
begin
  select * into v from public.crm_demo_comptes c where c.id = p_id for update;
  if not found then raise exception 'Compte démo introuvable' using errcode = 'P0002'; end if;
  if v.statut in ('active', 'converti') then raise exception 'Compte déjà activé' using errcode = 'P0409'; end if;
  update public.crm_demo_comptes c set code_hash = p_code_hash, code_expire_at = now() + make_interval(mins => greatest(5, least(p_ttl_min, 10080))), essais = 0,
    envois = c.envois + 1, dernier_envoi_at = now(), statut = 'code_envoye' where c.id = v.id;
  return query select v.id, v.logiciel, v.erp_ref, v.nom, v.entreprise, v.email, v.telephone, v.canal;
end $$;

revoke all on function public.crm_demo_demander(text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.crm_demo_approuver(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.crm_demo_demander(text, text, text, text, text, text, text) to service_role;
grant execute on function public.crm_demo_approuver(uuid, text, integer) to service_role;

-- Activation : un compte encore « en_attente » (pas de code émis) répond explicitement.
create or replace function public.crm_demo_activer(p_logiciel text, p_erp_ref text, p_code_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.crm_demo_comptes;
begin
  select * into v from public.crm_demo_comptes where logiciel = p_logiciel and erp_ref = p_erp_ref for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  if v.statut in ('active', 'converti') then return jsonb_build_object('ok', true, 'statut', v.statut, 'deja', true); end if;
  if v.statut = 'en_attente' then return jsonb_build_object('ok', false, 'erreur', 'en_attente'); end if;
  if v.code_hash is null or v.code_expire_at is null or v.code_expire_at < now() then return jsonb_build_object('ok', false, 'erreur', 'expire'); end if;
  if v.essais >= 5 then return jsonb_build_object('ok', false, 'erreur', 'trop_essais'); end if;
  if v.code_hash <> p_code_hash then
    update public.crm_demo_comptes set essais = essais + 1 where id = v.id;
    return jsonb_build_object('ok', false, 'erreur', 'code_invalide', 'restants', 4 - v.essais);
  end if;
  update public.crm_demo_comptes set statut = 'active', activated_at = now(), code_hash = null, code_expire_at = null, essais = 0 where id = v.id;
  return jsonb_build_object('ok', true, 'statut', 'active');
end $$;
