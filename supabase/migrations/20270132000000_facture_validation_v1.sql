-- Validation avant envoi : l'envoi automatique PRÉPARE le message exact (objet + texte) et attend l'accord de la Direction.
alter table public.crm_recouvrement_config add column if not exists facture_validation boolean not null default true;

create table if not exists public.crm_facture_file (
  id uuid primary key default gen_random_uuid(),
  facture_id uuid not null references public.crm_recouvrement_factures(id),
  lien_id uuid references public.crm_facture_liens(id),
  canal text not null check (canal in ('email','whatsapp')),
  destinataire text not null,
  objet text,
  corps text not null check (length(corps) between 1 and 20000),
  params jsonb,
  reste bigint not null,
  statut text not null default 'a_valider' check (statut in ('a_valider','envoye','rejete','periime','echec')),
  erreur text,
  decide_par uuid,
  decide_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists crm_facture_file_une_en_attente on public.crm_facture_file(facture_id) where statut = 'a_valider';
create index if not exists crm_facture_file_statut_idx on public.crm_facture_file(statut, created_at desc);
alter table public.crm_facture_file enable row level security;
revoke all on table public.crm_facture_file from anon, authenticated;
grant select on table public.crm_facture_file to authenticated;
do $$ begin
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='crm_facture_file' and policyname='crm_facture_file_lecture') then
    create policy crm_facture_file_lecture on public.crm_facture_file for select to authenticated using (public.ai_is_operator());
  end if;
end $$;

-- Sélection automatique : ni déjà envoyée, ni en attente de validation, ni rejetée par la Direction.
create or replace function public.crm_facture_a_envoyer(p_n integer default 10) returns table(facture_id uuid, lien_id uuid, token text)
language sql security definer set search_path = public as $$
  select f.id, l.id, l.token
  from public.crm_recouvrement_factures f
  join lateral (select * from public.crm_facture_liens x where x.facture_id = f.id and x.expire_at > now() + interval '7 days' order by x.created_at desc limit 1) l on true
  where auth.role() = 'service_role'
    and f.statut in ('impayee','partielle') and f.montant_regle < f.montant_ttc
    and not exists (select 1 from public.crm_facture_envois e where e.facture_id = f.id and e.statut = 'envoye')
    and not exists (select 1 from public.crm_facture_file q where q.facture_id = f.id and q.statut in ('a_valider','rejete','envoye'))
  order by f.date_echeance
  limit greatest(1, least(coalesce(p_n,10), 20));
$$;
revoke all on function public.crm_facture_a_envoyer(integer) from public, anon, authenticated;
grant execute on function public.crm_facture_a_envoyer(integer) to service_role;
