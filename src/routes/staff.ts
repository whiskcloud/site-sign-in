import { adminRefusal, flash, notFound, seeOther, staffRefusal, type Answer, type On, type PageHandler, type PageRequest } from "../answers.js";
import { canAdmin } from "../identity.js";
import { dayLabel, localDay, rollCall, tally, type Site } from "../model.js";
import { when, type Io } from "../ports.js";
import { canMark, chosenSite, csvQuery, dueToday, expectedStatus, historyRange, invitedFlash, inviteErrors, inviteValues, otherVisits, sitesShown, visitsFile, visitsShown } from "../staff-rules.js";
import type { RollCallRow, Settings, VisitRow } from "../store.js";
import { actor, posInt, text } from "../values.js";
import { expectedPage, onSitePage, rollCallPage, visitPage, visitsPage } from "../views/staff.js";
import type { App } from "../web.js";

const NO_STORE = { "Cache-Control": "no-store" };

const idOf = (req: PageRequest, name = "id") => posInt(req.param(name));

const siteFilter = (io: Io, req: PageRequest) => io.store.sites().then((sites) => ({ sites, site: chosenSite(sites, posInt(req.query("site"))) }));

const onSiteView = (io: Io, req: PageRequest, s: Settings, sites: Site[], site: number | null): Promise<Answer> => {
  const now = io.now();
  const today = localDay(now, s.timezone);
  return io
    .all([io.store.onSite(site), io.store.invitesFrom(today, site), io.all(sitesShown(site, sites).map((id) => io.store.openRollCall(id)))])
    .then(([visits, expected, rollCalls]) => {
      const open = rollCalls.filter((r) => !!r);
      const body = onSitePage({ sites, site, visits, tally: tally(visits), expected: dueToday(expected, today), rollCalls: open, tz: s.timezone, now, flash: flash(req), dayLabel: dayLabel(today) });
      return { page: { title: "On site", body, nav: "onsite" }, headers: NO_STORE };
    });
};

const onSite: PageHandler = (io, req) =>
  io
    .demoTick()
    .catch(() => undefined)
    .then(() => io.all([io.store.settings(), siteFilter(io, req)]))
    .then(([s, { sites, site }]) => onSiteView(io, req, s, sites, site));

const startRollCall = (io: Io, req: PageRequest, site: Site) =>
  io.store.openRollCall(site.id).then((existing) =>
    io.store.startRollCall(site.id, actor(req.who)).then((id) =>
      io.store
        .settings()
        .then((s) => when(!existing, () => io.rollCallStarted(s, site.name, actor(req.who)).catch(() => undefined)))
        .then(() => seeOther(`/rollcall/${id}`)),
    ),
  );

const newRollCall: PageHandler = (io, req) =>
  req.form().then((body) => io.store.site(posInt(body.site)).then((site) => (site ? startRollCall(io, req, site) : seeOther("/"))));

const rollCallView = (io: Io, rc: RollCallRow, site: Site) =>
  io.all([io.store.settings(), io.store.onSite(site.id), io.store.marks(rc.id)]).then(([s, visits, safe]): Answer => {
    const body = rollCallPage({ site, rc, visits, safe, summary: rollCall(visits, safe), tz: s.timezone, now: io.now() });
    return { page: { title: "Roll call", body, nav: "onsite" }, headers: NO_STORE };
  });

const showRollCall: PageHandler = (io, req) =>
  io.store.rollCallById(idOf(req)).then((rc) => {
    if (!rc) return notFound("roll call");
    return io.store.site(rc.site_id).then((site) => (site ? rollCallView(io, rc, site) : notFound("roll call")));
  });

const markSafe: PageHandler = (io, req) => {
  const back = () => seeOther(`/rollcall/${idOf(req)}`);
  return io.store.rollCallById(idOf(req)).then((rc) =>
    io.store.visitById(idOf(req, "visit")).then((v) => {
      const open = canMark(rc, v);
      if (!open) return back();
      return req
        .form()
        .then((body) => io.store.mark(open.rollCall.id, open.visit.id, body.safe === "1", actor(req.who)))
        .then(back);
    }),
  );
};

const endRollCall: PageHandler = (io, req) => io.store.endRollCall(idOf(req)).then(() => seeOther(`/rollcall/${idOf(req)}`));

type Entered = { errors: Record<string, string>; values: Record<string, string> };
const BLANK: Entered = { errors: {}, values: {} };

const expectedView = (io: Io, req: PageRequest, { errors, values }: Entered) =>
  io.store.settings().then((s) => {
    const today = localDay(io.now(), s.timezone);
    return io.all([io.store.invitesFrom(today, null), io.store.sites(), io.store.types(), io.store.people()]).then(([invites, sites, types, hosts]): Answer => {
      const body = expectedPage({ invites, sites, types, hosts, today, tz: s.timezone, flash: flash(req), errors, values, dayLabel, baseUrl: io.publicUrl() });
      return { page: { title: "Expected", body, nav: "expected" }, status: expectedStatus(errors) };
    });
  });

const expected: PageHandler = (io, req) => expectedView(io, req, BLANK);

const addInvite = (io: Io, req: PageRequest, s: Settings, site: Site, values: Record<string, string>) =>
  io.store.type(posInt(values.type)).then((type) =>
    io.store.person(posInt(values.host)).then((host) =>
      io.store
        .addInvite(
          { site_id: site.id, type_id: type?.id ?? null, host_id: host?.id ?? null, name: values.name, email: values.email.toLowerCase(), company: values.company, expected_on: values.day, created_by: actor(req.who) },
          io.newInviteCode,
        )
        .then((id) => tellInvited(io, s, id)),
    ),
  );

const tellInvited = (io: Io, s: Settings, id: number) =>
  io.store.invite(id).then((inv) => when(inv?.email, () => io.invited(s, inv!)).then(() => seeOther(`/expected?ok=${invitedFlash(inv)}`)));

const invite: PageHandler = (io, req) =>
  req.form().then((body) =>
    io.store.settings().then((s) => {
      const today = localDay(io.now(), s.timezone);
      const values = inviteValues(body);
      return io.store.site(posInt(values.site)).then((site) => {
        const errors = inviteErrors(values, today, !!site);
        if (Object.keys(errors).length || !site) return expectedView(io, req, { errors, values });
        return addInvite(io, req, s, site, values);
      });
    }),
  );

const removeInvite: PageHandler = (io, req) => io.store.deleteInvite(idOf(req)).then(() => seeOther("/expected?ok=removed"));

const filterOf = (io: Io, req: PageRequest) =>
  io.store.settings().then((s) => {
    const { from, to } = historyRange(req.query("from") ?? "", req.query("to") ?? "", localDay(io.now(), s.timezone));
    return siteFilter(io, req).then(({ site }) => ({ s, f: { from, to, site, type: text(req.query("type"), 80), q: text(req.query("q"), 80), tz: s.timezone } }));
  });

const history: PageHandler = (io, req) =>
  filterOf(io, req).then(({ s, f }) =>
    io.all([io.store.history(f, 501), io.store.sites(), io.store.types(true)]).then(([visits, sites, types]): Answer => {
      const body = visitsPage({ ...visitsShown(visits), sites, types, f, tz: s.timezone, now: io.now(), csvHref: `/visits.csv?${csvQuery(f)}` });
      return { page: { title: "History", body, nav: "visits" } };
    }),
  );

const historyFile: PageHandler = (io, req) => filterOf(io, req).then(({ f }) => io.store.history(f, 50000).then((visits) => ({ file: visitsFile(visits, f) })));

const past = (io: Io, visitorId: number | null): Promise<[Map<number, string>, VisitRow[]]> =>
  visitorId ? io.all([io.store.signatures(visitorId), io.store.visitsOf(visitorId)]) : Promise.resolve([new Map<number, string>(), []]);

const visit: PageHandler = (io, req) =>
  io.store.visitById(idOf(req)).then((v) => {
    if (!v) return notFound("visit");
    return io.store.settings().then((s) =>
      past(io, v.visitor_id).then(([signatures, others]): Answer => {
        const body = visitPage({ v, tz: s.timezone, now: io.now(), admin: canAdmin(req.who), signatures, others: otherVisits(others), flash: flash(req) });
        return { page: { title: v.name, body, nav: "visits" } };
      }),
    );
  });

const deleteVisit: PageHandler = (io, req) => io.store.deleteVisit(idOf(req)).then(() => seeOther("/visits?ok=deleted"));

const forget: PageHandler = (io, req) => io.store.forget(idOf(req)).then(() => seeOther("/visits?ok=forgotten"));

export const staffRoutes = (app: App, on: On) => {
  ["/", "/rollcall", "/rollcall/*", "/expected", "/expected/*", "/visits", "/visits/*", "/visits.csv", "/visitors/*"].forEach((path) => app.use(path, on.guard(staffRefusal)));

  app.get("/", on.page(onSite));
  app.post("/rollcall", on.page(newRollCall));
  app.get("/rollcall/:id", on.page(showRollCall));
  app.post("/rollcall/:id/mark/:visit", on.page(markSafe));
  app.post("/rollcall/:id/end", on.page(endRollCall));

  app.get("/expected", on.page(expected));
  app.post("/expected", on.page(invite));
  app.post("/expected/:id/delete", on.page(removeInvite));

  app.get("/visits", on.page(history));
  app.get("/visits.csv", on.page(historyFile));
  app.get("/visits/:id", on.page(visit));
  app.post("/visits/:id/delete", on.guard(adminRefusal), on.page(deleteVisit));
  app.post("/visitors/:id/forget", on.guard(adminRefusal), on.page(forget));
};
