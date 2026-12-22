import { companyPatch, id, keyFrom, keyMissing, optionalId, pageFrom, pageFromRows, pageOf, personPatch, type ApiError, type Body, type Page } from "./api-model.js";
import { companyJson, inviteJson, personJson, rollCallView, siteJson, typeJson, visitJson } from "./api-json.js";
import { alreadyFinished, apiVisit, asBody, checkVisit, inviteAndType, inviteRefs, inviteRequest, invitesQuery, isForStaff, markRequest, missing, openOnly, refusal, siteUnknown, staffAt, unnamed, visitorFor, visitsQuery, wantsArchived } from "./api-rules.js";
import { readIf } from "./in-turn.js";
import { localDay, tally, type Company, type Site } from "./model.js";
import { when, type Io } from "./ports.js";
import { admitted, current, staffVisit, stillHere } from "./signin-rules.js";
import type { ApiKey, Invite, RollCallRow, VisitRow } from "./store.js";

export type ApiRequest = {
  readonly actor: string;
  readonly id: string | undefined;
  readonly query: (name: string) => string | undefined;
  readonly body: () => Promise<unknown>;
};

export type Reply = { readonly status?: 200 | 201 | ApiError["status"]; readonly json: unknown; readonly gone?: undefined } | { readonly gone: true };

type Answering = Reply | Promise<Reply>;
export type ApiCall = (io: Io, req: ApiRequest) => Answering;

export const refused = (e: ApiError): Reply => ({ status: e.status, json: { error: { code: e.code, message: e.message, fix: e.fix } } });
const json = (value: unknown, status?: 200 | 201): Reply => ({ status, json: value });
const gone: Reply = { gone: true };
const lost = (what: string, fix: string): Reply => refused(missing(what, fix));

const badJson: ApiError = { status: 400, code: "BODY_INVALID", message: "The body is not a JSON object.", fix: "Send Content-Type: application/json and a JSON object." };

export const authorise = (io: Io, headers: Parameters<typeof keyFrom>[0]): Promise<ApiKey | undefined> => readIf(keyFrom(headers), io.store.keyFor);

export const keyRefused = refused(keyMissing);

const bodyOf = (req: ApiRequest) => req.body().then(asBody);
const withBody = (req: ApiRequest, next: (b: Body) => Answering) => bodyOf(req).then((b) => (b ? next(b) : refused(badJson)));

const paged = <T>(req: ApiRequest, run: (p: Page) => PromiseLike<{ items: T[]; limit: number; offset: number; next_offset: number | null }>, name: string, map: (x: T) => unknown): Answering => {
  const p = pageFrom({ limit: req.query("limit"), offset: req.query("offset") });
  if (!p.ok) return refused(p.error);
  return Promise.resolve(run(p.value)).then((r) => json({ [name]: r.items.map(map), limit: r.limit, offset: r.offset, next_offset: r.next_offset }));
};

const rollCallJson = (io: Io, rc: RollCallRow) =>
  io.all([io.store.onSite(rc.site_id), io.store.marks(rc.id), io.store.site(rc.site_id)]).then(([visits, safe, site]) => rollCallView(rc, visits, safe, site?.name ?? ""));

const siteView = (io: Io) => (s: Site) => siteJson(s, io.publicUrl());
const visitView = (io: Io) => (v: VisitRow) => visitJson(v, io.publicUrl());
const inviteView = (io: Io) => (i: Invite) => inviteJson(i, io.publicUrl());

const today = (io: Io) => io.store.settings().then((s) => ({ s, day: localDay(io.now(), s.timezone) }));

export const listSites: ApiCall = (io, req) =>
  paged(req, (p) => io.store.sites(wantsArchived(req.query("archived"))).then((all) => pageOf(all, p)), "sites", siteView(io));

export const listTypes: ApiCall = (io, req) =>
  paged(req, (p) => io.store.types(wantsArchived(req.query("archived"))).then((all) => pageOf(all, p)), "visitor_types", typeJson);

const onSiteAt = (io: Io, siteId: number | null | undefined, p: Page) =>
  Promise.resolve(siteId ? [siteId] : io.store.sites().then((all) => all.map((s) => s.id))).then((sites) =>
    io.all([io.store.onSite(siteId ?? null), io.all(sites.map((x) => io.store.openRollCall(x)))]).then(([visits, open]) => {
      const page = pageOf(visits, p);
      return json({
        tally: tally(visits),
        roll_calls: openOnly(open).map((r) => ({ id: r.id, site_id: r.site_id, started_at: r.started_at })),
        visits: page.items.map(visitView(io)),
        limit: page.limit,
        offset: page.offset,
        next_offset: page.next_offset,
      });
    }),
  );

export const onSite: ApiCall = (io, req) => {
  const siteId = optionalId(req.query("site_id"));
  return siteUnknown(io.store.site, siteId).then((unknown) => {
    if (unknown) return lost("site", "GET /api/v1/sites lists them.");
    const p = pageFrom({ limit: req.query("limit"), offset: req.query("offset") });
    return p.ok ? onSiteAt(io, siteId, p.value) : refused(p.error);
  });
};

export const listVisits: ApiCall = (io, req) =>
  today(io).then(({ s, day }) => {
    const f = visitsQuery({ from: req.query("from"), to: req.query("to"), site: req.query("site_id"), type: req.query("type"), q: req.query("q") }, day, s.timezone);
    if (!f.ok) return refused(f.error);
    return paged(req, (p) => io.store.history(f.value, p.limit + 1, p.offset).then((rows) => pageFromRows(rows, p)), "visits", visitView(io));
  });

export const getVisit: ApiCall = (io, req) =>
  io.store.visitById(id(req.id)).then((v) => (v ? json({ visit: visitView(io)(v) }) : lost("visit", "GET /api/v1/visits lists them.")));

const madeVisit = (io: Io, visitId: number) => io.store.visitById(visitId).then((v) => json({ visit: visitView(io)(v!) }, 201));

const signStaffIn = (io: Io, b: Body, site: Site) =>
  io.store.person(id(b.person_id)).then((found) => {
    const p = staffAt(found, site.id);
    if (!p) return lost("person", "GET /api/v1/people lists staff and their site.");
    return io.store.signIn(staffVisit(site.id, p, "staff"), [], null).then((visit) => madeVisit(io, visit.id));
  });

type Asked = Extract<Awaited<ReturnType<typeof inviteAndType>>, { error?: never }>;

const signVisitorIn = (io: Io, b: Body, site: Site, { t, inv }: Asked) =>
  today(io).then(({ s, day }) =>
    io.all([io.store.hostsFor(site.id), io.store.inductions(true), io.store.companies()]).then(([hosts, inductions, companies]) => {
      const checked = checkVisit(t, hosts, inv, b);
      const d = checked.details;
      return visitorFor(io.store, t, d, inv?.visitor_id).then(({ known, company }) => {
        const admission = admitted(t, company, s, day, companies);
        return readIf(known?.id, io.store.passes).then((held) => {
          const passes = held ?? [];
          const no = refusal({ t, d, checked, admission, inductions, passes, now: io.now() });
          if (no) return { status: no.status, json: no.body };
          return io.store.signIn(apiVisit({ site: site.id, t, inv, known, d, warning: admission.warning }), [], company?.id ?? null).then((visit) =>
            readIf(d.host_id, io.store.person)
              .then((host) =>
                io
                  .arrived(s, { ...d, type_name: t.name, site_name: site.name, warning: admission.warning, visit_id: visit.id }, host)
                  .catch((err: unknown) => io.log.error({ err: String(err) }, "host not told")),
              )
              .then(() => madeVisit(io, visit.id)),
          );
        });
      });
    }),
  );

export const createVisit: ApiCall = (io, req) =>
  withBody(req, (b) =>
    io.store.site(id(b.site_id)).then((found) => {
      const site = current(found);
      if (!site) return lost("site", "Send site_id from GET /api/v1/sites.");
      if (isForStaff(b)) return signStaffIn(io, b, site);
      return inviteAndType(io.store, b, site.id).then((asked) => (asked.t ? signVisitorIn(io, b, site, asked) : refused(asked.error)));
    }),
  );

export const signOutVisit: ApiCall = (io, req) =>
  io.store.visitById(id(req.id)).then((v) => {
    if (!v) return lost("visit", "GET /api/v1/on-site lists who is in.");
    return Promise.resolve(v.signed_out_at ? false : io.store.signOut(v.id, req.actor)).then((signedOut) => {
      if (!signedOut) return refused({ status: 409, code: "ALREADY_SIGNED_OUT", message: `${v.name} is already signed out.`, fix: "GET /api/v1/on-site lists who is still in." });
      return io.store.visitById(v.id).then((after) => json({ visit: visitView(io)(after!) }));
    });
  });

export const listInvites: ApiCall = (io, req) =>
  today(io).then(({ day }) => {
    const q = invitesQuery(req.query("from"), req.query("site_id"), day);
    if (!q.ok) return refused(q.error);
    return paged(req, (p) => io.store.invitesFrom(q.value.from, q.value.site).then((all) => pageOf(all, p)), "invites", inviteView(io));
  });

export const getInvite: ApiCall = (io, req) =>
  io.store.invite(id(req.id)).then((i) => (i ? json({ invite: inviteView(io)(i) }) : lost("invite", "GET /api/v1/invites lists them.")));

export const createInvite: ApiCall = (io, req) =>
  withBody(req, (b) =>
    today(io).then(({ s, day }) => {
      const request = inviteRequest(b, day);
      if (!request.values) return refused(request.error);
      const { values } = request;
      return inviteRefs(io.store, b).then((refs) => {
        if (!refs.site) return refused(refs.error);
        const wanted = { site_id: refs.site.id, type_id: refs.type?.id ?? null, host_id: refs.host?.id ?? null, name: values.name, email: values.email, company: values.company, expected_on: values.day, created_by: req.actor };
        return io.store
          .addInvite(wanted, io.newInviteCode)
          .then((newId) => io.store.invite(newId))
          .then((inv) => when(inv!.email, () => io.invited(s, inv!)).then(() => json({ invite: inviteView(io)(inv!), emailed: !!inv!.email }, 201)));
      });
    }),
  );

export const deleteInvite: ApiCall = (io, req) =>
  io.store.invite(id(req.id)).then((i) => {
    if (!i) return lost("invite", "GET /api/v1/invites lists them.");
    return io.store.deleteInvite(i.id).then(() => gone);
  });

export const listPeople: ApiCall = (io, req) =>
  paged(req, (p) => io.store.people(wantsArchived(req.query("archived"))).then((all) => pageOf(all, p)), "people", personJson);

export const getPerson: ApiCall = (io, req) =>
  io.store.person(id(req.id)).then((p) => (p ? json({ person: personJson(p) }) : lost("person", "GET /api/v1/people lists them.")));

const personAt = (io: Io, personId: number, status?: 201) => io.store.person(personId).then((p) => json({ person: personJson(p!) }, status));

export const createPerson: ApiCall = (io, req) =>
  withBody(req, (b) => {
    const nameless = unnamed(b, 'Send {"name": "Mei Chen", "email": "mei@example.com"}.');
    if (nameless) return refused(nameless);
    return io.store.sites().then((sites) => {
      const r = personPatch(b, sites.map((s) => s.id));
      if (!r.ok) return refused(r.error);
      return io.store.addPerson(r.value.name!, r.value.email ?? "", r.value.site_id ?? null).then((newId) => personAt(io, newId, 201));
    });
  });

export const patchPerson: ApiCall = (io, req) =>
  io.store.person(id(req.id)).then((p) => {
    if (!p) return lost("person", "GET /api/v1/people lists them.");
    return withBody(req, (b) =>
      io.store.sites(true).then((sites) => {
        const r = personPatch(b, sites.map((s) => s.id));
        if (!r.ok) return refused(r.error);
        const next = { ...p, ...r.value };
        return io.store.savePerson(p.id, next.name, next.email, next.site_id, next.archived).then(() => personAt(io, p.id));
      }),
    );
  });

export const listCompanies: ApiCall = (io, req) =>
  today(io).then(({ day }) =>
    paged(req, (p) => io.store.companies(wantsArchived(req.query("archived"))).then((all) => pageOf(all, p)), "companies", (co: Company) => companyJson(co, day)),
  );

export const getCompany: ApiCall = (io, req) =>
  io.store.company(id(req.id)).then((co) => (co ? today(io).then(({ day }) => json({ company: companyJson(co, day) })) : lost("company", "GET /api/v1/companies lists them.")));

const companyAt = (io: Io, companyId: number, status?: 201) =>
  io.store.company(companyId).then((co) => today(io).then(({ day }) => json({ company: companyJson(co!, day) }, status)));

export const createCompany: ApiCall = (io, req) =>
  withBody(req, (b) => {
    const nameless = unnamed(b, 'Send {"name": "Oakwood Plumbing"}.');
    if (nameless) return refused(nameless);
    const r = companyPatch(b);
    if (!r.ok) return refused(r.error);
    return io.store
      .addCompany(r.value.name!)
      .then((newId) => io.store.company(newId))
      .then((co) => io.store.saveCompany({ ...co!, ...r.value }).then(() => companyAt(io, co!.id, 201)));
  });

export const patchCompany: ApiCall = (io, req) =>
  io.store.company(id(req.id)).then((co) => {
    if (!co) return lost("company", "GET /api/v1/companies lists them.");
    return withBody(req, (b) => {
      const r = companyPatch(b);
      if (!r.ok) return refused(r.error);
      return io.store.saveCompany({ ...co, ...r.value }).then(() => companyAt(io, co.id));
    });
  });

const noRollCall = () => lost("roll call", "GET /api/v1/roll-calls lists the open ones.");

const openRollCalls = (io: Io, req: ApiRequest, site: number | null | undefined) =>
  Promise.resolve(site ? [site] : io.store.sites().then((all) => all.map((s) => s.id)))
    .then((ids) => io.all(ids.map((x) => io.store.openRollCall(x))))
    .then((found) => {
      const open = openOnly(found);
      return paged(req, (p) => io.all(open.map((rc) => rollCallJson(io, rc))).then((all) => pageOf(all, p)), "roll_calls", (r) => r);
    });

export const listRollCalls: ApiCall = (io, req) => {
  const site = optionalId(req.query("site_id"));
  if (Number.isNaN(site)) return lost("site", "GET /api/v1/sites lists them.");
  return openRollCalls(io, req, site);
};

const rollCallReply = (io: Io, rcId: number, extra: object = {}, status?: 200 | 201) =>
  io.store.rollCallById(rcId).then((rc) => rollCallJson(io, rc!).then((view) => json({ roll_call: view, ...extra }, status)));

const startAt = (io: Io, req: ApiRequest, site: Site) =>
  io.store.openRollCall(site.id).then((existing) =>
    io.store.startRollCall(site.id, req.actor).then((rcId) =>
      when(!existing, () => io.store.settings().then((s) => io.rollCallStarted(s, site.name, req.actor).catch(() => undefined))).then(() =>
        rollCallReply(io, rcId, { started: !existing }, existing ? 200 : 201),
      ),
    ),
  );

export const startRollCall: ApiCall = (io, req) =>
  withBody(req, (b) => io.store.site(id(b.site_id)).then((site) => (site ? startAt(io, req, site) : lost("site", "Send site_id from GET /api/v1/sites."))));

const withRollCall =
  (next: (io: Io, req: ApiRequest, rc: RollCallRow) => Answering): ApiCall =>
  (io, req) =>
    io.store.rollCallById(id(req.id)).then((rc) => (rc ? next(io, req, rc) : noRollCall()));

export const getRollCall = withRollCall((io, _, rc) => rollCallJson(io, rc).then((view) => json({ roll_call: view })));

export const markRollCall = withRollCall((io, req, rc) =>
  bodyOf(req).then((b) => {
    const request = markRequest(rc, b, badJson);
    if (!request.ok) return refused(request.error);
    return io.store.visitById(request.value.visit).then((found) => {
      const v = stillHere(found, rc.site_id);
      if (!v) return lost("visit", "Send a visit_id from this roll call's people.");
      return io.store
        .mark(rc.id, v.id, request.value.safe, req.actor)
        .then(() => rollCallJson(io, rc))
        .then((view) => json({ roll_call: view }));
    });
  }),
);

export const finishRollCall = withRollCall((io, _, rc) => {
  const done = alreadyFinished(rc);
  if (done) return refused(done);
  return io.store.endRollCall(rc.id).then(() => rollCallReply(io, rc.id));
});

export const unknownEndpoint = refused({ status: 404, code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints." });
