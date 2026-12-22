import { admit, localDay, passExpiry, sameVisitor, type Company, type Details, type Induction, type Person, type VisitorType } from "./model.js";
import type { NewVisit, Settings, Visitor } from "./store.js";

export type Kind = "kiosk" | "phone" | "invite" | "desk";

export type DraftPass = { induction_id: number; version: number; score: number; signature: string };
export type Draft = {
  site: number;
  type: number;
  visitor: number | null;
  invite: number | null;
  company: number | null;
  warning: string;
  details: Details;
  due: number[];
  passes: DraftPass[];
  photo: string | null;
  photoDone: boolean;
  exp: number;
};

export const cookieOpts = (days: number) => ({ httpOnly: true, secure: true, sameSite: "Lax" as const, path: "/", maxAge: days * 86400 });

export const emptyDetails = (): Details => ({ name: "", company: "", phone: "", email: "", host_id: null, answers: [] });

export const needsPhoto = (kind: Kind, s: Pick<Settings, "photos">, t: Pick<VisitorType, "photo">) => s.photos && t.photo && kind !== "invite";

export const stepCount = (kind: Kind, s: Pick<Settings, "photos">, t: Pick<VisitorType, "photo">, due: number) => 2 + due + (needsPhoto(kind, s, t) ? 1 : 0);

export const expiringPasses = (passes: readonly DraftPass[], inductions: readonly Induction[], now: Date) =>
  passes.map((p) => {
    const ind = inductions.find((i) => i.id === p.induction_id);
    return { ...p, expires_at: passExpiry(now, ind?.valid_months ?? 12) };
  });

export const passedInductions = (passes: readonly DraftPass[], inductions: readonly Induction[]) =>
  passes.map((p) => ({ induction_id: p.induction_id, title: inductions.find((i) => i.id === p.induction_id)?.title ?? "", version: p.version, score: p.score }));

export const carriedInvite = (ticket: { invite: number; exp: number } | undefined, now: number) => (ticket && ticket.exp > now ? ticket.invite : null);

export const samePerson = (found: Visitor | undefined, name: string) => (found && sameVisitor(found.name, name) ? found : undefined);

export const firstName = (name: string) => name.split(" ")[0];

export const nextInduction = (d: Pick<Draft, "due" | "passes">) => d.due.find((x) => !d.passes.some((p) => p.induction_id === x));

export const stillHere = <V extends { site_id: number; signed_out_at: unknown }>(v: V | undefined, siteId: number) => (v && v.site_id === siteId && !v.signed_out_at ? v : undefined);

export const typeFor = <T extends { id: number }>(types: readonly T[], id: number | null) => types.find((x) => x.id === id) ?? types[0];

export const staffVisit = (siteId: number, p: Person, source: "staff" | "kiosk"): NewVisit => ({
  site_id: siteId, visitor_id: null, person_id: p.id, type_id: null, type_name: "Staff", host_id: null, invite_id: null, name: p.name, company: "", phone: "", email: p.email, answers: [], inductions: [], photo_upload_id: null, warning: "", source,
});


export const current = <T extends { archived: boolean }>(x: T | undefined) => (x && !x.archived ? x : undefined);

export const contractorCompany = (t: Pick<VisitorType, "contractor">, name: string) => (t.contractor ? name : "");

export const admitted = (t: Pick<VisitorType, "contractor">, company: Company | undefined, s: Pick<Settings, "contractor_policy">, day: string, companies: readonly unknown[]) =>
  admit(t, company, s.contractor_policy, day, companies.length > 0);

export const knownVisitor = (lookup: (id: number) => Promise<Visitor | undefined>, same: Visitor | undefined, ids: readonly (number | null | undefined)[]): Promise<Visitor | undefined> => {
  if (same) return Promise.resolve(same);
  const [first, ...rest] = ids;
  if (ids.length === 0) return Promise.resolve(undefined);
  return first ? lookup(first).then((found) => knownVisitor(lookup, found, rest)) : knownVisitor(lookup, undefined, rest);
};
