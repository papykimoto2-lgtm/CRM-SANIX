-- Relances de recouvrement par e-mail ou WhatsApp : la file de validation et le journal portent le type de message et le palier.
alter table public.crm_facture_file
  add column if not exists type_message text not null default 'facture' check (type_message in ('facture','relance')),
  add column if not exists palier integer check (palier in (15,30,45,60,90)),
  add column if not exists modele text;
alter table public.crm_facture_envois add column if not exists palier integer check (palier in (15,30,45,60,90));
grant select (palier) on public.crm_facture_envois to authenticated;
-- Une relance (même palier) rejetée, en attente ou envoyée ne se re-prépare pas automatiquement.
create index if not exists crm_facture_file_palier_idx on public.crm_facture_file(facture_id, palier) where palier is not null;
