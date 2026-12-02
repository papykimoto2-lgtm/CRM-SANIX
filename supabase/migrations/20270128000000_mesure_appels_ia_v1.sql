-- Mesure des appels IA : taille réelle de l'entrée et poids de chaque section (système, outils, contexte de mission, suite de la conversation).
-- Les appels enregistrent désormais payload.entree_total et payload.octets (voir llm_mesure.ts) ; cette fonction les agrège par agent et par modèle. Lecture seule.
create or replace function public.ai_llm_mesure(p_jours int default 7)
returns table (agent text, modele text, tours bigint, entree_moy int, entree_max int, systeme_car int, outils_car int, premier_car int, suite_car int, cout_usd numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' and not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  return query
  select a.agent::text, coalesce(a.payload ->> 'model', '?'), count(*),
         round(avg((a.payload ->> 'entree_total')::numeric))::int, max((a.payload ->> 'entree_total')::int),
         round(avg((a.payload -> 'octets' ->> 'systeme')::numeric))::int, round(avg((a.payload -> 'octets' ->> 'outils')::numeric))::int,
         round(avg((a.payload -> 'octets' ->> 'premier')::numeric))::int, round(avg((a.payload -> 'octets' ->> 'suite')::numeric))::int,
         round(sum(coalesce(a.cout_usd, 0))::numeric, 2)
    from public.ai_actions a
   where a.action = 'llm_turn' and a.payload ? 'entree_total' and a.at > now() - make_interval(days => least(greatest(coalesce(p_jours, 7), 1), 90))
   group by a.agent, a.payload ->> 'model'
   order by sum(coalesce(a.cout_usd, 0)) desc;
end $$;
revoke all on function public.ai_llm_mesure(int) from public, anon;
grant execute on function public.ai_llm_mesure(int) to authenticated, service_role;
