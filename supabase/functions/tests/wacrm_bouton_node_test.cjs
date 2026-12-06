// WhatsApp : modèle d'authentification (corps + bouton « Copier le code »). Construit wacrm.ts avec esbuild puis vérifie la charge envoyée à Meta. node wacrm_bouton_node_test.cjs
const { execFileSync } = require("child_process"), path = require("path"), os = require("os"), fs = require("fs");
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wa-")), "w.cjs");
execFileSync("npx", ["--yes", "esbuild@0.24.0", path.join(__dirname, "../_shared/wacrm.ts"), "--bundle", "--format=cjs", "--platform=node", "--external:npm:*", "--log-level=error", "--outfile=" + out], { stdio: "inherit" });
const { sendTemplate } = require(out); const assert = require("assert"); let sent;
