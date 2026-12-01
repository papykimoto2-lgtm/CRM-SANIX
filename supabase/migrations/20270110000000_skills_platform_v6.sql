-- SANIX Skills Engine V6 — affectation intelligente, lacunes, mesure continue et maîtrise.
-- Additif : aucune table ni règle existante n'est modifiée ; aucune compétence n'est créée ni changée automatiquement.

-- Pertinence 0..1 d'un texte (mission, besoin) pour une compétence : nom (poids A) > description (B) > méthode (C).
create or replace function public.ai_skill_rank(p_text text, p_nom text, p_desc text, p_contenu text) returns real
language sql stable set search_path = public as $$
  select coalesce((select r / (r + 1) from (select ts_rank(
      setweight(to_tsvector('french'::regconfig, coalesce(p_nom, '')), 'A')
        || setweight(to_tsvector('french'::regconfig, coalesce(p_desc, '')), 'B')
        || setweight(to_tsvector('french'::regconfig, left(coalesce(p_contenu, ''), 3000)), 'C'),
      replace(plainto_tsquery('french'::regconfig, left(coalesce(p_text, ''), 500))::text, '&', '|')::tsquery) as r) x), 0)::real
$$;

-- Niveau de maîtrise reproductible (hors évaluations « non_applicable »).
create or replace function public.ai_skill_mastery_level(p_n int, p_mean numeric) returns text
language sql immutable as $$
  select case when coalesce(p_n, 0) = 0 then 'non_evalue'
              when p_n >= 5 and p_mean >= 80 then 'expert'
              when p_n >= 3 and p_mean >= 65 then 'confirme'
              else 'apprentissage' end
$$;

-- Suggestion : compétences validées les plus pertinentes pour un texte, par défaut parmi celles déjà affectées à l'agent.
create or replace function public.ai_skills_suggest(p_text text, p_agent uuid default null, p_n int default 3,
  p_only_assigned boolean default true, p_min real default 0.15)
returns table (skill_code text, nom text, categorie text, score real, assignee boolean)
language sql stable security definer set search_path = public as $$
  select s.code, s.nom, s.categorie, r.score,
         (p_agent is not null and exists (select 1 from public.ai_agent_skills x where x.agent_id = p_agent and x.skill_code = s.code))
    from public.ai_skills s
    cross join lateral (select public.ai_skill_rank(p_text, s.nom, s.description, s.contenu) as score) r
   where s.actif and s.statut_validation = 'validee' and r.score >= greatest(coalesce(p_min, 0.15), 0.01)
     and (not coalesce(p_only_assigned, true) or p_agent is null
          or exists (select 1 from public.ai_agent_skills x where x.agent_id = p_agent and x.skill_code = s.code))
   order by r.score desc, s.code
   limit greatest(1, least(coalesce(p_n, 3), 10))
$$;
revoke all on function public.ai_skills_suggest(text, uuid, int, boolean, real) from public, anon, authenticated;
grant execute on function public.ai_skills_suggest(text, uuid, int, boolean, real) to service_role;

-- Lacunes : (a) compétence pertinente non affectée à l'agent qui a traité ≥ 2 missions de ce type ; (b) missions sans aucune compétence pertinente.
create or replace function public.ai_skill_gaps(p_jours int default 30)
returns table (kind text, skill_code text, agent_id uuid, missions int, exemple text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.ai_is_direction()) then
    raise exception 'Réservé à la direction' using errcode = '42501';
  end if;
  return query
  with t as (
    select k.id, k.agent_id, k.titre, left(coalesce(k.titre, '') || ' ' || coalesce(k.description, ''), 500) as txt
      from public.ai_agent_tasks k
     where k.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_jours, 30), 365)))
       and k.statut in ('terminee', 'echouee', 'bloquee') and k.agent_id is not null
     order by k.created_at desc limit 300),
  m as (
    select t.id, t.agent_id, t.titre, s.code, public.ai_skill_rank(t.txt, s.nom, s.description, s.contenu) as r
      from t cross join public.ai_skills s where s.actif and s.statut_validation = 'validee')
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

-- Mesure continue par agent et compétence : réussite, score, latence, coût, maîtrise.
create or replace function public.ai_skill_stats(p_jours int default 90)
returns table (skill_code text, agent_id uuid, evaluations int, reussites int, taux_reussite numeric, score_moyen numeric,
               latence_moyenne_ms numeric, cout_moyen_usd numeric, niveau text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.ai_is_direction()) then
    raise exception 'Réservé à la direction' using errcode = '42501';
  end if;
  return query
  select e.skill_code, e.agent_id, count(*)::int, (count(*) filter (where e.resultat = 'reussi'))::int,
         round(100.0 * count(*) filter (where e.resultat = 'reussi') / nullif(count(*), 0), 1),
         round(avg(e.score), 1), round(avg(e.latence_ms)), round(avg(e.cout_usd), 6),
         public.ai_skill_mastery_level(count(*)::int, avg(e.score))
    from public.ai_skill_evaluations e
   where e.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_jours, 90), 730))) and e.resultat <> 'non_applicable'
   group by e.skill_code, e.agent_id;
end $$;
revoke all on function public.ai_skill_stats(int) from public, anon;
grant execute on function public.ai_skill_stats(int) to authenticated, service_role;

-- Le DG et le directeur commercial disposent de l'outil de consultation des compétences.
update public.ai_agents set outils = (select array_agg(distinct x order by x) from unnest(outils || array['consulter_competences']) x), updated_at = now()
 where code in ('sanix_ai_general_director', 'sanix_ai_sales_director') and archived_at is null;
