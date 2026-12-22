import { fieldErrors, id, optionalId, signInVerdict, str, visitForm, type ApiError, type Body, type Result } from "./api-model.js";
import { readIf } from "./in-turn.js";
import { addDays, checkDetails, inductionsDue, inviteProblems, isDay, phoneKey, type Admission, type Company, type Details, type Induction, type Pass, type Person, type Site, type VisitorType } from "./model.js";
import { contractorCompany, current, knownVisitor, samePerson } from "./signin-rules.js";
import type { Filter, Invite, NewVisit, RollCallRow, Visitor } from "./store.js";

export const asBody = (b: unknown): Body | undefined => (b && typeof b === "object" && !Array.isArray(b) ? (b as Body) : undefined);

export const openOnly = (rollCalls: readonly (RollCallRow | undefined)[]) => rollCalls.filter((r): r is RollCallRow => !!r);

const isGiven = (v: unknown) => v !== undefined && v !== null;
export const isForStaff = (b: Body) => b.person_id !== undefined;

export const missing = (what: string, fix: string): ApiError => ({ status: 404, code: `${what.toUpperCase().replace(/ /g, "_")}_NOT_FOUND`, message: `No ${what} has that id.`, fix });

const invalid = (code: string, message: string, fix: string): { ok: false; error: ApiError } => ({ ok: false, error: { status: 400, code, message, fix } });
const unknownSite = () => ({ ok: false as const, error: missing("site", "GET /api/v1/sites lists them.") });

export const siteUnknown = (find: (id: number) => Promise<Site | undefined>, siteId: number | null | undefined) => {
  if (Number.isNaN(siteId)) return Promise.resolve(true);
  return siteId ? find(siteId).then((site) => !site) : Promise.resolve(false);
};

export const wantsArchived = (archived: string | undefined) => archived === "true";

export const visitsQuery = (q: { from?: string; to?: string; site?: string; type?: string; q?: string }, day: string, tz: string): Result<Filter> => {
  const from = q.from ?? addDays(day, -30);
  const to = q.to ?? day;
  if (!isDay(from) || !isDay(to)) return invalid("DATE_INVALID", "from and to must be dates as YYYY-MM-DD.", "Send ?from=2026-10-01&to=2026-10-31, or leave them out for the last 30 days.");
  const site = optionalId(q.site);
  if (Number.isNaN(site)) return unknownSite();
  return { ok: true, value: { from, to, site: site ?? null, type: str(q.type, 80), q: str(q.q, 80), tz } };
};

export const invitesQuery = (fromText: string | undefined, siteText: string | undefined, day: string): Result<{ from: string; site: number | null }> => {
  const from = fromText ?? day;
  if (!isDay(from)) return invalid("DATE_INVALID", "from must be a date as YYYY-MM-DD.", "Send ?from=2026-10-01, or leave it out for today on.");
  const site = optionalId(siteText);
  if (Number.isNaN(site)) return unknownSite();
  return { ok: true, value: { from, site: site ?? null } };
};

export const staffAt = (p: Person | undefined, siteId: number) => (p && !p.archived && (p.site_id === null || p.site_id === siteId) ? p : undefined);

const visitType = (all: readonly VisitorType[], b: Body, invited: number | null | undefined) => {
  const types = all.filter((t) => !t.archived);
  const wanted = b.type_id !== undefined ? id(b.type_id) : invited;
  return types.find((x) => x.id === wanted) ?? (b.type_id === undefined && types.length === 1 ? types[0] : undefined);
};

export type Asked = { error: ApiError; inv?: never; t?: never } | { error?: never; inv: Invite | undefined; t: VisitorType };

export const inviteAndType = (io: { invite: (id: number) => Promise<Invite | undefined>; types: () => Promise<readonly VisitorType[]> }, b: Body, siteId: number): Promise<Asked> => {
  const named = b.invite_id !== undefined;
  return (named ? io.invite(id(b.invite_id)) : Promise.resolve(undefined)).then((inv): Asked | Promise<Asked> => {
    if (named && inv?.site_id !== siteId) return { error: missing("invite", "GET /api/v1/invites lists them; the invite must be for this site.") };
    return io.types().then((types): Asked => {
      const t = visitType(types, b, inv?.type_id);
      return t ? { inv, t } : { error: missing("visitor type", "Send type_id from GET /api/v1/visitor-types.") };
    });
  });
};

export const checkVisit = (t: VisitorType, hosts: Person[], i: Invite | undefined, b: Body) => {
  const invited = i ? { full_name: i.name, company: i.company, email: i.email, host_id: i.host_id ?? undefined } : {};
  return checkDetails(t, hosts, visitForm(t, { ...invited, ...b }));
};

type VisitorReads = {
  findVisitor: (phone: string, email: string) => Promise<Visitor | undefined>;
  visitor: (id: number) => Promise<Visitor | undefined>;
  companyByName: (name: string) => Promise<Company | undefined>;
};

export const visitorFor = (io: VisitorReads, t: VisitorType, d: Details, invited: number | null | undefined) =>
  io
    .findVisitor(phoneKey(d.phone), d.email)
    .then((found) => knownVisitor(io.visitor, samePerson(found, d.name), [invited]))
    .then((known) => readIf(contractorCompany(t, d.company), io.companyByName).then((company) => ({ known, company })));

type Judging = { t: VisitorType; d: Details; checked: ReturnType<typeof checkDetails>; admission: Admission; inductions: Induction[]; passes: Pass[]; now: Date };

export const refusal = (p: Judging) => {
  const due = inductionsDue(p.t, p.inductions, p.passes, p.now);
  const verdict = signInVerdict(p.checked, p.admission, due);
  if (verdict.ok) return undefined;
  const { error } = verdict;
  const body = {
    error: {
      code: error.code,
      message: error.message,
      fix: error.fix,
      ...(p.checked.ok ? {} : { fields: fieldErrors(p.checked.errors) }),
      ...(due.length ? { inductions: due.map((i) => ({ id: i.id, title: i.title })) } : {}),
    },
  };
  return { status: error.status, body };
};

export const apiVisit = (p: { site: number; t: VisitorType; inv: Invite | undefined; known: Visitor | undefined; d: Details; warning: string }): NewVisit => ({
  site_id: p.site,
  visitor_id: p.known?.id ?? null,
  person_id: null,
  type_id: p.t.id,
  type_name: p.t.name,
  invite_id: p.inv?.id ?? null,
  ...p.d,
  inductions: [],
  photo_upload_id: null,
  warning: p.warning,
  source: "staff",
});

export const inviteRequest = (b: Body, day: string) => {
  const values = { name: str(b.full_name ?? b.name, 200), email: str(b.email, 200).toLowerCase(), company: str(b.company, 200), day: str(b.expected_on, 10) };
  const problems = inviteProblems(values, day);
  if (Object.keys(problems).length) return { error: inviteError(problems) };
  return { values };
};

const inviteError = (errors: Record<string, string>): ApiError => ({
  status: 422,
  code: "INVITE_INVALID",
  message: Object.entries(errors)
    .map(([k, v]) => `${k === "name" ? "full_name" : k === "day" ? "expected_on" : k}: ${v}`)
    .join(" "),
  fix: 'Send {"site_id": 1, "full_name": "Ana Silva", "expected_on": "YYYY-MM-DD"}, with email to send them their code.',
});

type RefReads = {
  site: (id: number) => Promise<Site | undefined>;
  type: (id: number) => Promise<VisitorType | undefined>;
  person: (id: number) => Promise<Person | undefined>;
};

export type Refs = { error: ApiError; site?: never; type?: never; host?: never } | { error?: never; site: Site; type: VisitorType | undefined; host: Person | undefined };

type Ref<T> = { error: ApiError; found?: never } | { error?: never; found: T | undefined };

const optionalRef = <T>(given: unknown, read: (id: number) => Promise<T | undefined>, lost: ApiError): Promise<Ref<T>> =>
  isGiven(given) ? read(id(given)).then((found): Ref<T> => (found ? { found } : { error: lost })) : Promise.resolve({ found: undefined });

export const inviteRefs = (io: RefReads, b: Body): Promise<Refs> =>
  io.site(id(b.site_id)).then((read): Refs | Promise<Refs> => {
    const site = current(read);
    if (!site) return { error: missing("site", "Send site_id from GET /api/v1/sites.") };
    return optionalRef(b.type_id, io.type, missing("visitor type", "GET /api/v1/visitor-types lists them.")).then((type): Refs | Promise<Refs> => {
      if (type.error) return { error: type.error };
      return optionalRef(b.host_id, io.person, missing("person", "Send host_id from GET /api/v1/people.")).then((host): Refs => (host.error ? { error: host.error } : { site, type: type.found, host: host.found }));
    });
  });

export const unnamed = (b: Body, fix: string): ApiError | undefined => (b.name === undefined ? { status: 422, code: "NAME_REQUIRED", message: "name is missing.", fix } : undefined);

const finished = (message: string): ApiError => ({ status: 409, code: "ROLL_CALL_FINISHED", message, fix: "Start a new one with POST /api/v1/roll-calls." });

export const alreadyFinished = (rc: RollCallRow) => (rc.ended_at ? finished("This roll call is already finished.") : undefined);

export const markRequest = (rc: RollCallRow, b: Body | undefined, badJson: ApiError): Result<{ visit: number; safe: boolean }> => {
  if (rc.ended_at) return { ok: false, error: finished("This roll call is finished.") };
  if (!b) return { ok: false, error: badJson };
  if (b.safe !== undefined && typeof b.safe !== "boolean") return invalid("SAFE_INVALID", "safe must be true or false.", 'Send {"visit_id": 12, "safe": true}.');
  return { ok: true, value: { visit: id(b.visit_id), safe: b.safe !== false } };
};
