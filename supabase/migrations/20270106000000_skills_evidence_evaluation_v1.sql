-- SANIX Skills Engine V4 — évaluation des compétences à partir d'une revue humaine documentée.
-- Aucun score automatique, aucune inférence de compétence : seules les compétences explicitement liées
-- à une mission V3 sont évaluées, après revue explicite par un responsable autorisé dans le moteur.

-- Déduplication préalable : conserve la ligne la plus récente par (mission, compétence).
delete from public.ai_skill_evaluations e
using public.ai_skill_evaluations n
where e.task_id is not null
  and e.task_id = n.task_id
  and e.skill_code = n.skill_code
  and (e.created_at, e.id) < (n.created_at, n.id);

create unique index if not exists ai_skill_evaluations_task_skill_uidx
  on public.ai_skill_evaluations(task_id, skill_code)
  where task_id is not null;

create or replace function public.ai_skill_record_task_evaluation(
  p_task_id uuid,
  p_score smallint,
  p_commentaire text,
  p_evaluator_agent_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_task public.ai_agent_tasks%rowtype;
  v_link record;
  v_resultat text;
  v_latence integer;
  v_count integer := 0;
  v_codes jsonb := '[]'::jsonb;
  v_commentaire text;
begin
  if p_task_id is null then raise exception 'Mission obligatoire'; end if;
  if p_score is null or p_score < 0 or p_score > 100 then
    raise exception 'La note doit être comprise entre 0 et 100';
  end if;
  v_commentaire := left(btrim(coalesce(p_commentaire, '')), 2000);
  if length(v_commentaire) < 3 then raise exception 'Un commentaire de revue est obligatoire'; end if;
  if p_evaluator_agent_id is null or not exists (
    select 1 from public.ai_agents where id = p_evaluator_agent_id and archived_at is null
  ) then raise exception 'Évaluateur introuvable ou archivé'; end if;

  select * into v_task
  from public.ai_agent_tasks
  where id = p_task_id
  for update;
  if not found then raise exception 'Mission introuvable'; end if;
  if v_task.statut not in ('terminee', 'echouee', 'bloquee') then
    raise exception 'Seule une mission clôturée peut être évaluée';
  end if;

  update public.ai_agent_tasks
  set evaluation = p_score,
      evaluation_commentaire = v_commentaire
  where id = v_task.id;

  if v_task.started_at is not null and v_task.finished_at is not null then
    v_latence := least(2147483647::bigint,
      greatest(0::bigint, round(extract(epoch from (v_task.finished_at - v_task.started_at)) * 1000)::bigint)
    )::integer;
  end if;

  for v_link in
    select l.skill_code, l.skill_version
    from public.ai_task_skill_links l
    where l.task_id = v_task.id
      and l.agent_id = v_task.agent_id
    order by l.skill_code
  loop
    v_resultat := case
      when v_task.statut = 'bloquee' then 'non_applicable'
      when v_task.statut <> 'terminee' then 'echec'
      when p_score >= 80 then 'reussi'
      when p_score >= 50 then 'partiel'
      else 'echec'
    end;

    insert into public.ai_skill_evaluations(
      skill_code, skill_version, agent_id, task_id, resultat, score,
      latence_ms, cout_usd, observations, preuves
    ) values (
      v_link.skill_code, v_link.skill_version, v_task.agent_id, v_task.id, v_resultat, p_score,
      v_latence, v_task.cout_usd, v_commentaire,
      jsonb_build_array(jsonb_build_object(
        'source', 'revue_humaine',
        'task_id', v_task.id,
        'task_status', v_task.statut,
        'task_title', left(v_task.titre, 200),
        'rapport', left(coalesce(v_task.rapport, ''), 4000),
        'resultats', coalesce(v_task.resultats, '[]'::jsonb),
        'score_humain', p_score,
        'commentaire_relecteur', v_commentaire,
        'evaluator_agent_id', p_evaluator_agent_id
      ))
    )
    on conflict (task_id, skill_code) where task_id is not null
    do update set
      skill_version = excluded.skill_version,
      agent_id = excluded.agent_id,
      resultat = excluded.resultat,
      score = excluded.score,
      latence_ms = excluded.latence_ms,
      cout_usd = excluded.cout_usd,
      observations = excluded.observations,
      preuves = excluded.preuves;

    v_count := v_count + 1;
    v_codes := v_codes || jsonb_build_array(v_link.skill_code);
  end loop;

  return jsonb_build_object(
    'ok', true,
    'task_id', v_task.id,
    'evaluations_creees', v_count,
    'competences', v_codes,
    'source', 'revue_humaine'
  );
end
$fn$;

revoke all on function public.ai_skill_record_task_evaluation(uuid, smallint, text, uuid) from public, anon, authenticated;
grant execute on function public.ai_skill_record_task_evaluation(uuid, smallint, text, uuid) to service_role;

comment on function public.ai_skill_record_task_evaluation(uuid, smallint, text, uuid) is
  'Enregistre une revue humaine sur les compétences explicitement liées à une mission clôturée. Idempotent par mission/compétence ; aucune note IA automatique.';
