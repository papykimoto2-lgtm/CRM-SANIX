-- Journal serveur des actions réellement exécutées par Jarvis depuis la Salle de contrôle (écritures CRM, finance, consignes, missions).
-- Direction uniquement ; payload borné ; aucune donnée sensible (identifiants et noms de champs, jamais les valeurs).
create or replace function public.ai_jarvis_journal(p_action text, p_payload jsonb default '{}'::jsonb, p_ok boolean default true)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  if p_action not in ('jarvis_execution') then raise exception 'Action de journal inconnue'; end if;
  if pg_column_size(coalesce(p_payload, '{}'::jsonb)) > 4000 then raise exception 'Charge du journal trop volumineuse'; end if;
  insert into public.ai_actions(agent, action, payload, ok, cout_usd)
  values ('jarvis', p_action, jsonb_build_object('par', auth.uid()) || coalesce(p_payload, '{}'::jsonb), coalesce(p_ok, true), 0);
end $$;
revoke all on function public.ai_jarvis_journal(text, jsonb, boolean) from public, anon;
grant execute on function public.ai_jarvis_journal(text, jsonb, boolean) to authenticated;
