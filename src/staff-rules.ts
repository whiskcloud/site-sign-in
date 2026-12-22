import { addDays, csv, inviteProblems, isDay } from "./model.js";
import type { Invite, VisitRow } from "./store.js";
import { text } from "./values.js";

export const chosenSite = (sites: readonly { id: number }[], wanted: number) => (sites.some((s) => s.id === wanted) ? wanted : null);

export const sitesShown = (site: number | null, sites: readonly { id: number }[]) => (site ? [site] : sites.map((x) => x.id));

export const dueToday = (invites: readonly Invite[], today: string) => invites.filter((i) => i.expected_on === today);

export const canMark = <R extends { ended_at: Date | null; site_id: number }, V extends { site_id: number }>(rc: R | undefined, v: V | undefined) =>
  rc && !rc.ended_at && v && v.site_id === rc.site_id ? { rollCall: rc, visit: v } : undefined;

export const inviteValues = (body: Readonly<Record<string, unknown>>): Record<string, string> =>
  Object.fromEntries(["name", "email", "company", "day", "site", "type", "host"].map((k) => [k, text(body[k], 200)]));

export const inviteErrors = (values: Record<string, string>, today: string, hasSite: boolean): Record<string, string> => ({
  ...inviteProblems({ name: values.name, email: values.email, day: values.day }, today),
  ...(!hasSite ? { form: "Add a site first, under Setup." } : {}),
});

export const expectedStatus = (errors: Record<string, string>) => (Object.keys(errors).length ? 400 : 200);

export const invitedFlash = (invite: { email: string } | undefined) => (invite?.email ? "invited" : "invited_no_email");

export const historyRange = (from: string, to: string, today: string) => ({
  from: isDay(from) ? from : addDays(today, -30),
  to: isDay(to) ? to : today,
});

export const csvQuery = (f: { from: string; to: string; site: number | null; type: string; q: string }) =>
  new URLSearchParams(Object.entries({ from: f.from, to: f.to, site: f.site ? String(f.site) : "", type: f.type, q: f.q }).filter(([, v]) => v)).toString();

export const visitsShown = <V>(visits: readonly V[]) => ({ visits: visits.slice(0, 500), capped: visits.length > 500 });

export const otherVisits = (visits: readonly unknown[]) => Math.max(0, visits.length - 1);

export const visitsFile = (visits: readonly VisitRow[], f: { from: string; to: string; tz: string }) => {
  const fmt = (d: Date | null) => (d ? new Intl.DateTimeFormat("sv-SE", { timeZone: f.tz, dateStyle: "short", timeStyle: "short" }).format(d) : "");
  const body = csv(
    ["Name", "Type", "Company", "Phone", "Email", "Host", "Site", "Signed in", "Signed out", "Signed out by", "Warning", "Answers", "Inductions"],
    visits.map((v) => [
      v.name,
      v.type_name,
      v.company,
      v.phone,
      v.email,
      v.host_name ?? "",
      v.site_name,
      fmt(v.signed_in_at),
      fmt(v.signed_out_at),
      v.signed_out_by ?? "",
      v.warning,
      v.answers.map((a) => `${a.label}: ${a.answer}`).join("; "),
      v.inductions.map((i) => `${i.title} v${i.version}`).join("; "),
    ]),
  );
  return { body, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="visits-${f.from}-to-${f.to}.csv"` } };
};
