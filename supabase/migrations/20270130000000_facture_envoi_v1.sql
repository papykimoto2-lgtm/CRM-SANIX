-- SANIX CRM — envoi des factures au client (e-mail / WhatsApp), manuel ou automatique.
-- Le client reçoit un LIEN personnel (jeton aléatoire 192 bits, 90 jours) vers l'instantané exact de la facture émise.
-- RLS fermée : lecture opérateurs, écritures et lecture publique par jeton uniquement via la fonction Edge (service_role).

alter table public.crm_recouvrement_config
  add column if not exists facture_auto boolean not null default false,
  add column if not exists facture_canal text not null default 'email' check (facture_canal in ('email','whatsapp','email_puis_whatsapp')),
  add column if not exists lien_base text check (lien_base is null or lien_base ~ '^https://[a-z0-9.-]+(:[0-9]+)?$');

create table if not exists public.crm_facture_liens (
  id uuid primary key default gen_random_uuid(),
  facture_id uuid not null references public.crm_recouvrement_factures(id),
  token text not null unique check (token ~ '^[0-9a-f]{48}$'),
  html text not null check (length(html) between 1000 and 800000),
  expire_at timestamptz not null default now() + interval '90 days',
  vues integer not null default 0,
  derniere_vue_at timestamptz,
  cree_par uuid,
  created_at timestamptz not null default now()
);
create index if not exists crm_facture_liens_facture_idx on public.crm_facture_liens(facture_id, created_at desc);

create table if not exists public.crm_facture_envois (
  id uuid primary key default gen_random_uuid(),
  facture_id uuid not null references public.crm_recouvrement_factures(id),
  lien_id uuid references public.crm_facture_liens(id),
  canal text not null check (canal in ('email','whatsapp')),
  mode text not null check (mode in ('manuel','automatique')),
  destinataire text not null,
  statut text not null check (statut in ('envoye','echec')),
  erreur text,
  envoye_par uuid,
  created_at timestamptz not null default now()
);
create index if not exists crm_facture_envois_facture_idx on public.crm_facture_envois(facture_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['crm_facture_liens','crm_facture_envois'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from anon, authenticated',t);
  end loop;
  grant select (id,facture_id,canal,mode,destinataire,statut,erreur,created_at) on public.crm_facture_envois to authenticated;
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='crm_facture_envois' and policyname='crm_facture_envois_lecture') then
    create policy crm_facture_envois_lecture on public.crm_facture_envois for select to authenticated using (public.ai_is_operator());
  end if;
end $$;

-- Lecture publique d'une facture par jeton : réservée au service_role (la page /facture.html passe par la fonction Edge).
create or replace function public.crm_facture_lien_lire(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.crm_facture_liens; f public.crm_recouvrement_factures;
begin
  if auth.role() <> 'service_role' then raise exception 'Réservé au serveur'; end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then return null; end if;
  select * into l from public.crm_facture_liens where token = p_token and expire_at > now();
  if not found then return null; end if;
  select * into f from public.crm_recouvrement_factures where id = l.facture_id;
  if not found or f.statut = 'annulee' then return null; end if;
  update public.crm_facture_liens set vues = vues + 1, derniere_vue_at = now() where id = l.id;
  return jsonb_build_object('html', l.html, 'numero', f.numero);
end $$;
revoke all on function public.crm_facture_lien_lire(text) from public, anon, authenticated;
grant execute on function public.crm_facture_lien_lire(text) to service_role;

-- Factures à envoyer automatiquement : impayées, avec lien valide, jamais envoyées avec succès.
create or replace function public.crm_facture_a_envoyer(p_n integer default 10) returns table(facture_id uuid, lien_id uuid, token text)
language sql security definer set search_path = public as $$
  select f.id, l.id, l.token
  from public.crm_recouvrement_factures f
  join lateral (select * from public.crm_facture_liens x where x.facture_id = f.id and x.expire_at > now() + interval '7 days' order by x.created_at desc limit 1) l on true
  where auth.role() = 'service_role'
    and f.statut in ('impayee','partielle') and f.montant_regle < f.montant_ttc
    and not exists (select 1 from public.crm_facture_envois e where e.facture_id = f.id and e.statut = 'envoye')
  order by f.date_echeance
  limit greatest(1, least(coalesce(p_n,10), 20));
$$;
revoke all on function public.crm_facture_a_envoyer(integer) from public, anon, authenticated;
grant execute on function public.crm_facture_a_envoyer(integer) to service_role;
