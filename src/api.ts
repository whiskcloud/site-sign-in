//purity:shell
import { Hono, type Context } from "hono";
import {
  companyPatch,
  id,
  inviteError,
  keyFrom,
  keyMissing,
  optionalId,
  pageFrom,
  pageFromRows,
  pageOf,
  personPatch,
  signInVerdict,
  str,
  visitForm,
  type ApiError,
  type Body,
  type Page,
} from "./api-model.js";
import { apiIndex, companyJson, inviteJson, personJson, rollCallView, siteJson, typeJson, visitJson } from "./api-json.js";
import { areDays, asBody, badSafe, inviteFields, inviteValues, isForStaff, isGiven, isUnreadable, lacksName, namesInvite, openOnly, signInRefusal, staffAt, visitType, wrongInvite } from "./api-rules.js";
import { addDays, admit, checkDetails, inductionsDue, inviteCode, inviteProblems, isDay, localDay, phoneKey, tally, type Company, type Site } from "./model.js";
import { samePerson, staffVisit, stillHere } from "./signin-rules.js";
import { arrived, baseUrl, invited, rollCallStarted } from "./notify.js";
import * as store from "./store.js";
import { log } from "./whisk.js";

type Env = { Variables: { key: store.ApiKey } };
type C = Context<Env>;
export const api = new Hono<Env>();

const fail = (c: Context, e: ApiError): Response => c.json({ error: { code: e.code, message: e.message, fix: e.fix } }, e.status);
const notFound = (c: Context, what: string, fix: string): Response => fail(c, { status: 404, code: `${what.toUpperCase().replace(/ /g, "_")}_NOT_FOUND`, message: `No ${what} has that id.`, fix });
const actor = (c: C) => `API key "${c.get("key").label}"`;

const body = async (c: Context): Promise<Body | undefined> => {
  const b = await c.req.json().catch(() => undefined);
  return asBody(b);
};
const badJson: ApiError = { status: 400, code: "BODY_INVALID", message: "The body is not a JSON object.", fix: "Send Content-Type: application/json and a JSON object." };

const paged = <T>(c: Context, run: (p: Page) => Promise<{ items: T[]; limit: number; offset: number; next_offset: number | null }>, name: string, map: (x: T) => unknown): Response | Promise<Response> => {
  const p = pageFrom({ limit: c.req.query("limit"), offset: c.req.query("offset") });
  if (!p.ok) return fail(c, p.error);
  return run(p.value).then((r): Response => c.json({ [name]: r.items.map(map), limit: r.limit, offset: r.offset, next_offset: r.next_offset }));
};

const rollCallJson = async (rc: store.RollCallRow) => {
  const [visits, safe, site] = await Promise.all([store.onSite(rc.site_id), store.marks(rc.id), store.site(rc.site_id)]);
  return rollCallView(rc, visits, safe, site?.name ?? "");
};

const siteView = (s: Site) => siteJson(s, baseUrl());
const visitView = (v: store.VisitRow) => visitJson(v, baseUrl());
const inviteView = (i: store.Invite) => inviteJson(i, baseUrl());

const today = async () => {
  const s = await store.settings();
  return { s, day: localDay(new Date(), s.timezone) };
};

api.get("/", (c) => c.json(apiIndex));

api.use("*", async (c, next) => {
  const raw = keyFrom({ authorization: c.req.header("authorization"), xApiKey: c.req.header("x-api-key"), token: c.req.query("token") });
  const key = raw ? await store.keyFor(raw) : undefined;
  if (!key) return fail(c, keyMissing);
  c.set("key", key);
  c.header("Cache-Control", "no-store");
  await next();
});

api.get("/sites", (c) => paged(c, async (p) => pageOf(await store.sites(c.req.query("archived") === "true"), p), "sites", siteView));

api.get("/visitor-types", (c) => paged(c, async (p) => pageOf(await store.types(c.req.query("archived") === "true"), p), "visitor_types", typeJson));

api.get("/on-site", async (c) => {
  const siteId = optionalId(c.req.query("site_id"));
  const unreadable = isUnreadable(siteId);
  const unknown = unreadable || (siteId ? !(await store.site(siteId)) : false);
  if (unknown) return notFound(c, "site", "GET /api/v1/sites lists them.");
  const p = pageFrom({ limit: c.req.query("limit"), offset: c.req.query("offset") });
  if (!p.ok) return fail(c, p.error);
  const sites = siteId ? [siteId] : (await store.sites()).map((s) => s.id);
  const [visits, open] = await Promise.all([store.onSite(siteId ?? null), Promise.all(sites.map((x) => store.openRollCall(x)))]);
  const page = pageOf(visits, p.value);
  return c.json({
    tally: tally(visits),
    roll_calls: openOnly(open).map((r) => ({ id: r.id, site_id: r.site_id, started_at: r.started_at })),
    visits: page.items.map(visitView),
    limit: page.limit,
    offset: page.offset,
    next_offset: page.next_offset,
  });
});

api.get("/visits", async (c) => {
  const { s, day } = await today();
  const from = c.req.query("from") ?? addDays(day, -30);
  const to = c.req.query("to") ?? day;
  const dated = areDays(from, to);
  if (!dated) return fail(c, { status: 400, code: "DATE_INVALID", message: "from and to must be dates as YYYY-MM-DD.", fix: "Send ?from=2026-10-01&to=2026-10-31, or leave them out for the last 30 days." });
  const site = optionalId(c.req.query("site_id"));
  const unreadable = isUnreadable(site);
  if (unreadable) return notFound(c, "site", "GET /api/v1/sites lists them.");
  const f = { from, to, site: site ?? null, type: str(c.req.query("type"), 80), q: str(c.req.query("q"), 80), tz: s.timezone };
  return paged(c, async (p) => pageFromRows(await store.history(f, p.limit + 1, p.offset), p), "visits", visitView);
});

api.get("/visits/:id", async (c) => {
  const v = await store.visitById(id(c.req.param("id")));
  return v ? c.json({ visit: visitView(v) }) : notFound(c, "visit", "GET /api/v1/visits lists them.");
});

const signStaffIn = async (c: C, b: Body, site: Site) => {
  const p = staffAt(await store.person(id(b.person_id)), site.id);
  if (!p) return notFound(c, "person", "GET /api/v1/people lists staff and their site.");
  const visit = await store.signIn(staffVisit(site.id, p, "staff"), [], null);
  return c.json({ visit: visitView((await store.visitById(visit.id))!) }, 201);
};

api.post("/visits", async (c) => {
  const b = await body(c);
  if (!b) return fail(c, badJson);
  const site = await store.site(id(b.site_id));
  if (!site || site.archived) return notFound(c, "site", "Send site_id from GET /api/v1/sites.");

  const forStaff = isForStaff(b);
  if (forStaff) return signStaffIn(c, b, site);

  const invited = namesInvite(b);
  const inv = invited ? await store.invite(id(b.invite_id)) : undefined;
  const strange = wrongInvite(b, inv, site.id);
  if (strange) return notFound(c, "invite", "GET /api/v1/invites lists them; the invite must be for this site.");
  const t = visitType(await store.types(), b, inv?.type_id);
  if (!t) return notFound(c, "visitor type", "Send type_id from GET /api/v1/visitor-types.");

  const { s, day } = await today();
  const [hosts, inductions, companies] = await Promise.all([store.hostsFor(site.id), store.inductions(true), store.companies()]);
  const checked = checkDetails(t, hosts, visitForm(t, { ...inviteFields(inv), ...b }));
  const d = checked.details;
  const found = await store.findVisitor(phoneKey(d.phone), d.email);
  const known = samePerson(found, d.name) ?? (inv?.visitor_id ? await store.visitor(inv.visitor_id) : undefined);
  const company = t.contractor && d.company ? await store.companyByName(d.company) : undefined;
  const admission = admit(t, company, s.contractor_policy, day, companies.length > 0);
  const due = inductionsDue(t, inductions, known ? await store.passes(known.id) : [], new Date());
  const verdict = signInVerdict(checked, admission, due);
  if (!verdict.ok) return c.json(signInRefusal(verdict.error, checked, due), verdict.error.status);

  const visit = await store.signIn(
    { site_id: site.id, visitor_id: known?.id ?? null, person_id: null, type_id: t.id, type_name: t.name, invite_id: inv?.id ?? null, ...d, inductions: [], photo_upload_id: null, warning: admission.warning, source: "staff" },
    [],
    company?.id ?? null,
  );
  const host = d.host_id ? await store.person(d.host_id) : undefined;
  await arrived(s, { ...d, type_name: t.name, site_name: site.name, warning: admission.warning, visit_id: visit.id }, host).catch((err) => log.error({ err: String(err) }, "host not told"));
  return c.json({ visit: visitView((await store.visitById(visit.id))!) }, 201);
});

api.post("/visits/:id/sign-out", async (c) => {
  const v = await store.visitById(id(c.req.param("id")));
  if (!v) return notFound(c, "visit", "GET /api/v1/on-site lists who is in.");
  const signedOut = v.signed_out_at ? false : await store.signOut(v.id, actor(c));
  if (!signedOut)
    return fail(c, { status: 409, code: "ALREADY_SIGNED_OUT", message: `${v.name} is already signed out.`, fix: "GET /api/v1/on-site lists who is still in." });
  return c.json({ visit: visitView((await store.visitById(v.id))!) });
});

api.get("/invites", async (c) => {
  const { day } = await today();
  const from = c.req.query("from") ?? day;
  const dated = isDay(from);
  if (!dated) return fail(c, { status: 400, code: "DATE_INVALID", message: "from must be a date as YYYY-MM-DD.", fix: "Send ?from=2026-10-01, or leave it out for today on." });
  const site = optionalId(c.req.query("site_id"));
  const unreadable = isUnreadable(site);
  if (unreadable) return notFound(c, "site", "GET /api/v1/sites lists them.");
  return paged(c, async (p) => pageOf(await store.invitesFrom(from, site ?? null), p), "invites", inviteView);
});

api.get("/invites/:id", async (c) => {
  const i = await store.invite(id(c.req.param("id")));
  return i ? c.json({ invite: inviteView(i) }) : notFound(c, "invite", "GET /api/v1/invites lists them.");
});

api.post("/invites", async (c) => {
  const b = await body(c);
  if (!b) return fail(c, badJson);
  const { s, day } = await today();
  const values = inviteValues(b);
  const problems = inviteProblems(values, day);
  const invalid = Object.keys(problems).length;
  if (invalid) return fail(c, inviteError(problems));
  const site = await store.site(id(b.site_id));
  if (!site || site.archived) return notFound(c, "site", "Send site_id from GET /api/v1/sites.");
  const typed = isGiven(b.type_id);
  const type = typed ? await store.type(id(b.type_id)) : undefined;
  if (typed && !type) return notFound(c, "visitor type", "GET /api/v1/visitor-types lists them.");
  const hosted = isGiven(b.host_id);
  const host = hosted ? await store.person(id(b.host_id)) : undefined;
  if (hosted && !host) return notFound(c, "person", "Send host_id from GET /api/v1/people.");
  const newId = await store.addInvite(
    { site_id: site.id, type_id: type?.id ?? null, host_id: host?.id ?? null, name: values.name, email: values.email, company: values.company, expected_on: values.day, created_by: actor(c) },
    () => inviteCode(Math.random),
  );
  const inv = (await store.invite(newId))!;
  if (inv.email) await invited(s, inv);
  return c.json({ invite: inviteView(inv), emailed: !!inv.email }, 201);
});

api.delete("/invites/:id", async (c) => {
  const i = await store.invite(id(c.req.param("id")));
  if (!i) return notFound(c, "invite", "GET /api/v1/invites lists them.");
  await store.deleteInvite(i.id);
  return c.body(null, 204);
});

api.get("/people", (c) => paged(c, async (p) => pageOf(await store.people(c.req.query("archived") === "true"), p), "people", personJson));

api.get("/people/:id", async (c) => {
  const p = await store.person(id(c.req.param("id")));
  return p ? c.json({ person: personJson(p) }) : notFound(c, "person", "GET /api/v1/people lists them.");
});

api.post("/people", async (c) => {
  const b = await body(c);
  if (!b) return fail(c, badJson);
  const unnamed = lacksName(b);
  if (unnamed) return fail(c, { status: 422, code: "NAME_REQUIRED", message: "name is missing.", fix: 'Send {"name": "Mei Chen", "email": "mei@example.com"}.' });
  const r = personPatch(b, (await store.sites()).map((s) => s.id));
  if (!r.ok) return fail(c, r.error);
  const newId = await store.addPerson(r.value.name!, r.value.email ?? "", r.value.site_id ?? null);
  return c.json({ person: personJson((await store.person(newId))!) }, 201);
});

api.patch("/people/:id", async (c) => {
  const p = await store.person(id(c.req.param("id")));
  if (!p) return notFound(c, "person", "GET /api/v1/people lists them.");
  const b = await body(c);
  if (!b) return fail(c, badJson);
  const r = personPatch(b, (await store.sites(true)).map((s) => s.id));
  if (!r.ok) return fail(c, r.error);
  const next = { ...p, ...r.value };
  await store.savePerson(p.id, next.name, next.email, next.site_id, next.archived);
  return c.json({ person: personJson((await store.person(p.id))!) });
});

api.get("/companies", async (c) => {
  const { day } = await today();
  return paged(c, async (p) => pageOf(await store.companies(c.req.query("archived") === "true"), p), "companies", (co: Company) => companyJson(co, day));
});

api.get("/companies/:id", async (c) => {
  const co = await store.company(id(c.req.param("id")));
  return co ? c.json({ company: companyJson(co, (await today()).day) }) : notFound(c, "company", "GET /api/v1/companies lists them.");
});

api.post("/companies", async (c) => {
  const b = await body(c);
  if (!b) return fail(c, badJson);
  const unnamed = lacksName(b);
  if (unnamed) return fail(c, { status: 422, code: "NAME_REQUIRED", message: "name is missing.", fix: 'Send {"name": "Oakwood Plumbing"}.' });
  const r = companyPatch(b);
  if (!r.ok) return fail(c, r.error);
  const co = (await store.company(await store.addCompany(r.value.name!)))!;
  await store.saveCompany({ ...co, ...r.value });
  return c.json({ company: companyJson((await store.company(co.id))!, (await today()).day) }, 201);
});

api.patch("/companies/:id", async (c) => {
  const co = await store.company(id(c.req.param("id")));
  if (!co) return notFound(c, "company", "GET /api/v1/companies lists them.");
  const b = await body(c);
  if (!b) return fail(c, badJson);
  const r = companyPatch(b);
  if (!r.ok) return fail(c, r.error);
  await store.saveCompany({ ...co, ...r.value });
  return c.json({ company: companyJson((await store.company(co.id))!, (await today()).day) });
});

const rollCallFrom = async (c: C) => store.rollCallById(id(c.req.param("id")));
const noRollCall = (c: C) => notFound(c, "roll call", "GET /api/v1/roll-calls lists the open ones.");

api.get("/roll-calls", async (c) => {
  const site = optionalId(c.req.query("site_id"));
  const unreadable = isUnreadable(site);
  if (unreadable) return notFound(c, "site", "GET /api/v1/sites lists them.");
  const ids = site ? [site] : (await store.sites()).map((s) => s.id);
  const open = openOnly(await Promise.all(ids.map((x) => store.openRollCall(x))));
  return paged(c, async (p) => pageOf(await Promise.all(open.map(rollCallJson)), p), "roll_calls", (r) => r);
});

api.post("/roll-calls", async (c) => {
  const b = await body(c);
  if (!b) return fail(c, badJson);
  const site = await store.site(id(b.site_id));
  if (!site) return notFound(c, "site", "Send site_id from GET /api/v1/sites.");
  const existing = await store.openRollCall(site.id);
  const rcId = await store.startRollCall(site.id, actor(c));
  if (!existing) await rollCallStarted(await store.settings(), site.name, actor(c))?.catch(() => undefined);
  return c.json({ roll_call: await rollCallJson((await store.rollCallById(rcId))!), started: !existing }, existing ? 200 : 201);
});

api.get("/roll-calls/:id", async (c) => {
  const rc = await rollCallFrom(c);
  return rc ? c.json({ roll_call: await rollCallJson(rc) }) : noRollCall(c);
});

api.post("/roll-calls/:id/marks", async (c) => {
  const rc = await rollCallFrom(c);
  if (!rc) return noRollCall(c);
  if (rc.ended_at) return fail(c, { status: 409, code: "ROLL_CALL_FINISHED", message: "This roll call is finished.", fix: "Start a new one with POST /api/v1/roll-calls." });
  const b = await body(c);
  if (!b) return fail(c, badJson);
  const unclear = badSafe(b.safe);
  if (unclear) return fail(c, { status: 400, code: "SAFE_INVALID", message: "safe must be true or false.", fix: 'Send {"visit_id": 12, "safe": true}.' });
  const v = await store.visitById(id(b.visit_id));
  const present = stillHere(v, rc.site_id);
  if (!v || !present) return notFound(c, "visit", "Send a visit_id from this roll call's people.");
  await store.mark(rc.id, v.id, b.safe !== false, actor(c));
  return c.json({ roll_call: await rollCallJson(rc) });
});

api.post("/roll-calls/:id/finish", async (c) => {
  const rc = await rollCallFrom(c);
  if (!rc) return noRollCall(c);
  if (rc.ended_at) return fail(c, { status: 409, code: "ROLL_CALL_FINISHED", message: "This roll call is already finished.", fix: "Start a new one with POST /api/v1/roll-calls." });
  await store.endRollCall(rc.id);
  return c.json({ roll_call: await rollCallJson((await store.rollCallById(rc.id))!) });
});

api.all("*", (c) => fail(c, { status: 404, code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints." }));
