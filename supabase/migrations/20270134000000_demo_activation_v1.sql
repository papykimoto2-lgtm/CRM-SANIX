-- Activation des comptes démo des logiciels SANIX : inscription → code (e-mail / WhatsApp) → activation → conversion en client.
-- • crm_demo_cles    : une clé API par logiciel (hachée, révocable). Les ERP appellent la fonction Edge `demo-activation` côté serveur avec cette clé.
-- • crm_demo_comptes : un compte démo par (logiciel, erp_ref). Le code n'est jamais stocké en clair (HMAC calculé par la fonction Edge).
-- Écriture : service_role uniquement (fonction Edge). Lecture : opérateurs, sans le haché du code. Relançable.

create table if not exists public.crm_demo_cles (
  logiciel    text primary key check (logiciel ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  cle_hash    text not null check (cle_hash ~ '^[0-9a-f]{64}$'),
  actif       boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid
);

create table if not exists public.crm_demo_comptes (
  id               uuid primary key default gen_random_uuid(),
  logiciel         text not null check (logiciel ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  erp_ref          text not null check (length(erp_ref) between 1 and 120),
  nom              text check (nom is null or length(nom) <= 200),
  entreprise       text check (entreprise is null or length(entreprise) <= 200),
  email            text check (email is null or (length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  telephone        text check (telephone is null or telephone ~ '^[0-9]{8,15}$'),
  canal            text not null check (canal in ('email', 'whatsapp')),
  statut           text not null default 'cree' check (statut in ('cree', 'code_envoye', 'active', 'converti')),
  code_hash        text,
  code_expire_at   timestamptz,
  essais           smallint not null default 0 check (essais >= 0),
  envois           smallint not null default 0 check (envois >= 0),
  dernier_envoi_at timestamptz,
  tenant_ref       text check (tenant_ref is null or length(tenant_ref) <= 120),
  prospect_id      uuid references public.ai_prospects(id) on delete set null,
  created_at       timestamptz not null default now(),
  activated_at     timestamptz,
  converted_at     timestamptz,
  unique (logiciel, erp_ref),
  check ((canal = 'email' and email is not null) or (canal = 'whatsapp' and telephone is not null))
);
create index if not exists crm_demo_comptes_logiciel_idx on public.crm_demo_comptes (logiciel, created_at desc);
create index if not exists crm_demo_comptes_statut_idx on public.crm_demo_comptes (statut, created_at desc);

alter table public.crm_demo_cles enable row level security;
alter table public.crm_demo_comptes enable row level security;
revoke all on table public.crm_demo_cles from anon, authenticated;
revoke all on table public.crm_demo_comptes from anon, authenticated;
grant select (id, logiciel, erp_ref, nom, entreprise, email, telephone, canal, statut, code_expire_at, essais, envois, dernier_envoi_at, tenant_ref, prospect_id, created_at, activated_at, converted_at)
  on public.crm_demo_comptes to authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'crm_demo_comptes' and policyname = 'crm_demo_comptes_lecture') then
    create policy crm_demo_comptes_lecture on public.crm_demo_comptes for select to authenticated using (public.ai_is_operator());
  end if;
end $$;

-- ─── Clés API (direction) ───────────────────────────────────────────────
-- Crée ou remplace la clé d'un logiciel. La clé en clair n'est renvoyée qu'ici, une seule fois.
create or replace function public.crm_demo_cle_creer(p_logiciel text) returns text
language plpgsql security definer set search_path = public as $$
declare v_cle text;
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  if p_logiciel is null or p_logiciel !~ '^[a-z0-9][a-z0-9-]{1,60}$' then raise exception 'Identifiant de logiciel invalide'; end if;
  v_cle := 'sdk_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.crm_demo_cles(logiciel, cle_hash, actif, created_by)
  values (p_logiciel, encode(sha256(convert_to(v_cle, 'utf8')), 'hex'), true, auth.uid())
  on conflict (logiciel) do update set cle_hash = excluded.cle_hash, actif = true, created_at = now(), created_by = excluded.created_by;
  return v_cle;
end $$;

create or replace function public.crm_demo_cle_revoquer(p_logiciel text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  update public.crm_demo_cles set actif = false where logiciel = p_logiciel;
end $$;

create or replace function public.crm_demo_cles_etat() returns table(logiciel text, actif boolean, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.logiciel, c.actif, c.created_at from public.crm_demo_cles c where public.ai_is_operator() order by c.logiciel;
$$;

-- ─── Fonctions serveur (service_role) ───────────────────────────────────
create or replace function public.crm_demo_cle_verifier(p_logiciel text, p_cle_hash text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.crm_demo_cles where logiciel = p_logiciel and actif and cle_hash = p_cle_hash);
$$;

-- Inscription (ou renvoi) : crée le compte, enregistre le haché du nouveau code, crée la fiche prospect. Limite : 1 envoi / 60 s, 5 envois / heure.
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

create or replace function public.crm_demo_code_envoye(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.crm_demo_comptes set statut = 'code_envoye' where id = p_id and statut = 'cree';
$$;

-- Activation : compare le haché du code ; 5 essais par code ; code valable p_ttl_min minutes.
create or replace function public.crm_demo_activer(p_logiciel text, p_erp_ref text, p_code_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.crm_demo_comptes;
begin
  select * into v from public.crm_demo_comptes where logiciel = p_logiciel and erp_ref = p_erp_ref for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  if v.statut in ('active', 'converti') then return jsonb_build_object('ok', true, 'statut', v.statut, 'deja', true); end if;
  if v.code_hash is null or v.code_expire_at is null or v.code_expire_at < now() then return jsonb_build_object('ok', false, 'erreur', 'expire'); end if;
  if v.essais >= 5 then return jsonb_build_object('ok', false, 'erreur', 'trop_essais'); end if;
  if v.code_hash <> p_code_hash then
    update public.crm_demo_comptes set essais = essais + 1 where id = v.id;
    return jsonb_build_object('ok', false, 'erreur', 'code_invalide', 'restants', 4 - v.essais);
  end if;
  update public.crm_demo_comptes set statut = 'active', activated_at = now(), code_hash = null, code_expire_at = null, essais = 0 where id = v.id;
  return jsonb_build_object('ok', true, 'statut', 'active');
end $$;

create or replace function public.crm_demo_etat(p_logiciel text, p_erp_ref text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('statut', statut, 'canal', canal, 'activated_at', activated_at, 'converted_at', converted_at)
                   from public.crm_demo_comptes where logiciel = p_logiciel and erp_ref = p_erp_ref), jsonb_build_object('statut', 'inconnu'));
$$;

revoke all on function public.crm_demo_cle_verifier(text, text), public.crm_demo_enregistrer(text, text, text, text, text, text, text, text, integer, text),
  public.crm_demo_code_envoye(uuid), public.crm_demo_activer(text, text, text), public.crm_demo_etat(text, text) from public, anon, authenticated;
grant execute on function public.crm_demo_cle_verifier(text, text), public.crm_demo_enregistrer(text, text, text, text, text, text, text, text, integer, text),
  public.crm_demo_code_envoye(uuid), public.crm_demo_activer(text, text, text), public.crm_demo_etat(text, text) to service_role;

-- ─── Opérateurs : statistiques et conversion ────────────────────────────
create or replace function public.crm_demo_stats(p_jours integer default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_j integer := greatest(1, least(coalesce(p_jours, 30), 365)); v jsonb;
begin
  if not public.ai_is_operator() then raise exception 'Réservé aux opérateurs' using errcode = '42501'; end if;
  select jsonb_build_object(
    'total', (select count(*) from public.crm_demo_comptes),
    'actives', (select count(*) from public.crm_demo_comptes where statut in ('active', 'converti')),
    'converties', (select count(*) from public.crm_demo_comptes where statut = 'converti'),
    'delai_moyen_min', (select round(avg(extract(epoch from activated_at - created_at)) / 60)::int from public.crm_demo_comptes where activated_at is not null),
    'par_logiciel', coalesce((select jsonb_agg(x order by x->>'logiciel') from (
        select jsonb_build_object('logiciel', logiciel, 'crees', count(*), 'actives', count(*) filter (where statut in ('active', 'converti')),
               'convertis', count(*) filter (where statut = 'converti')) x from public.crm_demo_comptes group by logiciel) t), '[]'::jsonb),
    'par_jour', coalesce((select jsonb_agg(x order by x->>'jour') from (
        select jsonb_build_object('jour', to_char(d.jour, 'YYYY-MM-DD'), 'crees', count(c.id), 'actives', count(c.id) filter (where c.statut in ('active', 'converti'))) x
        from generate_series((current_date - (v_j - 1))::timestamp, current_date::timestamp, interval '1 day') d(jour)
        left join public.crm_demo_comptes c on c.created_at::date = d.jour::date group by d.jour) t), '[]'::jsonb)
  ) into v;
  return v;
end $$;

create or replace function public.crm_demo_convertir(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.ai_is_operator() then raise exception 'Réservé aux opérateurs' using errcode = '42501'; end if;
  update public.crm_demo_comptes set statut = 'converti', converted_at = now() where id = p_id and statut = 'active';
  if not found then raise exception 'Seul un compte démo activé peut être converti en client'; end if;
end $$;

revoke all on function public.crm_demo_cle_creer(text), public.crm_demo_cle_revoquer(text), public.crm_demo_cles_etat(), public.crm_demo_stats(integer), public.crm_demo_convertir(uuid) from public, anon;
grant execute on function public.crm_demo_cle_creer(text), public.crm_demo_cle_revoquer(text), public.crm_demo_cles_etat(), public.crm_demo_stats(integer), public.crm_demo_convertir(uuid) to authenticated;
