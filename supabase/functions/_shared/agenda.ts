// Google Agenda : disponibilités (freeBusy) et création de rendez-vous. Même compte Google et même jeton que Gmail (droits supplémentaires demandés à la connexion).
// Sans dépendance d'exécution : `fetch` et le jeton d'accès sont injectés (testable sous Node). Heure d'Abidjan = UTC.
export const SCOPE_AGENDA_EVENTS = "https://www.googleapis.com/auth/calendar.events";
export const SCOPE_AGENDA_FREEBUSY = "https://www.googleapis.com/auth/calendar.freebusy";
export const SCOPES_AGENDA = SCOPE_AGENDA_EVENTS + " " + SCOPE_AGENDA_FREEBUSY;
export const agendaAutorise = (scopes: string | null | undefined) => String(scopes ?? "").includes(SCOPE_AGENDA_EVENTS) && String(scopes ?? "").includes(SCOPE_AGENDA_FREEBUSY);

export type Fetch = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;
export class AgendaError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
export type Creneau = { debut: string; fin: string };

/** Créneaux libres : heures ouvrées (8 h–18 h, lundi à vendredi par défaut), au pas de la durée demandée, hors plages occupées. Pur et déterministe. */
export function calculerCreneaux(occupe: { start: string; end: string }[], debutIso: string, finIso: string, dureeMin: number, opt: { heureDebut?: number; heureFin?: number; jours?: number[]; max?: number } = {}): Creneau[] {
  const hd = opt.heureDebut ?? 8, hf = opt.heureFin ?? 18, jours = opt.jours ?? [1, 2, 3, 4, 5], max = opt.max ?? 12, pas = Math.max(15, dureeMin) * 60_000;
  const busy = occupe.map((b) => [Date.parse(b.start), Date.parse(b.end)] as const).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b)).sort((x, y) => x[0] - y[0]);
  const out: Creneau[] = [], t0 = Date.parse(debutIso), t1 = Date.parse(finIso);
  const jour0 = Date.UTC(new Date(t0).getUTCFullYear(), new Date(t0).getUTCMonth(), new Date(t0).getUTCDate());
  for (let j = jour0; j < t1 && out.length < max; j += 86_400_000) {
    if (!jours.includes(new Date(j).getUTCDay())) continue;
    for (let s = j + hd * 3_600_000; s + pas <= j + hf * 3_600_000 && out.length < max; s += pas) {
      if (s < t0 || s + pas > t1) continue;
      if (busy.some(([a, b]) => s < b && s + pas > a)) continue;
      out.push({ debut: new Date(s).toISOString(), fin: new Date(s + pas).toISOString() });
    }
  }
  return out;
}

const hdr = (token: string) => ({ Authorization: "Bearer " + token, "Content-Type": "application/json" });

export async function creneauxLibres(f: Fetch, token: string, o: { jours: number; dureeMin: number; maintenant: Date }): Promise<Creneau[]> {
  const jours = Math.min(14, Math.max(1, Math.trunc(o.jours) || 7)), duree = Math.min(240, Math.max(15, Math.trunc(o.dureeMin) || 60));
  const debut = new Date(o.maintenant.getTime() + 3_600_000).toISOString(), fin = new Date(o.maintenant.getTime() + jours * 86_400_000).toISOString();
  const r = await f("https://www.googleapis.com/calendar/v3/freeBusy", { method: "POST", headers: hdr(token), body: JSON.stringify({ timeMin: debut, timeMax: fin, timeZone: "Africa/Abidjan", items: [{ id: "primary" }] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new AgendaError(r.status === 403 || r.status === 401 ? 409 : 502, r.status === 403 || r.status === 401 ? "Droit Agenda non accordé : reconnectez Google avec l'Agenda" : "Google Agenda indisponible (" + r.status + ")");
  return calculerCreneaux(j?.calendars?.primary?.busy ?? [], debut, fin, duree);
}

/** Identifiant d'événement déterministe (hexadécimal, accepté par Google) : rejouer la même demande ne crée jamais deux événements. */
export const idEvenement = (demandeId: string) => "sx" + String(demandeId).replace(/[^0-9a-f]/gi, "").toLowerCase().slice(0, 40);

export function corpsEvenement(d: { id: string; titre: string; debut: string; fin: string; description?: string; invite_email?: string | null }) {
  return {
    id: idEvenement(d.id), summary: String(d.titre).slice(0, 120), description: [String(d.description ?? "").slice(0, 500), "Créé par SANIX AI sur confirmation de la direction."].filter(Boolean).join("\n\n"),
    start: { dateTime: new Date(d.debut).toISOString(), timeZone: "Africa/Abidjan" }, end: { dateTime: new Date(d.fin).toISOString(), timeZone: "Africa/Abidjan" },
    ...(d.invite_email ? { attendees: [{ email: d.invite_email }] } : {}), reminders: { useDefault: true },
  };
}

export async function creerEvenement(f: Fetch, token: string, d: Parameters<typeof corpsEvenement>[0]): Promise<{ id: string; lien: string | null; deja: boolean }> {
  const body = corpsEvenement(d);
  const r = await f("https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=" + (d.invite_email ? "all" : "none"), { method: "POST", headers: hdr(token), body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 409) return { id: body.id, lien: null, deja: true };   // même demande déjà exécutée
  if (!r.ok) throw new AgendaError(r.status === 403 || r.status === 401 ? 409 : 502, r.status === 403 || r.status === 401 ? "Droit Agenda non accordé : reconnectez Google avec l'Agenda" : "Création refusée par Google Agenda (" + r.status + ")");
  return { id: String(j.id ?? body.id), lien: typeof j.htmlLink === "string" ? j.htmlLink : null, deja: false };
}
