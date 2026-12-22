import { html } from "hono/html";
import { ampm, dayLabel, findOnSite, grade, inductionsDue, isSignature, localDay, seal, shortName, timeOf, type Company, type Details, type Induction, type Pass, type Person, type Site, type VisitorType } from "./model.js";
import { carriedInvite, emptyDetails, expiringPasses, firstName, needsPhoto, passedInductions, staffVisit, stepCount, typeFor, type Draft, type Kind } from "./signin-rules.js";
import type { Invite, NewVisit, Settings, VisitRow, Visitor } from "./store.js";
import * as k from "./views/kiosk.js";
import type { Html } from "./views/layout.js";

export const ME_COOKIE = "me";
export const VISIT_COOKIE = "visit";
export const KIOSK_COOKIE = "kiosk";
export const KIOSK_DAYS = 400;
export const kioskCookie = (value: string): Cookie => ({ name: KIOSK_COOKIE, value, days: KIOSK_DAYS });

export type Channel = { kind: Kind; base: string; home: string; site: Site; invite?: Invite };
export type Cookie = { name: string; value: string; days: number };
export type Screen = { title: string; body: Html; status?: 200 | 400; idle?: boolean; go?: never; notice?: never };
export type Notice = { title: string; text: string; home?: string; phone?: boolean; status?: 404 };
export type Go = { go: { to: string; status?: 303; cookies?: Cookie[] }; notice?: never };
export type Told = { notice: Notice; go?: never };
export type Answer = Go | Told | Screen;
export type Retry = { answers: (number | null)[]; graded?: ReturnType<typeof grade>; errors: Record<string, string> };
export type Step = { finish: Draft; answer?: never } | { finish?: never; answer: Answer };

const HOUR = 3600000;

export const textOf = (v: unknown) => (typeof v === "string" ? v : "");
export const textValue = (v: unknown) => (typeof v === "string" ? v : undefined);
const digitsOf = (v: unknown) => textOf(v).replace(/\D/g, "");

const inviteTicket = (secret: string, invite: number, now: number) => seal(secret, { invite, exp: now + HOUR });
const meCookie = (secret: string, visitor: number): Cookie => ({ name: ME_COOKIE, value: seal(secret, { visitor }), days: 365 });

export const onOwnPhone = (ch: { kind: Kind }) => ch.kind === "phone" || ch.kind === "invite";
export const byPhone = (ch: { kind: Kind }) => ch.kind === "phone";

export const currentDraft = (d: Draft | undefined, siteId: number, now: number) => (d && d.site === siteId && d.exp > now ? d : undefined);

export const rememberedId = (ch: { kind: Kind }, remembered: { visitor: number } | undefined) => (ch.kind !== "kiosk" ? remembered?.visitor : undefined);

export const visitAt = <V extends { site_id: number }>(v: V | undefined, siteId: number) => (v && v.site_id === siteId ? v : undefined);

export const hostAt = (p: Person | undefined, siteId: number) => (p && !p.archived && (p.site_id === null || p.site_id === siteId) ? p : undefined);

export const frame = (s: Settings, ch: Channel, screen: Screen, demo: boolean) => {
  const phone = onOwnPhone(ch);
  return { s, title: screen.title, site: ch.site.name, body: screen.body, phone, home: ch.home, challenge: phone || demo, idle: screen.idle ?? ch.kind === "kiosk" };
};

export const expired = (ch: Channel): Told => ({ notice: { title: "Timed out", text: "", home: ch.home, phone: ch.kind !== "kiosk" } });

export const startAnswer = (ch: Channel, types: readonly VisitorType[]): Answer | undefined => {
  if (ch.kind === "invite" && ch.invite) {
    const t = typeFor(types, ch.invite.type_id);
    return t ? { go: { to: `${ch.base}/in/${t.id}` } } : { notice: { title: "Nothing to sign in to yet", text: "Ask at reception.", phone: true } };
  }
  return types.length === 1 ? { go: { to: `${ch.base}/in/${types[0].id}` } } : undefined;
};

export const chooseAnswer = (ch: Channel, types: VisitorType[], known: string | undefined): Screen => ({
  title: "Sign in",
  body: k.chooseType({ base: ch.base, types, home: ch.home, title: known ? `Welcome back, ${known}` : undefined }),
});

export const prefillId = (ch: Channel, remembered: { visitor: number } | undefined) => ch.invite?.visitor_id ?? (onOwnPhone(ch) ? remembered?.visitor : undefined);

export const prefillFrom = (v: Visitor | undefined, invite: Invite | undefined): { d: Details; known?: string } => {
  if (v) return { d: { ...emptyDetails(), name: v.name, company: v.company, phone: v.phone, email: v.email, host_id: invite?.host_id ?? null }, known: firstName(v.name) };
  if (invite) return { d: { ...emptyDetails(), name: invite.name, company: invite.company, email: invite.email, host_id: invite.host_id } };
  return { d: emptyDetails() };
};

type Asking = { ch: Channel; s: Settings; t: VisitorType; hosts: Person[]; secret: string; now: number };

const detailsScreen = (p: Asking, rest: { d: Details; errors: Record<string, string>; backTo: string; welcomeBack?: string; invite: number | null | undefined }): Screen => ({
  title: p.t.name,
  body: k.detailsForm({
    base: p.ch.base,
    type: p.t,
    hosts: p.hosts,
    d: rest.d,
    errors: rest.errors,
    total: stepCount(p.ch.kind, p.s, p.t, p.t.induction_ids.length),
    backTo: rest.backTo,
    welcomeBack: rest.welcomeBack,
    draft: rest.invite ? inviteTicket(p.secret, rest.invite, p.now) : undefined,
  }),
});

export const detailsAnswer = (p: Asking & { pre: { d: Details; known?: string }; carried: Invite | undefined }): Screen => {
  const { pre, carried, ch } = p;
  const d = carried && carried.site_id === ch.site.id ? { ...pre.d, name: carried.name, company: carried.company, email: carried.email, host_id: carried.host_id } : pre.d;
  return detailsScreen(p, { d, errors: {}, backTo: ch.kind === "invite" ? ch.home : `${ch.base}/in`, welcomeBack: carried ? undefined : pre.known, invite: carried?.id });
};

export const detailsRefused = (p: Asking & { details: Details; errors: Record<string, string>; invite: number | null }): Screen => ({
  ...detailsScreen(p, { d: p.details, errors: p.errors, backTo: `${p.ch.base}/in`, invite: p.invite }),
  status: 400,
});

export const turnedAway = (home: string, warning: string, hostName: string | undefined): Screen => ({
  title: "Please see reception",
  body: k.blocked({ home, warning: warning.replace(/^[^:]+: /, "your company's "), hostName }),
});

type Entry = {
  site: number;
  t: VisitorType;
  known: Visitor | undefined;
  invite: number | null;
  company: Company | undefined;
  warning: string;
  details: Details;
  inductions: Induction[];
  passes: Pass[];
  now: Date;
};

export const draftFor = (p: Entry): Draft => ({
  site: p.site,
  type: p.t.id,
  visitor: p.known?.id ?? null,
  invite: p.invite,
  company: p.company?.id ?? null,
  warning: p.warning,
  details: p.details,
  due: inductionsDue(p.t, p.inductions, p.passes, p.now).map((i) => i.id),
  passes: [],
  photo: null,
  photoDone: false,
  exp: p.now.getTime() + 2 * HOUR,
});

export const afterDraft = (p: { ch: Channel; s: Settings; t: VisitorType; d: Draft; id: number | undefined; ind: Induction | undefined; secret: string; retry?: Retry }): Step => {
  const { ch, s, t, d, id, ind, secret, retry } = p;
  const total = stepCount(ch.kind, s, t, d.due.length);
  if (id) {
    if (!ind) return { finish: { ...d, due: d.due.filter((x) => x !== id) } };
    const body = k.inductionPage({ base: ch.base, ind, draft: seal(secret, d), total, at: 1 + d.passes.length, ...retry, video: true, homeHref: ch.home });
    return { answer: { title: ind.title, body, status: retry ? 400 : 200, idle: false } };
  }
  if (needsPhoto(ch.kind, s, t) && !d.photoDone) {
    return { answer: { title: "Photo", body: k.photoPage({ base: ch.base, draft: seal(secret, d), total, at: total - 2, homeHref: ch.home }), idle: false } };
  }
  return { finish: d };
};

export const attempt = (d: Draft, ind: Induction, body: Readonly<Record<string, unknown>>): { draft: Draft; retry?: Retry } => {
  const answers = Array.from({ length: ind.questions.length }, (_, i) => (typeof body[`a${i}`] === "string" && body[`a${i}`] !== "" ? Number(body[`a${i}`]) : null));
  const graded = grade(ind.questions, answers, ind.pass_mark);
  const signature = textOf(body.signature);
  const errors = {
    ...(body.agree === "on" ? {} : { agree: "Tick to agree." }),
    ...(isSignature(signature) ? {} : { signature: "Sign in the box." }),
  };
  if (!graded.passed || Object.keys(errors).length > 0) return { draft: d, retry: { answers, graded: graded.passed ? undefined : graded, errors } };
  return { draft: { ...d, passes: [...d.passes, { induction_id: ind.id, version: ind.version, score: graded.score, signature }] } };
};

export const withPhoto = (d: Draft, body: Readonly<Record<string, unknown>>): Draft => ({
  ...d,
  photo: typeof body.photo === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(body.photo) && body.skip !== "1" ? body.photo : null,
  photoDone: true,
});

export const uploadRefusal = (draft: Draft | undefined, demo: boolean) => {
  if (!draft) return "Start again.";
  return demo ? "Photos are off in the demo." : undefined;
};

export const signingIn = (p: { ch: Channel; d: Draft; t: VisitorType; inductions: Induction[]; now: Date }) => {
  const { ch, d, t } = p;
  const passes = expiringPasses(d.passes, p.inductions, p.now);
  const invite = ch.kind === "invite" ? ch.invite : undefined;
  const visit: NewVisit = {
    site_id: ch.site.id,
    visitor_id: d.visitor,
    person_id: null,
    type_id: t.id,
    type_name: t.name,
    invite_id: d.invite,
    ...d.details,
    inductions: passedInductions(d.passes, p.inductions),
    photo_upload_id: d.photo,
    warning: d.warning,
    source: ch.kind === "desk" ? "staff" : ch.kind,
  };
  return { prepare: invite?.id, visit, passes };
};

export const arrivalOf = (ch: Channel, d: Draft, t: VisitorType, visitId: number) => ({ ...d.details, type_name: t.name, site_name: ch.site.name, warning: d.warning, visit_id: visitId });

export const preparedAnswer = (ch: Channel, secret: string, visitorId: number): Answer => ({ go: { to: ch.base, status: 303, cookies: [meCookie(secret, visitorId)] } });

export const signedInAnswer = (ch: Channel, secret: string, visit: { token: string; visitorId: number | null }): Answer => {
  const cookies: Cookie[] =
    ch.kind === "phone" ? [...(visit.visitorId ? [meCookie(secret, visit.visitorId)] : []), { name: VISIT_COOKIE, value: visit.token, days: 1 }] : [];
  return { go: { to: ch.kind === "desk" ? "/?ok=in" : `${ch.base}/done/${visit.token}`, status: 303, cookies } };
};

export const inviteHomeAnswer = (ch: Channel, i: Invite, s: Settings, now: Date, site: Site | undefined): Screen => ({
  title: "Your visit",
  body: k.inviteStart({
    base: ch.base,
    name: i.name,
    day: dayLabel(i.expected_on),
    site: i.site_name,
    address: site?.address ?? "",
    host: i.host_name,
    ready: !!i.ready_at,
    today: i.expected_on === localDay(now, s.timezone) && !i.arrived_at,
    code: i.code,
  }),
});

const badgeOf = (ch: Channel, s: Settings, v: VisitRow) =>
  k.badge({ s, name: v.name, company: v.company, type: v.type_name, host: v.host_name ?? undefined, site: ch.site.name, date: dayLabel(localDay(v.signed_in_at, s.timezone)), photo: v.photo_upload_id });

export const phoneHomeAnswer = (ch: Channel, s: Settings, open: VisitRow | undefined): Answer => {
  if (!open) return { go: { to: `${ch.base}/in` } };
  const body = k.phoneOnSite({ base: ch.base, first: firstName(open.name), since: timeOf(open.signed_in_at, s.timezone), site: ch.site.name, outAction: `${ch.base}/leave`, badge: badgeOf(ch, s, open) });
  return { title: "On site", body };
};

export const welcomeWords = (now: Date, timezone: string) => {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", hourCycle: "h23" }).format(now));
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const clock = ampm(new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true }).format(now));
  return { hello, clock };
};

export const kioskHomeAnswer = (ch: Channel, s: Settings, now: Date, hosts: readonly Person[], posterQr: Html): Screen => ({
  title: "Welcome",
  body: k.welcome({ s, base: ch.base, ...welcomeWords(now, s.timezone), staff: hosts.length > 0, codes: true, posterQr }),
  idle: false,
});

export const doneAnswer = (ch: Channel, s: Settings, v: VisitRow): Screen => {
  const phone = ch.kind === "phone";
  const badge = s.badges || phone ? badgeOf(ch, s, v) : undefined;
  return {
    title: "Signed in",
    body: k.signedIn({ home: ch.home, first: firstName(v.name), host: v.host_name ?? undefined, warning: v.warning || undefined, badge, print: s.badges, phone, outAction: phone ? `${ch.base}/leave` : undefined }),
  };
};

const signOutForm = (base: string) => html`<main class="k-main narrow"><a class="k-back" href="${base}/in">Back</a><h1 class="k-title">Sign out</h1><p class="k-sub">The phone number you signed in with.</p>
          <form class="k-form" method="post" action="${base}/out"><div class="field"><label class="sr" for="f-phone">Phone number</label><input id="f-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel"></div>
          <div class="k-actions"><span></span><button class="btn primary" type="submit">Sign out</button></div></form></main>`;

export const phoneOutAnswer = (ch: Channel, open: VisitRow | undefined): Answer => (open ? { go: { to: ch.base } } : { title: "Sign out", body: signOutForm(ch.base) });

export const searchAnswer = (ch: Channel, s: Settings, query: string | undefined, onSite: readonly VisitRow[]): Screen => {
  const q = (query ?? "").slice(0, 60);
  const visitors = onSite.filter((v) => v.person_id === null);
  const results = findOnSite(visitors, q)
    .slice(0, 8)
    .map((v) => ({ id: v.id, label: ch.kind === "desk" ? v.name : shortName(v.name), company: v.company, since: timeOf(v.signed_in_at, s.timezone) }));
  return { title: "Sign out", body: k.signOutSearch({ base: ch.base, home: ch.home, q, results }) };
};

const goodbye = (ch: Channel, name: string, phone: boolean): Screen => ({ title: "Signed out", body: k.goodbye({ home: ch.home, first: firstName(name), phone }) });

export const byPhoneAnswer = (ch: Channel, v: VisitRow | undefined): Answer =>
  v ? goodbye(ch, v.name, true) : { notice: { title: "Nobody on site with that number", text: "Check the number, or sign out at reception.", home: `${ch.base}/out`, phone: true } };

export const signedOutBy = (ch: Channel, staff: string) => (ch.kind === "desk" ? staff : "kiosk");

export const afterSignOut = (ch: Channel, v: VisitRow): Answer => (ch.kind === "desk" ? { go: { to: "/?ok=out", status: 303 } } : goodbye(ch, v.name, false));

export const leftAnswer = (ch: Channel, open: VisitRow | undefined): Screen => goodbye(ch, open?.name ?? "", true);

export const sixDigits = (v: unknown, keep = 6) => {
  const code = digitsOf(v).slice(0, keep);
  return { code, complete: code.length === 6 };
};

export const pairScreen = (s: Settings, error?: string) => ({ s, title: "Set up this kiosk", body: k.pairPage({ error }), home: "/kiosk/pair", challenge: true });

export const codeScreen = (ch: Channel, value: string): Screen => ({ title: "Your code", body: k.codeEntry({ base: ch.base, home: ch.home, value }) });

export const codeRefused = (ch: Channel, value: string): Screen => ({
  title: "Your code",
  body: k.codeEntry({ base: ch.base, home: ch.home, value, error: "That code isn't for today at this site." }),
  status: 400,
});

export const codeAccepted = (ch: Channel, types: readonly VisitorType[], invite: Invite, secret: string, now: number): Answer => ({
  go: { to: `${ch.base}/in/${typeFor(types, invite.type_id).id}?t=${inviteTicket(secret, invite.id, now)}`, status: 303 },
});

export const staffBoardAnswer = (ch: Channel, people: readonly Person[], on: readonly { person_id: number }[]): Screen => ({
  title: "Staff",
  body: k.staffBoard({ base: ch.base, home: ch.home, people: people.map((p) => ({ id: p.id, name: p.name, in: on.some((o) => o.person_id === p.id) })) }),
});

export const staffStep = (ch: Channel, person: Person, on: readonly { person_id: number; visit_id: number }[]) => {
  const open = on.find((o) => o.person_id === person.id);
  const answer: Screen = open
    ? goodbye(ch, person.name, false)
    : { title: "Signed in", body: k.signedIn({ home: ch.home, first: firstName(person.name), print: false, phone: false }) };
  return { signOut: open?.visit_id, signIn: staffVisit(ch.site.id, person, ch.kind === "desk" ? "staff" : "kiosk"), answer };
};

export const readied = (invite: Invite | undefined) => (invite?.visitor_id ? { invite, visitorId: invite.visitor_id } : undefined);

export const arriving = (p: { invite: Invite; visitor: Visitor | undefined; types: readonly VisitorType[]; s: Settings; now: Date }) => {
  const t = typeFor(p.types, p.invite.type_id);
  return p.visitor && t && p.invite.expected_on === localDay(p.now, p.s.timezone) ? { v: p.visitor, t } : undefined;
};

export const posterChannelOf = (ch: Channel): Channel => ({ ...ch, kind: "phone", base: `/s/${ch.site.poster_token}`, home: `/s/${ch.site.poster_token}` });

export const arrivalDraft = (p: { site: number; invite: Invite; t: VisitorType; v: Visitor; company: Company | undefined; warning: string; now: number }): Draft => ({
  site: p.site,
  type: p.t.id,
  visitor: p.v.id,
  invite: p.invite.id,
  company: p.company?.id ?? null,
  warning: p.warning,
  details: { name: p.v.name, company: p.v.company, phone: p.v.phone, email: p.v.email, host_id: p.invite.host_id, answers: [] },
  due: [],
  passes: [],
  photo: null,
  photoDone: true,
  exp: p.now + 60000,
});
