-- Données sensibles : un numéro de carte bancaire, un IBAN ou une clé / un jeton ne doit JAMAIS être stocké dans la mémoire (Jarvis, agents) ni dans le fil des conversations.
-- Détection avec validation (somme de contrôle de Luhn pour les cartes, modulo 97 pour les IBAN : pas de faux positif sur un numéro de commande ou de téléphone).
-- Le masquage se fait par déclencheur : il couvre tous les chemins d'écriture (écran, fonctions Edge, agents), sans toucher aux fonctions existantes.
create or replace function public.ai_luhn_ok(p text) returns boolean language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'); i int; n int; s int := 0; alt boolean := false;
begin
  if length(d) < 12 then return false; end if;
  for i in reverse length(d)..1 loop
    n := substr(d, i, 1)::int;
    if alt then n := n * 2; if n > 9 then n := n - 9; end if; end if;
    s := s + n; alt := not alt;
  end loop;
  return s % 10 = 0;
end $$;

create or replace function public.ai_iban_ok(p text) returns boolean language plpgsql immutable as $$
declare v text := upper(regexp_replace(coalesce(p, ''), '\s', '', 'g')); r text; rem bigint := 0; ch text; i int;
begin
  if v !~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$' then return false; end if;
  r := substr(v, 5) || substr(v, 1, 4);
  for i in 1..length(r) loop
    ch := substr(r, i, 1);
    if ch ~ '[0-9]' then rem := (rem * 10 + ch::int) % 97;
    else rem := (rem * 100 + (ascii(ch) - 55)) % 97; end if;
  end loop;
  return rem = 1;
end $$;

create or replace function public.ai_masquer_sensible(p text) returns text language plpgsql immutable as $$
declare v text := p; m text[]; d text;
begin
  if v is null or v = '' then return v; end if;
  v := regexp_replace(v, '-----BEGIN [A-Z ]*PRIVATE KEY-----.*', '[clé masquée]', 'gs');
  v := regexp_replace(v, '\m(?:sk|pk|rk)-[A-Za-z0-9_-]{20,}', '[clé masquée]', 'g');
  v := regexp_replace(v, '\mAKIA[0-9A-Z]{16}\M', '[clé masquée]', 'g');
  v := regexp_replace(v, '\mgh[pousr]_[A-Za-z0-9]{30,}', '[clé masquée]', 'g');
  v := regexp_replace(v, '\mxox[baprs]-[A-Za-z0-9-]{10,}', '[clé masquée]', 'g');
  v := regexp_replace(v, '\meyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}', '[jeton masqué]', 'g');
  for m in select regexp_matches(v, '(?<![0-9])([2-6](?:[ -]?[0-9]){14,18})(?![0-9])', 'g') loop
    d := regexp_replace(m[1], '[ -]', '', 'g');
    if length(d) between 15 and 19 and public.ai_luhn_ok(d) then v := replace(v, m[1], '[carte masquée]'); end if;
  end loop;
  for m in select regexp_matches(v, '\m([A-Za-z]{2}[0-9]{2}(?: ?[A-Za-z0-9]{4}){2,7}(?: ?[A-Za-z0-9]{1,4})?)\M', 'g') loop
    if public.ai_iban_ok(m[1]) then v := replace(v, m[1], '[IBAN masqué]'); end if;
  end loop;
  return v;
end $$;

create or replace function public.ai_masquer_contenu_trg() returns trigger language plpgsql as $$
begin
  new.contenu := public.ai_masquer_sensible(new.contenu);
  return new;
end $$;

drop trigger if exists ai_masquer_sensible_trg on public.ai_jarvis_memory;
create trigger ai_masquer_sensible_trg before insert or update of contenu on public.ai_jarvis_memory for each row execute function public.ai_masquer_contenu_trg();
drop trigger if exists ai_masquer_sensible_trg on public.ai_jarvis_fil;
create trigger ai_masquer_sensible_trg before insert or update of contenu on public.ai_jarvis_fil for each row execute function public.ai_masquer_contenu_trg();
drop trigger if exists ai_masquer_sensible_trg on public.ai_agent_memory;
create trigger ai_masquer_sensible_trg before insert or update of contenu on public.ai_agent_memory for each row execute function public.ai_masquer_contenu_trg();
