import { ampm, isSignature, localDay, passExpiry, sameVisitor, type Details, type grade, type Induction, type Person, type VisitorType } from "./model.js";
import type { Invite, NewVisit, Settings, Visitor } from "./store.js";

export type Kind = "kiosk" | "phone" | "invite" | "desk";

export const DRAFT_HOURS = 2;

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

export const onOwnPhone = (kind: Kind) => kind === "phone" || kind === "invite";
export const isPhone = (kind: Kind) => kind === "phone";
export const isDesk = (kind: Kind) => kind === "desk";
export const inviteOf = (ch: { kind: Kind; invite?: Invite }) => (ch.kind === "invite" ? ch.invite : undefined);

export const emptyDetails = (): Details => ({ name: "", company: "", phone: "", email: "", host_id: null, answers: [] });

export const needsPhoto = (kind: Kind, s: Pick<Settings, "photos">, t: Pick<VisitorType, "photo">) => s.photos && t.photo && kind !== "invite";

export const stepCount = (kind: Kind, s: Pick<Settings, "photos">, t: Pick<VisitorType, "photo">, due: number) => 2 + due + (needsPhoto(kind, s, t) ? 1 : 0);

export const photoDue = (kind: Kind, s: Pick<Settings, "photos">, t: Pick<VisitorType, "photo">, d: Pick<Draft, "photoDone">) => needsPhoto(kind, s, t) && !d.photoDone;

export const currentDraft = (d: Draft | undefined, siteId: number, now: number) => (d && d.site === siteId && d.exp > now ? d : undefined);

export const remainingInductions = (d: Pick<Draft, "due" | "passes">) => d.due.filter((id) => !d.passes.some((p) => p.induction_id === id));

export const withoutInduction = (d: Draft, id: number): Draft => ({ ...d, due: d.due.filter((x) => x !== id) });

export const expiringPasses = (passes: readonly DraftPass[], inductions: readonly Induction[], now: Date) =>
  passes.map((p) => {
    const ind = inductions.find((i) => i.id === p.induction_id);
    return { ...p, expires_at: passExpiry(now, ind?.valid_months ?? 12) };
  });

export const passedInductions = (passes: readonly DraftPass[], inductions: readonly Induction[]) =>
  passes.map((p) => ({ induction_id: p.induction_id, title: inductions.find((i) => i.id === p.induction_id)?.title ?? "", version: p.version, score: p.score }));

export const sourceOf = (kind: Kind): NewVisit["source"] => (kind === "invite" ? "invite" : kind === "desk" ? "staff" : kind);

export const carriedInvite = (ticket: { invite: number; exp: number } | undefined, now: number) => (ticket && ticket.exp > now ? ticket.invite : null);

export const samePerson = (found: Visitor | undefined, name: string) => (found && sameVisitor(found.name, name) ? found : undefined);

export const rememberedId = (kind: Kind, fromCookie: number | undefined) => (kind !== "kiosk" ? fromCookie : undefined);

export const blockedWarning = (warning: string) => warning.replace(/^[^:]+: /, "your company's ");

export const newDraft = (d: Omit<Draft, "passes" | "photo" | "photoDone" | "exp">, now: number): Draft => ({ ...d, passes: [], photo: null, photoDone: false, exp: now + DRAFT_HOURS * 3600000 });

export const firstName = (name: string) => name.split(" ")[0];

export const visitorDetails = (v: Visitor, invite: Invite | undefined): Details => ({ ...emptyDetails(), name: v.name, company: v.company, phone: v.phone, email: v.email, host_id: invite?.host_id ?? null });

export const inviteDetails = (i: Invite): Details => ({ ...emptyDetails(), name: i.name, company: i.company, email: i.email, host_id: i.host_id });

export const prefilled = (pre: Details, carried: Invite | undefined, siteId: number): Details =>
  carried && carried.site_id === siteId ? { ...pre, name: carried.name, company: carried.company, email: carried.email, host_id: carried.host_id } : pre;

export const readyToday = (i: Pick<Invite, "expected_on" | "arrived_at">, now: Date, timezone: string) => i.expected_on === localDay(now, timezone) && !i.arrived_at;

export const welcomeWords = (now: Date, timezone: string) => {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", hourCycle: "h23" }).format(now));
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const clock = ampm(new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true }).format(now));
  return { hello, clock };
};

export const nextInduction = (d: Pick<Draft, "due" | "passes">) => d.due.find((x) => !d.passes.some((p) => p.induction_id === x));

export const answersFrom = (count: number, body: Readonly<Record<string, unknown>>) =>
  Array.from({ length: count }, (_, i) => (typeof body[`a${i}`] === "string" && body[`a${i}`] !== "" ? Number(body[`a${i}`]) : null));

export const maybeText = (v: unknown) => (typeof v === "string" ? v : undefined);

export const detailsBack = (ch: { kind: Kind; home: string; base: string }) => (ch.kind === "invite" ? ch.home : `${ch.base}/in`);

export const textField = (v: unknown) => (typeof v === "string" ? v : "");

export const photoFrom = (body: Readonly<Record<string, unknown>>) =>
  typeof body.photo === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(body.photo) && body.skip !== "1" ? body.photo : null;

export const digitsOf = (v: unknown) => textField(v).replace(/\D/g, "");

export const inviteCodeFrom = (v: unknown) => digitsOf(v).slice(0, 6);

export const completeCode = (code: string) => code.length === 6;

export const labelFor = (kind: Kind, name: string, shortened: (name: string) => string) => (kind === "desk" ? name : shortened(name));

export const closedTo = (person: { archived: boolean; site_id: number | null }, siteId: number) => person.archived || (person.site_id !== null && person.site_id !== siteId);

export const stillHere = <V extends { site_id: number; signed_out_at: unknown }>(v: V | undefined, siteId: number) => (v && v.site_id === siteId && !v.signed_out_at ? v : undefined);

export const typeFor = <T extends { id: number }>(types: readonly T[], id: number | null) => types.find((x) => x.id === id) ?? types[0];

export const soleType = <T>(types: readonly T[]) => (types.length === 1 ? types[0] : undefined);

export const signingErrors = (agree: unknown, signature: string) => ({
  ...(agree === "on" ? {} : { agree: "Tick to agree." }),
  ...(isSignature(signature) ? {} : { signature: "Sign in the box." }),
});

export const failedGrade = (graded: ReturnType<typeof grade>) => (graded.passed ? undefined : graded);

export const atAnotherSite = (v: { site_id: number } | undefined, siteId: number) => v?.site_id !== siteId;

export const staffless = <V extends { person_id: number | null }>(visits: readonly V[]) => visits.filter((v) => v.person_id === null);

export const staffPresence = (people: readonly Person[], on: readonly { person_id: number }[]) => people.map((p) => ({ id: p.id, name: p.name, in: on.some((o) => o.person_id === p.id) }));

export const visitOf = <O extends { person_id: number }>(on: readonly O[], personId: number) => on.find((o) => o.person_id === personId);

export const sourceOfStaff = (kind: Kind) => (kind === "desk" ? "staff" : "kiosk");

export const staffVisit = (siteId: number, p: Person, source: "staff" | "kiosk"): NewVisit => ({
  site_id: siteId, visitor_id: null, person_id: p.id, type_id: null, type_name: "Staff", host_id: null, invite_id: null, name: p.name, company: "", phone: "", email: p.email, answers: [], inductions: [], photo_upload_id: null, warning: "", source,
});

export const expectedToday = (i: Pick<Invite, "expected_on">, now: Date, timezone: string) => i.expected_on === localDay(now, timezone);
