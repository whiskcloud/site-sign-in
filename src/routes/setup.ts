import { html } from "hono/html";
import { adminRefusal, backLink, flash, notFound, redirect, seeOther, staffRefusal, type Answer, type On, type PageHandler, type PageRequest } from "../answers.js";
import { isColor, localDay, questionProblems, type Company, type Induction, type Site } from "../model.js";
import { when, type Io } from "../ports.js";
import { contentChanged, editedCompany, editedInduction, editedPerson, editedSettings, editedType, inductionQuestions, moveDirection, nextKioskName, pairedCount, settingsErrors, setupUpload, uploadIdFrom, type SetupUpload } from "../setup-rules.js";
import { kioskCookie } from "../signin-flow.js";
import type { Settings } from "../store.js";
import { actor, bool, posInt, text } from "../values.js";
import { inductionPage as inductionPreview } from "../views/kiosk.js";
import { kioskLayout, type Html } from "../views/layout.js";
import * as v from "../views/setup.js";
import type { App } from "../web.js";

const idOf = (req: PageRequest, name = "id") => posInt(req.param(name));

const page = (req: PageRequest, tab: v.Tab, title: string, body: Parameters<typeof v.frame>[2], actions?: Html, status?: 400): Answer => ({
  page: { title, body: v.frame(tab, title, body, flash(req), actions), nav: "setup" },
  status,
});

const posterUrl = (io: Io, site: Site) => `${io.publicUrl()}/s/${site.poster_token}`;

const sitesList: PageHandler = (io, req) =>
  io.store.sites(true).then((sites) =>
    io
      .all(sites.map((s) => io.store.kiosks(s.id).then((found): [number, number] => [s.id, pairedCount(found)])))
      .then((counts) => page(req, "sites", "Sites", v.sitesPage(sites, new Map(counts)))),
  );

const adding =
  (path: string, max: number, add: (io: Io, name: string) => Promise<number>): PageHandler =>
  (io, req) =>
    req.form().then((body) => {
      const name = text(body.name, max);
      return name ? add(io, name).then((id) => seeOther(`${path}/${id}?ok=added`)) : seeOther(path);
    });

const addSite = adding("/setup/sites", 120, (io, name) => io.store.addSite(name, ""));
const addType = adding("/setup/types", 80, (io, name) => io.store.addType(name));
const addInduction = adding("/setup/inductions", 120, (io, name) => io.store.addInduction(name));
const addContractor = adding("/setup/contractors", 120, (io, name) => io.store.addCompany(name));

type Pairing = { code: string };

const pairingShown = (io: Io, pairing: Pairing | undefined) => {
  if (!pairing) return Promise.resolve(undefined);
  const url = `${io.publicUrl()}/kiosk/pair`;
  return io.qr(url).then((qr) => ({ code: pairing.code, url, qr }));
};

const siteView = (io: Io, req: PageRequest, site: Site, pairing?: Pairing) =>
  io.store.settings().then((s) =>
    io.store.kiosks(site.id).then((kiosks) => {
      const now = io.now();
      const url = posterUrl(io, site);
      return io.qr(url).then((posterQr) =>
        pairingShown(io, pairing).then((shown) =>
          page(req, "sites", site.name, v.sitePage({ site, kiosks, tz: s.timezone, now, posterQr, posterUrl: url, pairing: shown }), backLink("/setup/sites", "All sites")),
        ),
      );
    }),
  );

const withSite =
  (next: (io: Io, req: PageRequest, site: Site) => Answer | Promise<Answer>): PageHandler =>
  (io, req) =>
    io.store.site(idOf(req)).then((site) => (site ? next(io, req, site) : notFound("site")));

const sitePage = withSite((io, req, site) => siteView(io, req, site));

const saveSite: PageHandler = (io, req) =>
  req.form().then((body) => {
    const name = text(body.name, 120);
    return when(name, () => io.store.saveSite(idOf(req), name, text(body.address, 200), bool(body.archived))).then(() => seeOther(`/setup/sites/${idOf(req)}?ok=saved`));
  });

const newPoster: PageHandler = (io, req) => io.store.newPoster(idOf(req)).then(() => seeOther(`/setup/sites/${idOf(req)}?ok=poster`));

const poster = withSite((io, _, site) =>
  io.store.settings().then((s) => io.qr(posterUrl(io, site)).then((qr): Answer => ({ page: { title: "Poster", body: v.posterPage({ s, site, qr }), nav: "setup", poster: true } }))),
);

const newKiosk = (io: Io, site: Site) => io.store.kiosks(site.id).then((found) => io.store.addKiosk(site.id, nextKioskName(found)));

const addKiosk = withSite((io, req, site) => newKiosk(io, site).then(({ code }) => siteView(io, req, site, { code })));

const thisDevice = withSite((io, _, site) =>
  newKiosk(io, site)
    .then(({ code }) => io.store.pairKiosk(code))
    .then((cookie) => ({ ...seeOther("/kiosk"), cookies: cookie ? [kioskCookie(cookie)] : [] })),
);

const removeKiosk: PageHandler = (io, req) => io.store.removeKiosk(idOf(req, "kiosk"), idOf(req)).then(() => seeOther(`/setup/sites/${idOf(req)}?ok=removed`));

const typesList: PageHandler = (io, req) =>
  io.store.types(true).then((types) => io.store.inductions(true).then((inductions) => page(req, "types", "Visitor types", v.typesPage(types, inductions))));

const typePage: PageHandler = (io, req) =>
  io.store.type(idOf(req)).then((t) => {
    if (!t) return notFound("visitor type");
    return io.store.inductions().then((inductions) => page(req, "types", t.name, v.typePage(t, inductions), backLink("/setup/types", "All types")));
  });

const saveType: PageHandler = (io, req) =>
  io.store.type(idOf(req)).then((t) => {
    if (!t) return notFound("visitor type");
    return req.form().then((body) =>
      io.store
        .inductions(true)
        .then((inductions) => io.store.saveType(editedType(t, body, inductions)))
        .then(() => seeOther(`/setup/types/${t.id}?ok=saved`)),
    );
  });

const moveType: PageHandler = (io, req) => req.form().then((body) => io.store.moveType(idOf(req), moveDirection(body.by))).then(() => seeOther("/setup/types"));

const inductionsList: PageHandler = (io, req) => io.store.inductions(true).then((all) => page(req, "inductions", "Inductions", v.inductionsPage(all)));

const withInduction =
  (next: (io: Io, req: PageRequest, i: Induction) => Answer | Promise<Answer>): PageHandler =>
  (io, req) =>
    io.store.induction(idOf(req)).then((i) => (i ? next(io, req, i) : notFound("induction")));

const inductionView = withInduction((_, req, i) => page(req, "inductions", i.title, v.inductionPage(i, []), backLink("/setup/inductions", "All inductions")));

const saveInduction = withInduction((io, req, i) =>
  req.form().then((body) => {
    const questions = inductionQuestions(body);
    const next = editedInduction(i, body, questions);
    const problems = questionProblems(questions);
    if (problems.length) return page(req, "inductions", i.title, v.inductionPage(next, problems), undefined, 400);
    return io.store.saveInduction(next, contentChanged(next, i)).then(() => seeOther(`/setup/inductions/${i.id}?ok=saved`));
  }),
);

const previewInduction = withInduction((io, _, i) =>
  io.store.settings().then((s): Answer => {
    const home = `/setup/inductions/${i.id}`;
    const body = inductionPreview({ base: "/setup/preview", ind: i, draft: "", total: 3, at: 1, video: true, homeHref: home });
    return { html: kioskLayout({ s, title: i.title, body, home }) };
  }),
);

const attaching =
  (path: string, attach: (io: Io, id: number, upload: string | null) => PromiseLike<unknown>): PageHandler =>
  (io, req) =>
    req.upload().then((body) =>
      Promise.resolve(attach(io, idOf(req), uploadIdFrom(body.upload_id))).then((): Answer => {
        const scripted = req.header("content-type")?.includes("json");
        return scripted ? { json: { ok: true } } : seeOther(`${path}/${idOf(req)}?ok=saved`);
      }),
    );

const inductionVideo = attaching("/setup/inductions", (io, id, upload) => io.store.setInductionVideo(id, upload));
const certificate = attaching("/setup/contractors", (io, id, upload) => io.store.setCertificate(id, upload));

const startUpload = (io: Io, request: object): Promise<Answer> =>
  io.whiskApi<{ id: string; url: string; fields: Record<string, string> }>("/uploads", request).then(
    (up) => ({ json: up }),
    (err: unknown) => {
      io.log.error({ err: String(err) }, "upload refused");
      return { json: { error: "The upload could not start. Try again." }, status: 502 };
    },
  );

const setupUploadStart: PageHandler = (io, req) => {
  if (io.demo) return { json: { error: "Uploads are off in the demo." }, status: 400 };
  return req.json().then((body) => {
    const upload = setupUpload(body as SetupUpload);
    return upload.ok ? startUpload(io, upload.request) : { json: { error: upload.error }, status: 400 };
  });
};

const peopleList: PageHandler = (io, req) =>
  io.store.people(true).then((people) => io.store.sites().then((sites) => page(req, "people", "Staff", v.peoplePage(people, sites))));

const addPerson: PageHandler = (io, req) =>
  req.form().then((body) => {
    const p = editedPerson(body);
    return when(p.name, () => io.store.addPerson(p.name, p.email, p.site)).then(() => seeOther("/setup/people?ok=added"));
  });

const savePerson: PageHandler = (io, req) =>
  req.form().then((body) => {
    const p = editedPerson(body);
    return when(p.name, () => io.store.savePerson(idOf(req), p.name, p.email, p.site, p.archived)).then(() => seeOther("/setup/people?ok=saved"));
  });

const contractorsList: PageHandler = (io, req) =>
  io.store.settings().then((s) =>
    io.store.companies(true).then((companies) => page(req, "contractors", "Contractors", v.contractorsPage(companies, localDay(io.now(), s.timezone), s.contractor_policy))),
  );

const withCompany =
  (next: (io: Io, req: PageRequest, co: Company) => Answer | Promise<Answer>): PageHandler =>
  (io, req) =>
    io.store.company(idOf(req)).then((co) => (co ? next(io, req, co) : notFound("company")));

const contractorView = withCompany((io, req, co) =>
  io.store
    .settings()
    .then((s) => page(req, "contractors", co.name, v.contractorPage(co, localDay(io.now(), s.timezone)), backLink("/setup/contractors", "All contractors"))),
);

const saveContractor = withCompany((io, req, co) =>
  req
    .form()
    .then((body) => io.store.saveCompany(editedCompany(co, body)))
    .then(() => seeOther(`/setup/contractors/${co.id}?ok=saved`)),
);

const viewCertificate: PageHandler = (io, req) =>
  io.store.company(idOf(req)).then((co) => {
    if (!co?.certificate_upload_id) return notFound("certificate");
    return io.whiskApi<{ url: string }>(`/uploads/${co.certificate_upload_id}`).then((up) => redirect(up.url));
  });

type SettingsOptions = { s?: Settings; errors?: Record<string, string>; newKey?: string; keyError?: string; status?: 400 };

const settingsView = (io: Io, req: PageRequest, opts: SettingsOptions = {}) =>
  io
    .all([opts.s ?? io.store.settings(), io.store.apiKeys().catch((err: unknown) => (io.log.error({ err: String(err) }, "api keys not loaded"), undefined))])
    .then(([s, keys]) => {
      const keysCard = v.apiKeysCard({ keys, base: io.publicUrl(), tz: s.timezone, now: io.now(), newKey: opts.newKey, error: opts.keyError, demo: io.demo });
      return page(req, "settings", "Settings", html`${v.settingsPage(s, opts.errors ?? {}, io.demo)}${keysCard}`, undefined, opts.status);
    });

const settingsPage: PageHandler = (io, req) => settingsView(io, req);

const makeApiKey: PageHandler = (io, req) =>
  req.form().then((body) => {
    const label = text(body.label, 80);
    if (!label) return settingsView(io, req, { keyError: "Give the key a name, like the script or agent that will use it.", status: 400 });
    const key = io.newKey();
    return io.store
      .addApiKey(label, key, actor(req.who))
      .then(() => settingsView(io, req, { newKey: key }))
      .then((answer) => ({ ...answer, headers: { "Cache-Control": "no-store" } }));
  });

const revokeApiKey: PageHandler = (io, req) => io.store.revokeApiKey(idOf(req)).then(() => seeOther("/setup/settings?ok=key_off#api"));

const saveSettings: PageHandler = (io, req) =>
  req.form().then((body) =>
    io.store.settings().then((s) => {
      const next = editedSettings(body, s, io.demo, isColor);
      const errors = settingsErrors(next);
      if (Object.keys(errors).length) return settingsView(io, req, { s: { ...s, ...next }, errors, status: 400 });
      return io.store.saveSettings(next).then(() => seeOther("/setup/settings?ok=saved"));
    }),
  );

const sent: PageHandler = (io, req) =>
  io.store.settings().then((s) => io.store.recentMessages(100).then((messages) => page(req, "sent", "Sent", v.sentPage(messages, s.timezone, io.now()))));

export const setupRoutes = (app: App, on: On) => {
  app.use("/setup", on.guard(staffRefusal), on.guard(adminRefusal));
  app.use("/setup/*", on.guard(staffRefusal), on.guard(adminRefusal));
  app.get("/setup", on.page(() => redirect("/setup/sites")));

  app.get("/setup/sites", on.page(sitesList));
  app.post("/setup/sites", on.page(addSite));
  app.get("/setup/sites/:id", on.page(sitePage));
  app.post("/setup/sites/:id", on.page(saveSite));
  app.post("/setup/sites/:id/new-poster", on.page(newPoster));
  app.get("/setup/sites/:id/poster", on.page(poster));
  app.post("/setup/sites/:id/kiosks", on.page(addKiosk));
  app.post("/setup/sites/:id/this-device", on.page(thisDevice));
  app.post("/setup/sites/:id/kiosks/:kiosk/delete", on.page(removeKiosk));

  app.get("/setup/types", on.page(typesList));
  app.post("/setup/types", on.page(addType));
  app.get("/setup/types/:id", on.page(typePage));
  app.post("/setup/types/:id", on.page(saveType));
  app.post("/setup/types/:id/move", on.page(moveType));

  app.get("/setup/inductions", on.page(inductionsList));
  app.post("/setup/inductions", on.page(addInduction));
  app.get("/setup/inductions/:id", on.page(inductionView));
  app.post("/setup/inductions/:id", on.page(saveInduction));
  app.get("/setup/inductions/:id/preview", on.page(previewInduction));
  app.post("/setup/inductions/:id/video", on.page(inductionVideo));

  app.post("/setup/upload", on.page(setupUploadStart));

  app.get("/setup/people", on.page(peopleList));
  app.post("/setup/people", on.page(addPerson));
  app.post("/setup/people/:id", on.page(savePerson));

  app.get("/setup/contractors", on.page(contractorsList));
  app.post("/setup/contractors", on.page(addContractor));
  app.get("/setup/contractors/:id", on.page(contractorView));
  app.post("/setup/contractors/:id", on.page(saveContractor));
  app.post("/setup/contractors/:id/certificate", on.page(certificate));
  app.get("/setup/contractors/:id/certificate", on.page(viewCertificate));

  app.get("/setup/settings", on.page(settingsPage));
  app.post("/setup/settings/keys", on.page(makeApiKey));
  app.post("/setup/settings/keys/:id/revoke", on.page(revokeApiKey));
  app.post("/setup/settings", on.page(saveSettings));

  app.get("/setup/sent", on.page(sent));
};
