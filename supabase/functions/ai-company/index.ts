// SANIX AI VIRTUAL COMPANY — point d'entrée unique.
//  Président (JWT opérateur « direction ») : instruction · assign_mission · request_report · report_now · report_resend
//  Planificateur (x-cron-secret)           : tick (chaque minute) · report_tick (toutes les 5 minutes)
import { audit, clip, cors, cronSecret, db, env, errMsg, HttpError, json, requireOperator, safeEqual } from "../_shared/core.ts";
import { BudgetError, LlmKeyMissingError, ProviderQuotaError, TransientLlmError } from "../_shared/llm.ts";
import { createInstructionTask, runTask } from "../_shared/company/engine.ts";
import { assignMission, requestReport } from "../_shared/company/president.ts";
import { runBudgetMs, tickCompany } from "../_shared/company/tick.ts";
import { flushPresidentWhatsApp } from "../_shared/company/president_wa_out.ts";
import { generateAndSend, reportTick, resend } from "../_shared/reports/builder.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const REPORT_TYPES = ["quotidien", "hebdomadaire", "mensuel"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Méthode non autorisée" }, 405);
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action ?? "");

    if (action === "tick" || action === "report_tick") {
      if (!safeEqual(req.headers.get("x-cron-secret") ?? "", await cronSecret())) throw new HttpError(401, "Non autorisé");
      if (action === "tick") {
        const { work, ...res } = await tickCompany();
        EdgeRuntime.waitUntil(work);
        EdgeRuntime.waitUntil(flushPresidentWhatsApp().catch((e) => audit({ agent: "president_whatsapp", action: "flush_erreur", ok: false, payload: { e: errMsg(e) } })));
        return json(req, res, 202);
      }
      EdgeRuntime.waitUntil(reportTick().catch((e) => audit({ agent: "rapport", action: "report_tick_erreur", ok: false, payload: { e: errMsg(e) } })));
      return json(req, { ok: true }, 202);
    }

    const op = await requireOperator(req);
    if (op.role === "commercial") throw new HttpError(403, "Réservé à la direction");

    if (action === "instruction") {
      const brut = typeof body.contenu === "string" ? body.contenu.trim() : "";
      if (brut.length < 3) throw new HttpError(400, "Instruction trop courte");
      if (brut.length > 4000) throw new HttpError(400, "Instruction trop longue (4 000 caractères maximum)");
      // Une instruction relayée par Jarvis porte sa provenance : le DG ne la lit jamais comme une parole directe du Président.
      const ORIGINES: Record<string, string> = { jarvis: "[Transmis par Jarvis sur confirmation du Président] ", jarvis_auto: "[Remontée automatique de Jarvis — sans validation du Président] " };
      const marque = typeof body.origine === "string" ? ORIGINES[body.origine] : undefined;
      const contenu = marque && !/^\[(Transmis par Jarvis|Remontée automatique de Jarvis)/.test(brut) ? marque + brut : brut;

      const { data: b, error: budgetError } = await db().rpc("ai_budget_check", { p_agent: null });
      if (budgetError || !b) throw new HttpError(503, "Contrôle du budget IA indisponible");
      if (b.ok === false) {
        await db().from("ai_executive_messages").insert({ user_id: op.user_id, auteur: "president", contenu });
        await db().from("ai_executive_messages").insert({ auteur: "directeur",
          contenu: `⚠️ Je ne peux pas traiter cette instruction : ${b.raison}. Ajustez les budgets ou réactivez l'entreprise dans Gouvernance, puis renvoyez votre instruction.` });
        return json(req, { ok: false, raison: b.raison }, 200);
      }
      const r = await createInstructionTask(contenu, op.user_id);
      if ("erreur" in r) throw new HttpError(409, r.erreur);
      await db().from("ai_executive_messages").insert({ user_id: op.user_id, auteur: "president", contenu, task_id: r.task_id });
      await audit({ agent: "president", action: "instruction", task_id: r.task_id, payload: { par: op.user_id, apercu: clip(contenu, 200) } });
      EdgeRuntime.waitUntil(runTask(r.task_id, { deadline: Date.now() + runBudgetMs() }).catch((e) =>
        audit({ agent: "director", action: "instruction_erreur", task_id: r.task_id, ok: false, payload: { e: errMsg(e) } })));
      return json(req, { ok: true, task_id: r.task_id }, 202);
    }

    if (action === "skill_review") {
      // Décision humaine sur une compétence proposée par un agent : l'examinateur est l'opérateur authentifié.
      const id = typeof body.proposal_id === "string" ? body.proposal_id : "";
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Proposition invalide");
      const decision = body.decision === "approuver" || body.decision === "refuser" ? body.decision : "";
      if (!decision) throw new HttpError(400, "Décision invalide");
      const commentaire = typeof body.commentaire === "string" ? body.commentaire.slice(0, 1000) : null;
      const { data, error } = await db().rpc("ai_skill_review_proposal", { p_proposal_id: id, p_decision: decision, p_examinateur_user: op.user_id, p_commentaire: commentaire });
      if (error) throw new HttpError(409, error.message);
      await audit({ agent: "president", action: "skill_review", ok: true, payload: { par: op.user_id, proposal_id: id, decision, resultat: data } });
      return json(req, { ok: true, resultat: data }, 200);
    }
    if (action === "assign_mission") return json(req, await assignMission(op, body), 201);
    if (action === "request_report") return json(req, await requestReport(op, body), 201);

    if (action === "report_now") {
      const type = REPORT_TYPES.find((t) => t === body.type);
      if (!type) throw new HttpError(400, "Type de rapport invalide");
      return json(req, await generateAndSend(type));
    }

    if (action === "report_resend") {
      if (typeof body.id !== "string" || !UUID.test(body.id)) throw new HttpError(400, "Identifiant invalide");
      return json(req, await resend(body.id));
    }

    throw new HttpError(400, "Action inconnue");
  } catch (e) {
    if (e instanceof BudgetError) return json(req, { error: e.message }, 429);
    if (e instanceof ProviderQuotaError) return json(req, { error: e.message, code: "ANTHROPIC_USAGE_LIMIT" }, 503);
    if (e instanceof TransientLlmError) return json(req, { error: e instanceof LlmKeyMissingError ? "Clé ANTHROPIC_API_KEY absente : l'ajouter dans Supabase → Edge Functions → Secrets" : "Service IA momentanément indisponible, réessayez" }, 503);
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    return json(req, { error: status === 500 ? "Erreur interne" : (e as Error).message }, status);
  }
});
