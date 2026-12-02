#!/usr/bin/env bash
# Continuité de mémoire de bout en bout : PostgreSQL réel (tests SQL T1-T7) puis rappel réel → buildContext → vérification du contexte transmis au modèle.
# Prérequis : PGHOST / PGPORT / PGUSER / PGPASSWORD, base modèle vc_tpl, node + npx (esbuild).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
P="psql -v ON_ERROR_STOP=1 -q -At -d vc_tpl"
echo "▶ Tests SQL de continuité (T1 à T7)"; $P -f "$HERE/jarvis_continuite_test.sql" >/dev/null
echo "▶ Rappel réel depuis la base"
seed() { cat <<SQL
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000000aa');
insert into ai_operators(user_id, nom, role) values ('00000000-0000-0000-0000-0000000000aa', 'Direction e2e', 'direction');
select set_config('request.jwt.claim.role', 'service_role', true);
select ai_jarvis_fil_ecrire('00000000-0000-0000-0000-0000000000aa', 'user', 'Nous avons décidé de faire évoluer le Skills Engine vers une architecture de sélection intelligente des agents. La priorité est de terminer V4 avant V5.', 'llm', 'message', 's-hier');
select ai_jarvis_fil_ecrire('00000000-0000-0000-0000-0000000000aa', 'assistant', 'Décision notée : V4 avant V5.', 'llm', 'message', 's-hier');
update ai_jarvis_fil set created_at = date_trunc('day', now()) - interval '23 hours';
$1
rollback;
SQL
}
seed "select ai_jarvis_rappel('00000000-0000-0000-0000-0000000000aa', 'Rappelle-moi ce que nous avions décidé hier concernant les compétences des agents', date_trunc('day', now()) - interval '1 day', date_trunc('day', now()), '{}')::text;" | $P 2>/dev/null | grep '^{' > "$TMP/trouve.json"
seed "select ai_jarvis_rappel('00000000-0000-0000-0000-0000000000aa', 'Quel était le budget du voyage à Dakar ?', null, null, '{}')::text;" | $P 2>/dev/null | grep '^{' > "$TMP/vide.json"
echo "▶ Construction du contexte et vérifications"
npx --yes esbuild "$HERE/../_shared/company/jarvis.ts" --bundle --format=cjs --platform=node --outfile="$TMP/jarvis.cjs" --log-level=error
node "$HERE/jarvis_continuite_node_test.cjs" "$TMP/jarvis.cjs" "$TMP/trouve.json" "$TMP/vide.json"
