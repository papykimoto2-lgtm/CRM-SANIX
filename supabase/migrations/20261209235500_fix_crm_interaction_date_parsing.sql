-- Corriger le parsing ISO 8601 des dates d'interactions CRM.
-- Les dates non reconnues ne doivent pas être utilisées comme date de contact.
create or replace function public.ai_crm_historique_contact(p_rid text)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_env int; v_nd int; v_autres int; v_d_autres timestamptz; v_d_env timestamptz; v_repondu boolean;
begin
  select
    count(*) filter (where x.t = 'E-mail envoyé'),
    count(*) filter (where x.t = 'E-mail non distribué'),
    count(*) filter (where x.t in ('Message WhatsApp', 'Relance WhatsApp', 'Relance Email', 'Premier contact IA') and not x.echec),
    max(x.d) filter (where x.t in ('Message WhatsApp', 'Relance WhatsApp', 'Relance Email', 'Premier contact IA') and not x.echec),
    max(x.d) filter (where x.t = 'E-mail envoyé'),
    coalesce(bool_or(x.t in ('Contact établi', 'Réponse reçue par e-mail', 'Conversation en cours', 'Mis en veille', 'Devis généré', 'Contrat généré')), false)
  into v_env, v_nd, v_autres, v_d_autres, v_d_env, v_repondu
  from (
    select
      i ->> 'type' as t,
      case when left(coalesce(i ->> 'date',''),10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then (i ->> 'date')::timestamptz end as d,
      (
        lower(coalesce(i ->> 'statut', i ->> 'status', i ->> 'etat', ''))
          in ('echec', 'échec', 'failed', 'undelivered', 'non_distribue', 'non distribué', 'annule', 'annulée')
        or lower(coalesce(i ->> 'note', '')) ~ '(échec|echec|non distribué|non delivre|failed|undelivered)'
      ) as echec
    from public.crm_records c
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(c.data -> 'interactions') = 'array' then c.data -> 'interactions' else '[]'::jsonb end
    ) i
    where c.entity = 'clients' and c.rid = p_rid and c.deleted_at is null
  ) x;
  return jsonb_build_object(
    'dernier', greatest(v_d_autres, case when v_env > v_nd then v_d_env end),
    'nb', coalesce(v_autres, 0) + greatest(coalesce(v_env, 0) - coalesce(v_nd, 0), 0),
    'repondu', coalesce(v_repondu, false)
  );
exception when others then
  return jsonb_build_object('dernier', null, 'nb', 0, 'repondu', false);
end
$function$;
