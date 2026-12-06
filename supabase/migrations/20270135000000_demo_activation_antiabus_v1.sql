-- Activation des comptes démo : limites anti-abus pour l'inscription depuis une page publique (contact et logiciel).
create or replace function public.crm_demo_enregistrer(
  p_logiciel text, p_erp_ref text, p_nom text, p_entreprise text, p_email text, p_telephone text, p_canal text, p_code_hash text, p_ttl_min integer default 15, p_tenant_ref text default null
) returns table(id uuid, statut text, canal text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v public.crm_demo_comptes; v_tel text := nullif(public.ai_norm_phone(p_telephone), ''); v_mail text := nullif(lower(trim(p_email)), ''); v_pid uuid; v_ent text;
begin
  select * into v from public.crm_demo_comptes c where c.logiciel = p_logiciel and c.erp_ref = p_erp_ref for update;
  if found then
    if v.statut in ('active', 'converti') then return query select v.id, v.statut, v.canal; return; end if;
    if v.dernier_envoi_at is not null and v.dernier_envoi_at > now() - interval '60 seconds' then raise exception 'Patientez 60 secondes avant de redemander un code' using errcode = 'P0429'; end if;
    if v.envois >= 5 and v.dernier_envoi_at > now() - interval '1 hour' then raise exception 'Trop de demandes de code : réessayez dans une heure' using errcode = 'P0429'; end if;
    update public.crm_demo_comptes c set code_hash = p_code_hash, code_expire_at = now() + make_interval(mins => greatest(5, least(p_ttl_min, 60))), essais = 0,
      envois = case when c.dernier_envoi_at < now() - interval '1 hour' then 1 else c.envois + 1 end, dernier_envoi_at = now(), statut = 'cree'
    where c.id = v.id;
    return query select v.id, 'cree'::text, v.canal; return;
  end if;
  v_ent := coalesce(nullif(trim(p_entreprise), ''), nullif(trim(p_nom), ''), 'Démo ' || p_logiciel);
  if length(v_ent) < 2 then v_ent := 'Démo ' || p_logiciel; end if;
  -- Anti-abus (page publique) : un même contact ne reçoit pas plus de 3 codes par heure sur des comptes distincts, et un logiciel au plus 100 nouveaux comptes par heure.
  if (select count(*) from public.crm_demo_comptes c where c.created_at > now() - interval '1 hour' and ((v_mail is not null and c.email = v_mail) or (v_tel is not null and c.telephone = v_tel))) >= 3 then
    raise exception 'Trop de demandes pour ce contact : réessayez dans une heure' using errcode = 'P0429';
  end if;
  if (select count(*) from public.crm_demo_comptes c where c.logiciel = p_logiciel and c.created_at > now() - interval '1 hour') >= 100 then
    raise exception 'Service momentanément saturé : réessayez dans une heure' using errcode = 'P0429';
  end if;
  select p.id into v_pid from public.ai_prospects p where (v_mail is not null and lower(p.email) = v_mail) or (v_tel is not null and p.phone_norm = v_tel) limit 1;
  if v_pid is null then
    begin
      insert into public.ai_prospects(entreprise, decideur, telephone, whatsapp, email, source, produits_recommandes, consentement)
      values (left(v_ent, 200), left(nullif(trim(p_nom), ''), 200), v_tel, case when p_canal = 'whatsapp' then v_tel end, v_mail, 'demo:' || p_logiciel, array[p_logiciel],
              jsonb_build_object(p_canal, jsonb_build_object('at', now(), 'preuve', 'Inscription au compte démo ' || p_logiciel)))
      returning ai_prospects.id into v_pid;
    exception when unique_violation then v_pid := null; end;
  end if;
  return query insert into public.crm_demo_comptes as c(logiciel, erp_ref, nom, entreprise, email, telephone, canal, statut, code_hash, code_expire_at, envois, dernier_envoi_at, tenant_ref, prospect_id)
    values (p_logiciel, p_erp_ref, left(nullif(trim(p_nom), ''), 200), left(nullif(trim(p_entreprise), ''), 200), v_mail, v_tel, p_canal, 'cree', p_code_hash,
            now() + make_interval(mins => greatest(5, least(p_ttl_min, 60))), 1, now(), left(p_tenant_ref, 120), v_pid)
    returning c.id, c.statut, c.canal;
end $$;

