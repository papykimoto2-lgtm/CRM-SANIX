-- SANIX CRM — facturation client et recouvrement préventif.
-- Les relances sont déclenchées à J+15/J+30/J+45/J+60/J+90 après échéance.
-- Les écritures de paiement sont append-only ; aucun changement de restriction n'est appliqué sans décision dédiée.

create table if not exists public.crm_recouvrement_factures (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  client_rid text not null,
  designation text not null default '',
  montant_ttc bigint not null check (montant_ttc > 0),
  montant_regle bigint not null default 0 check (montant_regle >= 0 and montant_regle <= montant_ttc),
  date_emission date not null default current_date,
  date_echeance date not null,
  statut text not null default 'impayee' check (statut in ('impayee','partielle','reglee','annulee','litige')),
  whatsapp_consent boolean not null default false,
  whatsapp_phone text,
  dernier_palier integer not null default 0 check (dernier_palier in (0,15,30,45,60,90)),
  prochaine_relance_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_recouvrement_montant_coherent check (montant_regle <= montant_ttc)
);
create index if not exists crm_recouvrement_factures_client_idx on public.crm_recouvrement_factures(client_rid, date_echeance desc);
create index if not exists crm_recouvrement_factures_due_idx on public.crm_recouvrement_factures(date_echeance) where statut in ('impayee','partielle');

create table if not exists public.crm_recouvrement_paiements (
  id uuid primary key default gen_random_uuid(),
  facture_id uuid not null references public.crm_recouvrement_factures(id),
  montant bigint not null check (montant > 0),
  date_paiement date not null default current_date,
  mode text not null check (mode in ('especes','mobile_money','virement','cheque','autre')),
  reference text,
  note text,
  enregistre_par uuid,
  created_at timestamptz not null default now()
);
create index if not exists crm_recouvrement_paiements_facture_idx on public.crm_recouvrement_paiements(facture_id, date_paiement desc);

create table if not exists public.crm_recouvrement_relances (
  id uuid primary key default gen_random_uuid(),
  facture_id uuid not null references public.crm_recouvrement_factures(id),
  palier integer not null check (palier in (15,30,45,60,90)),
  canal text not null default 'whatsapp' check (canal in ('whatsapp','email','manuel')),
  modele text,
  contenu text not null,
  statut text not null default 'prepare' check (statut in ('prepare','envoye','remis','lu','echec','annule')),
  message_id uuid,
  wa_message_id text,
  erreur text,
  date_prochaine_etape date,
  envoye_par uuid,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique(facture_id,palier)
);
create index if not exists crm_recouvrement_relances_facture_idx on public.crm_recouvrement_relances(facture_id, created_at desc);

create table if not exists public.crm_recouvrement_config (
  id integer primary key default 1 check (id=1),
  actif boolean not null default false,
  jours_paliers integer[] not null default array[15,30,45,60,90],
  heure_envoi integer not null default 9 check (heure_envoi between 8 and 18),
  mode_envoi text not null default 'validation' check (mode_envoi in ('validation','automatique')),
  updated_at timestamptz not null default now()
);
insert into public.crm_recouvrement_config(id) values (1) on conflict do nothing;

do $$
declare t text;
begin
  foreach t in array array['crm_recouvrement_factures','crm_recouvrement_paiements','crm_recouvrement_relances','crm_recouvrement_config'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from anon, authenticated',t);
    execute format('grant select on table public.%I to authenticated',t);
    if not exists(select 1 from pg_policies where schemaname='public' and tablename=t and policyname=t||'_lecture') then
      execute format('create policy %I on public.%I for select to authenticated using (public.ai_is_operator())',t||'_lecture',t);
    end if;
  end loop;
end $$;

comment on table public.crm_recouvrement_factures is 'Factures clients SANIX et soldes suivis pour le recouvrement.';
comment on table public.crm_recouvrement_relances is 'Historique immuable des préavis de recouvrement par palier.';
