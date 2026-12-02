-- Détail de la relance automatique pour l'écran : file d'attente (ordre d'envoi) et historique des relances automatiques déjà traitées. Lecture seule, opérateurs.
create or replace function public.crm_relance_auto_detail() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_max int; v_file jsonb; v_hist jsonb;
begin
  if not public.ai_is_operator() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select max_envois into v_max from public.crm_relance_auto_config where id = 1;
  select coalesce(jsonb_agg(to_jsonb(f) order by f.rang), '[]') into v_file from (
    select row_number() over (order by d.sent_at + make_interval(days => d.relance_apres_jours), d.to_email) as rang,
           coalesce(p.entreprise, d.to_email) as nom, d.to_email as email, d.subject as objet, s.nb as envois, d.sent_at as dernier_envoi,
           greatest(0, floor(extract(epoch from (now() - (d.sent_at + make_interval(days => d.relance_apres_jours)))) / 86400))::int as retard_jours
      from (select distinct on (coalesce(x.client_rid, lower(x.to_email))) x.*, coalesce(x.client_rid, lower(x.to_email)) as k from public.crm_mails x order by coalesce(x.client_rid, lower(x.to_email)), x.sent_at desc) d
      join (select coalesce(client_rid, lower(to_email)) as k, count(*) as nb, bool_or(status = 'repondu') as a_repondu from public.crm_mails group by 1) s on s.k = d.k
      left join lateral (select pp.entreprise, pp.opt_out, pp.email_statut, pp.stage from public.ai_prospects pp
                          where (d.client_rid is not null and pp.crm_rid = d.client_rid) or lower(pp.email) = lower(d.to_email) limit 1) p on true
     where d.status = 'envoye' and not s.a_repondu and s.nb < v_max
       and d.sent_at < now() - make_interval(days => d.relance_apres_jours) and d.sent_at > now() - interval '45 days'
       and coalesce(p.opt_out, false) = false and coalesce(p.email_statut, 'inconnu') <> 'invalide' and coalesce(p.stage, '') not in ('perdu', 'en_veille', 'marche_gagne')
     limit 200) f;
  select coalesce(jsonb_agg(to_jsonb(h) order by h.sent_at desc), '[]') into v_hist from (
    select m.to_email as email, coalesce(p.entreprise, m.to_email) as nom, m.subject as objet, m.status, m.error, m.sent_at, m.replied_at
      from public.crm_mails m
      left join lateral (select pp.entreprise from public.ai_prospects pp where (m.client_rid is not null and pp.crm_rid = m.client_rid) or lower(pp.email) = lower(m.to_email) limit 1) p on true
     where m.sent_by = 'Relance auto' order by m.sent_at desc limit 100) h;
  return jsonb_build_object('file', v_file, 'historique', v_hist);
end $$;
revoke all on function public.crm_relance_auto_detail() from public, anon;
grant execute on function public.crm_relance_auto_detail() to authenticated;
