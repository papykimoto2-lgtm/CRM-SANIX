-- Gardien des missions : plus aucune mission ne reste figée, orpheline ou en boucle de reprises.
-- 1. Orpheline  : mission d'un agent suspendu ou archivé, sans activité depuis 2 h -> annulée (la suspension ne ferme pas les missions).
-- 2. Figée      : mission « en cours » sans activité depuis 2 h -> « bloquée » (reprise par ai_traiter_missions_bloquees) ; après 3 figements (compte tenu du JOURNAL, pas du texte) -> « échouée » + décision du président.
-- 3. Non réclamée : mission « à faire » dont l'échéance a plus de 24 h et sans activité depuis 48 h -> UN incident « mission_non_reclamee » (jamais annulée : le président décide).
-- Chaque décision est tracée dans ai_missions_bloquees_journal.
create or replace function public.ai_missions_gardien() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare t record; v_n int; r_orph int := 0; r_fig int := 0; r_ech int := 0; r_nrec int := 0;
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  -- 1. orphelines
  for t in select k.id, a.code from public.ai_agent_tasks k join public.ai_agents a on a.id = k.agent_id
            where k.statut in ('a_faire', 'en_cours', 'bloquee') and k.updated_at < now() - interval '2 hours' and (a.etat in ('suspendu', 'archive') or a.archived_at is not null)
  loop
    update public.ai_agent_tasks set statut = 'annulee', finished_at = coalesce(finished_at, now()),
           progression = left(coalesce(progression, '') || E'\n[Système] Annulée : l''agent est suspendu ou archivé.', 8000) where id = t.id;
    insert into public.ai_missions_bloquees_journal(task_id, agent_code, regle, detail) values (t.id, t.code, 'orpheline', 'Agent suspendu ou archivé');
    r_orph := r_orph + 1;
  end loop;
  -- 2. figées
  for t in select k.id, k.titre, k.agent_id, a.code from public.ai_agent_tasks k join public.ai_agents a on a.id = k.agent_id
            where k.statut = 'en_cours' and k.updated_at < now() - interval '2 hours' and a.etat = 'actif' and a.archived_at is null
  loop
    select count(*) into v_n from public.ai_missions_bloquees_journal where task_id = t.id and regle = 'figee';
    if v_n < 3 then
      update public.ai_agent_tasks set statut = 'bloquee',
             progression = left(coalesce(progression, '') || E'\n[Système] Figée depuis plus de 2 h (' || (v_n + 1) || '/3) : remise au traitement des blocages.', 8000) where id = t.id;
      insert into public.ai_missions_bloquees_journal(task_id, agent_code, regle, detail) values (t.id, t.code, 'figee', 'Figement ' || (v_n + 1) || '/3');
      r_fig := r_fig + 1;
    else
      update public.ai_agent_tasks set statut = 'echouee', finished_at = coalesce(finished_at, now()),
             progression = left(coalesce(progression, '') || E'\n[Système] Clôturée « échouée » : figée 3 fois. Décision du président demandée.', 8000) where id = t.id;
      insert into public.ai_incidents(gravite, type, agent_id, task_id, message)
      values ('attention', 'decision_requise', t.agent_id, t.id, left('Mission « ' || t.titre || ' » : figée 3 fois, clôturée. À reprendre, reformuler ou abandonner.', 4000));
      insert into public.ai_missions_bloquees_journal(task_id, agent_code, regle, detail) values (t.id, t.code, 'echouee', 'Figée 3 fois : décision du président demandée');
      r_ech := r_ech + 1;
    end if;
  end loop;
  -- 3. non réclamées (un seul incident par mission)
  for t in select k.id, k.titre, k.agent_id, a.code from public.ai_agent_tasks k join public.ai_agents a on a.id = k.agent_id
            where k.statut = 'a_faire' and k.echeance is not null and k.echeance < now() - interval '24 hours' and k.updated_at < now() - interval '48 hours'
              and a.etat = 'actif' and a.archived_at is null
              and not exists (select 1 from public.ai_incidents i where i.task_id = k.id and i.type = 'mission_non_reclamee')
  loop
    insert into public.ai_incidents(gravite, type, agent_id, task_id, message)
    values ('attention', 'mission_non_reclamee', t.agent_id, t.id, left('Mission « ' || t.titre || ' » : échéance dépassée depuis plus de 24 h et jamais réclamée par l''exécuteur. Vérifier la routine d''exécution ou annuler la mission.', 4000));
    insert into public.ai_missions_bloquees_journal(task_id, agent_code, regle, detail) values (t.id, t.code, 'non_reclamee', 'Incident ouvert');
    r_nrec := r_nrec + 1;
  end loop;
  return jsonb_build_object('orphelines_annulees', r_orph, 'figees_remises', r_fig, 'figees_echouees', r_ech, 'non_reclamees_signalees', r_nrec);
end $$;
revoke all on function public.ai_missions_gardien() from public, anon, authenticated;
grant execute on function public.ai_missions_gardien() to service_role;

-- Annulation d'une mission par la direction (outil « annuler_mission » du DG et bouton d'interface).
create or replace function public.ai_mission_annuler(p_id uuid, p_motif text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare t record;
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' and not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  select k.id, k.statut, a.code into t from public.ai_agent_tasks k join public.ai_agents a on a.id = k.agent_id where k.id = p_id for update of k;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'Mission introuvable'); end if;
  if t.statut in ('terminee', 'echouee', 'annulee') then return jsonb_build_object('ok', false, 'erreur', 'Mission déjà clôturée (' || t.statut || ')'); end if;
  update public.ai_agent_tasks set statut = 'annulee', finished_at = coalesce(finished_at, now()),
         progression = left(coalesce(progression, '') || E'\n[Direction] Annulée' || coalesce(' : ' || left(btrim(p_motif), 300), '.'), 8000) where id = p_id;
  insert into public.ai_missions_bloquees_journal(task_id, agent_code, regle, detail) values (p_id, t.code, 'annulee_direction', left(coalesce(p_motif, 'sans motif'), 300));
  return jsonb_build_object('ok', true, 'id', p_id);
end $$;
revoke all on function public.ai_mission_annuler(uuid, text) from public, anon;
grant execute on function public.ai_mission_annuler(uuid, text) to authenticated, service_role;
