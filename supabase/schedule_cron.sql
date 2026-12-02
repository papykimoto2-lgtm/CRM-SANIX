-- SANIX AI VIRTUAL COMPANY — planificateur (pg_cron + pg_net) : appelle les fonctions Edge à intervalle régulier.
-- À exécuter dans Supabase → SQL Editor. Relançable sans effet de bord.
-- Le secret du planificateur est généré ici (64 caractères aléatoires) et gardé dans le Vault Supabase. Il n'apparaît dans aucune requête
-- planifiée ni dans le dépôt, et RIEN n'est à recopier dans les secrets Edge : les tâches le lisent dans le Vault à chaque appel, et les
-- fonctions Edge le lisent par ai_cron_secret() (fonction SQL réservée au service). Le secret Edge CRON_SECRET n'est qu'un repli facultatif.
-- Arrêter : select cron.unschedule('ai-company-tick'); (idem 'ai-company-reports', 'ai-sales-followups', 'crm-gmail-sync').
-- Changer le secret : delete from vault.secrets where name = 'ai_cron_secret'; puis relancer ce script (les fonctions s'alignent en 30 s).

create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault cascade;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'ai_cron_secret', 'Secret du planificateur SANIX AI (en-tête x-cron-secret)')
 where not exists (select 1 from vault.secrets where name = 'ai_cron_secret');

create or replace function public.ai_cron_secret() returns text
  language sql stable security definer set search_path = ''
  as $$ select decrypted_secret from vault.decrypted_secrets where name = 'ai_cron_secret' $$;
revoke all on function public.ai_cron_secret() from public, anon, authenticated;
grant execute on function public.ai_cron_secret() to service_role;

select cron.schedule('ai-company-tick', '* * * * *', $$
  select net.http_post(
    url := 'https://izgpvhwhbrgeagjfhfli.supabase.co/functions/v1/ai-company',
    body := '{"action":"tick"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ai_cron_secret')),
    timeout_milliseconds := 30000)
$$);

select cron.schedule('ai-company-reports', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://izgpvhwhbrgeagjfhfli.supabase.co/functions/v1/ai-company',
    body := '{"action":"report_tick"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ai_cron_secret')),
    timeout_milliseconds := 30000)
$$);

select cron.schedule('ai-sales-followups', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://izgpvhwhbrgeagjfhfli.supabase.co/functions/v1/ai-sales-director',
    body := '{"action":"tick"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ai_cron_secret')),
    timeout_milliseconds := 30000)
$$);

-- Suivi des réponses aux e-mails envoyés par le CRM (Gmail) : toutes les 15 minutes. Sans compte Gmail connecté, l'appel ne fait rien.
select cron.schedule('crm-gmail-sync', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://izgpvhwhbrgeagjfhfli.supabase.co/functions/v1/crm-gmail',
    body := '{"action":"sync"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ai_cron_secret')),
    timeout_milliseconds := 30000)
$$);

-- Alertes de la direction (Telegram, Slack) : envoi des alertes en file, chaque minute (ne fait rien tant qu'aucun canal n'est actif).
select cron.schedule('ai-alertes-flush', '* * * * *', $$
  select net.http_post(
    url := 'https://izgpvhwhbrgeagjfhfli.supabase.co/functions/v1/ai-connectors',
    body := '{"action":"flush_alertes"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ai_cron_secret')),
    timeout_milliseconds := 30000)
$$);

-- Autopilote mémoire : validation, revalidation et archivage automatiques des souvenirs (chaque nuit, 02 h 30 UTC = heure d'Abidjan).
select cron.schedule('ai-memoire-autopilote', '30 2 * * *', 'select public.ai_memoire_autopilote()');

select jobname as "tâche planifiée", schedule as "cadence", active as "active"
  from cron.job where jobname like 'ai-%' or jobname like 'crm-%' order by jobname;
select cron.schedule('ai-missions-gardien', '*/10 * * * *', 'select public.ai_missions_gardien()');

-- Relance automatique des e-mails sans réponse : toutes les 30 minutes (la fonction applique elle-même la fenêtre 9 h–17 h jours ouvrés, le plafond et l'interrupteur).
-- Arrêter : select cron.unschedule('crm-relance-auto');  ou bouton « Mettre en pause » (Commercial → Relances).
select cron.schedule('crm-relance-auto', '*/30 * * * *', $$
  select net.http_post(
    url := 'https://izgpvhwhbrgeagjfhfli.supabase.co/functions/v1/crm-gmail',
    body := '{"action":"relance_auto"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ai_cron_secret')),
    timeout_milliseconds := 55000)
$$);


-- Recouvrement SANIX : contrôle des factures en retard toutes les 30 minutes.
-- L'envoi reste inactif tant que crm_recouvrement_config.actif=false.
select cron.schedule('crm-recouvrement', '*/30 * * * *', $$
  select net.http_post(
    url := 'https://izgpvhwhbrgeagjfhfli.supabase.co/functions/v1/crm-recouvrement',
    body := '{"action":"run_due"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ai_cron_secret')),
    timeout_milliseconds := 55000)
$$);
