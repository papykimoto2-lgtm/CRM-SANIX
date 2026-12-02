-- Jarvis apprend seul (sans accord préalable du président) : souvenirs « appris automatiquement », bornés, filtrés, visibles et réversibles.
alter table public.ai_jarvis_memory add column if not exists source text not null default 'president' check (source in ('president', 'auto'));

drop function if exists public.ai_jarvis_memoriser(text, text);
create or replace function public.ai_jarvis_memoriser(p_contenu text, p_categorie text default 'fait', p_source text default 'president') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v text; r public.ai_jarvis_memory; v_ev int := 0; v_actifs int; v_src text := coalesce(p_source, 'president');
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  if v_src not in ('president', 'auto') then raise exception 'Source invalide'; end if;
  v := public.ai_memoire_nettoyer(p_contenu);
  if coalesce(p_categorie, 'fait') not in ('preference', 'decision', 'consigne', 'fait') then raise exception 'Catégorie invalide'; end if;
  if v_src = 'auto' then
    -- Apprentissage autonome : jamais de consigne durable, 20 souvenirs par jour au plus.
    if p_categorie = 'consigne' then raise exception 'Une consigne durable exige l''accord du président'; end if;
    if (select count(*) from public.ai_jarvis_memory where source = 'auto' and created_at >= date_trunc('day', now() at time zone 'Africa/Abidjan') at time zone 'Africa/Abidjan') >= 20 then
      return jsonb_build_object('ok', false, 'plafond_jour', true);
    end if;
  end if;
  select * into r from public.ai_jarvis_memory where lower(contenu) = lower(v) and archived_at is null;
  if r.id is not null then
    if v_src = 'president' then update public.ai_jarvis_memory set revalide_at = now(), source = 'president', updated_by = auth.uid() where id = r.id;
    else update public.ai_jarvis_memory set revalide_at = now(), updated_by = auth.uid() where id = r.id; end if;
    return jsonb_build_object('ok', true, 'doublon', true, 'id', r.id);
  end if;
  insert into public.ai_jarvis_memory(contenu, categorie, source) values (v, coalesce(p_categorie, 'fait'), v_src) returning * into r;
  with ev as (select id from public.ai_jarvis_memory where archived_at is null and not epingle order by created_at desc, id desc offset 100),
       u as (update public.ai_jarvis_memory m set archived_at = now(), archive_motif = 'Plafond de 100 souvenirs atteint', updated_by = auth.uid()
              from ev where m.id = ev.id returning m.id)
  select count(*) into v_ev from u;
  select count(*) into v_actifs from public.ai_jarvis_memory where archived_at is null;
  insert into public.ai_actions(agent, action, payload, ok, cout_usd)
  values ('memoire', case when v_src = 'auto' then 'jarvis_apprend' else 'jarvis_memorise' end,
          jsonb_build_object('id', r.id, 'categorie', r.categorie, 'par', auth.uid(), 'archives', v_ev, 'source', v_src), true, 0);
  return jsonb_build_object('ok', true, 'id', r.id, 'archives', v_ev, 'actifs', v_actifs, 'plafond', 100, 'alerte', v_actifs >= 90);
end $$;
revoke all on function public.ai_jarvis_memoriser(text, text, text) from public, anon;
grant execute on function public.ai_jarvis_memoriser(text, text, text) to authenticated;

-- Confirmer = revalider : un souvenir appris seul devient un souvenir du président.
create or replace function public.ai_jarvis_revalider(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  update public.ai_jarvis_memory set revalide_at = now(), source = 'president', updated_by = auth.uid() where id = p_id and archived_at is null;
  if not found then raise exception 'Souvenir introuvable'; end if;
  insert into public.ai_actions(agent, action, payload, ok, cout_usd) values ('memoire', 'jarvis_revalide', jsonb_build_object('id', p_id, 'par', auth.uid()), true, 0);
end $$;

create or replace function public.ai_jarvis_contexte() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'souvenirs', coalesce((select jsonb_agg(jsonb_build_object('categorie', x.categorie, 'contenu', x.contenu, 'epingle', x.epingle, 'source', x.source,
                  'a_revalider', x.revalide_at < now() - interval '90 days') order by x.epingle desc, x.created_at desc)
                  from (select * from public.ai_jarvis_memory where archived_at is null order by epingle desc, created_at desc limit 40) x), '[]'::jsonb),
    'total_actifs', (select count(*) from public.ai_jarvis_memory where archived_at is null),
    'constitution', (select jsonb_build_object('version', c.version, 'contenu', left(c.contenu, 6000), 'tronquee', length(c.contenu) > 6000)
                       from public.ai_constitution c order by c.version desc limit 1))
$$;
revoke all on function public.ai_jarvis_contexte() from public, anon, authenticated;
grant execute on function public.ai_jarvis_contexte() to service_role;
