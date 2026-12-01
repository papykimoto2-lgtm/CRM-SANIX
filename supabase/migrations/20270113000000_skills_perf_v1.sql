-- Correctif de performance Skills Engine V6 : ai_skill_gaps recalculait un vecteur de recherche par couple (mission, compétence) → ~5 s par appel.
-- Désormais : un vecteur par compétence et une requête par mission (calculés une fois), puis un simple ts_rank par couple. Même formule, mêmes résultats.
create or replace function public.ai_skill_gaps(p_jours int default 30)
returns table (kind text, skill_code text, agent_id uuid, missions int, exemple text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.ai_is_direction()) then
    raise exception 'Réservé à la direction' using errcode = '42501';
  end if;
  return query
  with sk as (
    select s.code, s.nom,
           setweight(to_tsvector('french'::regconfig, coalesce(s.nom, '')), 'A')
             || setweight(to_tsvector('french'::regconfig, coalesce(s.description, '')), 'B')
             || setweight(to_tsvector('french'::regconfig, left(coalesce(s.contenu, ''), 3000)), 'C') as tsv
      from public.ai_skills s where s.actif and s.statut_validation = 'validee'),
  t as (
    select k.id, k.agent_id, k.titre,
           replace(plainto_tsquery('french'::regconfig, left(coalesce(k.titre, '') || ' ' || coalesce(k.description, ''), 500))::text, '&', '|')::tsquery as q
      from public.ai_agent_tasks k
     where k.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_jours, 30), 365)))
       and k.statut in ('terminee', 'echouee', 'bloquee') and k.agent_id is not null
     order by k.created_at desc limit 300),
  m as (
    select t.id, t.agent_id, t.titre, sk.code, (v.x / (v.x + 1))::real as r
      from t cross join sk cross join lateral (select ts_rank(sk.tsv, t.q) as x) v)
  select 'non_affectee'::text, m.code, m.agent_id, count(*)::int, min(m.titre)
    from m
   where m.r >= 0.25 and not exists (select 1 from public.ai_agent_skills x where x.agent_id = m.agent_id and x.skill_code = m.code)
   group by m.code, m.agent_id having count(*) >= 2
  union all
  (select 'manquante'::text, null::text, t.agent_id, 1, t.titre
     from t where not exists (select 1 from m where m.id = t.id and m.r >= 0.15) limit 20);
end $$;
revoke all on function public.ai_skill_gaps(int) from public, anon;
grant execute on function public.ai_skill_gaps(int) to authenticated, service_role;

-- La salle de contrôle lisait ai_skill_evaluations directement : « permission denied » (table fermée à authenticated), donc aucune mesure affichée.
-- Lecture ouverte à la direction uniquement, par politique RLS.
grant select on public.ai_skill_evaluations to authenticated;
drop policy if exists dir_read on public.ai_skill_evaluations;
create policy dir_read on public.ai_skill_evaluations for select to authenticated using (public.ai_is_direction());
