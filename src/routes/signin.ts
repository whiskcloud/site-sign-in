import { notice, redirect, seeOther, shown, staffRefusal, type Answer, type Guard, type On, type PageHandler, type PageRequest } from "../answers.js";
import { readIf } from "../in-turn.js";
import { checkDetails, inductionsDue, localDay, phoneKey, unseal, type Details, type Induction, type VisitorType } from "../model.js";
import { when, type Io } from "../ports.js";
import * as flow from "../signin-flow.js";
import { KIOSK_COOKIE, kioskCookie, ME_COOKIE, VISIT_COOKIE, type Channel } from "../signin-flow.js";
import { admitted, carriedInvite, contractorCompany, current, knownVisitor, nextInduction, samePerson, stillHere, type Draft } from "../signin-rules.js";
import type { Invite, Settings } from "../store.js";
import { kioskLayout } from "../views/layout.js";
import { actor, posInt } from "../values.js";
import type { App } from "../web.js";

type Resolved = { ch: Channel; no?: never } | { ch?: never; no: Answer };
type Resolve = (io: Io, req: PageRequest) => Promise<Resolved>;
type ChannelHandler = (io: Io, req: PageRequest, ch: Channel) => Answer | Promise<Answer>;

const show = (io: Io, ch: Channel, a: flow.Answer) => shown(ch, a, io.demo);

const kioskChannel: Resolve = (io, req) =>
  readIf(req.cookie(KIOSK_COOKIE), io.store.kioskByCookie)
    .then((kiosk) => readIf(kiosk?.site_id, io.store.site))
    .then((found) => {
      const site = current(found);
      return site ? { ch: { kind: "kiosk", base: "/kiosk", home: "/kiosk", site } } : { no: redirect("/kiosk/pair") };
    });

const phoneChannel: Resolve = (io, req) =>
  io.store.siteByPoster(req.param("poster") ?? "").then((site) => {
    if (!site) return { no: notice({ title: "This poster is out of date", text: "Ask at reception for the new one.", status: 404, phone: true }) };
    const base = `/s/${site.poster_token}`;
    return { ch: { kind: "phone", base, home: base, site } };
  });

const inviteChannel: Resolve = (io, req) =>
  io.store.inviteByToken(req.param("invite") ?? "").then((invite) =>
    readIf(invite?.site_id, io.store.site).then((site) => {
      if (!invite || !site) return { no: notice({ title: "This link has expired", text: "Ask the person who invited you for a new one.", status: 404, phone: true }) };
      const base = `/i/${invite.token}`;
      return { ch: { kind: "invite", base, home: base, site, invite } };
    }),
  );

const deskChannel: Resolve = (io, req) =>
  io.store.site(posInt(req.param("site"))).then((found) => {
    const site = current(found);
    return site ? { ch: { kind: "desk", base: `/desk/${site.id}`, home: "/", site } } : { no: redirect("/") };
  });

const usableTypes = (io: Io) => io.store.types().then((all) => all.filter((t) => !t.archived));

const readDraft = (io: Io, ch: Channel, body: Record<string, unknown>) =>
  io.store.secret().then((secret) => flow.currentDraft(unseal<Draft>(secret, flow.textValue(body.d)), ch.site.id, io.now().getTime()));

const advance = (io: Io, ch: Channel, d: Draft, retry?: flow.Retry): Promise<Answer> =>
  io.store.settings().then((s) => io.store.type(d.type).then((t) => (t ? stepAfter(io, ch, s, t, d, retry) : show(io, ch, flow.expired(ch)))));

const stepAfter = (io: Io, ch: Channel, s: Settings, t: VisitorType, d: Draft, retry?: flow.Retry) =>
  io.store.secret().then((secret) => {
    const id = nextInduction(d);
    return readIf(id, io.store.induction).then((ind) => {
      const step = flow.afterDraft({ ch, s, t, d, id, ind, secret, retry });
      return step.finish ? finish(io, ch, step.finish) : show(io, ch, step.answer);
    });
  });

const finish = (io: Io, ch: Channel, d: Draft): Promise<Answer> =>
  io
    .all([io.store.settings(), io.store.type(d.type), io.store.inductions(true)])
    .then(([s, t, inductions]) => (t ? record(io, ch, d, s, t, inductions) : show(io, ch, flow.expired(ch))));

const record = (io: Io, ch: Channel, d: Draft, s: Settings, t: VisitorType, inductions: Induction[]) => {
  const signing = flow.signingIn({ ch, d, t, inductions, now: io.now() });
  return io.store.secret().then((secret) => {
    if (signing.prepare)
      return io.store.prepare(signing.prepare, d.visitor, d.details, signing.passes, d.company).then((visitorId) => show(io, ch, flow.preparedAnswer(ch, secret, visitorId)));
    return io.store.signIn(signing.visit, signing.passes, d.company).then((visit) =>
      tellHost(io, s, ch, d, t, visit.id).then(() => show(io, ch, flow.signedInAnswer(ch, secret, visit))),
    );
  });
};

const tellHost = (io: Io, s: Settings, ch: Channel, d: Draft, t: VisitorType, visitId: number) =>
  readIf(d.details.host_id, io.store.person).then((host) =>
    io.arrived(s, flow.arrivalOf(ch, d, t, visitId), host).catch((err: unknown) => io.log.error({ err: String(err) }, "host not told")),
  );

type Given = { t: VisitorType; s: Settings; inductions: Induction[]; details: Details; invite: number | null };

const startDraft = (io: Io, req: PageRequest, ch: Channel, t: VisitorType, body: Record<string, unknown>, invite: number | null) =>
  io.all([io.store.settings(), io.store.hostsFor(ch.site.id), io.store.inductions(true)]).then(([s, hosts, inductions]) => {
    const checked = checkDetails(t, hosts, body);
    if (checked.ok) return admitDraft(io, req, ch, { t, s, inductions, details: checked.details, invite });
    return io.store
      .secret()
      .then((secret) => show(io, ch, flow.detailsRefused({ ch, s, t, hosts, secret, now: io.now().getTime(), details: checked.details, errors: checked.errors, invite })));
  });

const knownHere = (io: Io, req: PageRequest, ch: Channel, details: Details) =>
  io.store.secret().then((secret) => {
    const remembered = flow.rememberedId(ch, unseal<{ visitor: number }>(secret, req.cookie(ME_COOKIE)));
    return io.store
      .findVisitor(phoneKey(details.phone), details.email)
      .then((found) => knownVisitor(io.store.visitor, samePerson(found, details.name), [remembered, ch.invite?.visitor_id]));
  });

const judge = (io: Io, s: Settings, t: VisitorType, companyName: string) =>
  readIf(contractorCompany(t, companyName), io.store.companyByName).then((company) =>
    io.store.companies().then((companies) => ({ company, verdict: admitted(t, company, s, localDay(io.now(), s.timezone), companies) })),
  );

const admitDraft = (io: Io, req: PageRequest, ch: Channel, p: Given): Promise<Answer> =>
  knownHere(io, req, ch, p.details).then((known) =>
    judge(io, p.s, p.t, p.details.company).then(({ company, verdict }) => {
      if (!verdict.allow)
        return readIf(p.details.host_id, io.store.person).then((host) => show(io, ch, flow.turnedAway(ch.home, verdict.warning, host?.name)));
      return readIf(known?.id, io.store.passes).then((held) =>
        advance(io, ch, flow.draftFor({ site: ch.site.id, known, company, warning: verdict.warning, ...p, passes: held ?? [], now: io.now() })),
      );
    }),
  );

const prefill = (io: Io, req: PageRequest, ch: Channel) =>
  io.store.secret().then((secret) => {
    const id = flow.prefillId(ch, unseal<{ visitor: number }>(secret, req.cookie(ME_COOKIE)));
    return readIf(id, io.store.visitor).then((v) => flow.prefillFrom(v, ch.invite));
  });

const openVisitHere = (io: Io, req: PageRequest, ch: Channel) =>
  readIf(req.cookie(VISIT_COOKIE), io.store.visitByToken).then((v) => stillHere(v, ch.site.id));

const inviteHome = (io: Io, ch: Channel, i: Invite, s: Settings, now: Date) => io.store.site(i.site_id).then((site) => show(io, ch, flow.inviteHomeAnswer(ch, i, s, now, site)));

const renewedKiosk = (io: Io, req: PageRequest) => (io.demo ? [] : [kioskCookie(req.cookie(KIOSK_COOKIE)!)]);

const kioskHome = (io: Io, req: PageRequest, ch: Channel, s: Settings, now: Date) =>
  io.store.hostsFor(ch.site.id).then((hosts) =>
    io
      .qr(`${io.publicUrl()}/s/${ch.site.poster_token}`)
      .then((posterQr) => ({ ...show(io, ch, flow.kioskHomeAnswer(ch, s, now, hosts, posterQr)), cookies: renewedKiosk(io, req) })),
  );

const channelHome: ChannelHandler = (io, req, ch) =>
  io.store.settings().then((s) => {
    const now = io.now();
    const homes = {
      invite: () => inviteHome(io, ch, ch.invite!, s, now),
      phone: () => openVisitHere(io, req, ch).then((open) => show(io, ch, flow.phoneHomeAnswer(ch, s, open))),
      desk: () => Promise.resolve(redirect(`${ch.base}/in`)),
      kiosk: () => kioskHome(io, req, ch, s, now),
    };
    return homes[ch.kind]();
  });

const choose: ChannelHandler = (io, req, ch) =>
  usableTypes(io).then((types) => {
    const start = flow.startAnswer(ch, types);
    if (start) return show(io, ch, start);
    return prefill(io, req, ch).then((pre) => show(io, ch, flow.chooseAnswer(ch, types, pre.known)));
  });

const detailsFor = (io: Io, req: PageRequest, ch: Channel, t: VisitorType) =>
  io.all([io.store.settings(), io.store.hostsFor(ch.site.id), prefill(io, req, ch)]).then(([s, hosts, pre]) =>
    io.store.secret().then((secret) => {
      const ticketed = carriedInvite(unseal<{ invite: number; exp: number }>(secret, req.query("t")), io.now().getTime());
      return readIf(ticketed, io.store.invite).then((carried) => show(io, ch, flow.detailsAnswer({ ch, s, t, hosts, pre, carried, secret, now: io.now().getTime() })));
    }),
  );

const chosenType = (io: Io, req: PageRequest) => io.store.type(posInt(req.param("type"))).then(current);

const details: ChannelHandler = (io, req, ch) => chosenType(io, req).then((t) => (t ? detailsFor(io, req, ch, t) : redirect(`${ch.base}/in`)));

const submitDetails: ChannelHandler = (io, req, ch) =>
  chosenType(io, req).then((t) => {
    if (!t) return seeOther(`${ch.base}/in`);
    return req.form().then((body) =>
      io.store.secret().then((secret) => {
        const carried = unseal<{ invite: number; exp: number }>(secret, flow.textValue(body.d));
        return startDraft(io, req, ch, t, body, ch.invite?.id ?? carriedInvite(carried, io.now().getTime()));
      }),
    );
  });

const withDraft =
  (next: (io: Io, ch: Channel, d: Draft, body: Record<string, unknown>) => Answer | Promise<Answer>): ChannelHandler =>
  (io, req, ch) =>
    req.form().then((body) => readDraft(io, ch, body).then((d) => (d ? next(io, ch, d, body) : show(io, ch, flow.expired(ch)))));

const induction = withDraft((io, ch, d, body) =>
  readIf(nextInduction(d), io.store.induction).then((ind) => {
    if (!ind) return advance(io, ch, d);
    const tried = flow.attempt(d, ind, body);
    return advance(io, ch, tried.draft, tried.retry);
  }),
);

const photo = withDraft((io, ch, d, body) => advance(io, ch, flow.withPhoto(d, body)));

const startUpload = (io: Io): Promise<Answer> =>
  io.whiskApi<{ id: string; url: string; fields: Record<string, string> }>("/uploads", { filename: "photo.jpg", content_type: "image/jpeg", max_bytes: 5_000_000 }).then(
    (up) => ({ json: up }),
    (err: unknown) => {
      io.log.error({ err: String(err) }, "photo upload refused");
      return { json: { error: "The photo could not be saved." }, status: 502 };
    },
  );

const upload: ChannelHandler = (io, req, ch) =>
  req.json().then((raw) =>
    readDraft(io, ch, raw as { d?: string }).then((draft) => {
      const refusal = flow.uploadRefusal(draft, io.demo);
      return refusal ? { json: { error: refusal }, status: 400 } : startUpload(io);
    }),
  );

const done: ChannelHandler = (io, req, ch) =>
  io.store.visitByToken(req.param("token") ?? "").then((found) => {
    const v = flow.visitAt(found, ch.site.id);
    if (!v) return redirect(ch.home);
    return io.store.settings().then((s) => show(io, ch, flow.doneAnswer(ch, s, v)));
  });

const signOutPage: ChannelHandler = (io, req, ch) =>
  io.store.settings().then((s) => {
    if (flow.byPhone(ch)) return openVisitHere(io, req, ch).then((open) => show(io, ch, flow.phoneOutAnswer(ch, open)));
    return io.store.onSite(ch.site.id).then((on) => show(io, ch, flow.searchAnswer(ch, s, req.query("q"), on)));
  });

const signOutByPhone: ChannelHandler = (io, req, ch) => {
  if (!flow.byPhone(ch)) return seeOther(`${ch.base}/out`);
  return req.form().then((body) =>
    io.store
      .openVisitByPhone(ch.site.id, phoneKey(flow.textOf(body.phone)))
      .then((v) => when(v, () => io.store.signOut(v!.id, "phone")).then(() => ({ ...show(io, ch, flow.byPhoneAnswer(ch, v)), clear: [VISIT_COOKIE] }))),
  );
};

const signOutOne: ChannelHandler = (io, req, ch) => {
  if (flow.onOwnPhone(ch)) return seeOther(ch.base);
  return io.store.visitById(posInt(req.param("id"))).then((found) => {
    const v = stillHere(found, ch.site.id);
    if (!v) return seeOther(`${ch.base}/out`);
    return io.store.signOut(v.id, flow.signedOutBy(ch, actor(req.who))).then(() => show(io, ch, flow.afterSignOut(ch, v)));
  });
};

const leave: ChannelHandler = (io, req, ch) =>
  openVisitHere(io, req, ch).then((open) =>
    when(open, () => io.store.signOut(open!.id, "phone")).then(() => ({ ...show(io, ch, flow.leftAnswer(ch, open)), clear: [VISIT_COOKIE] })),
  );

const askCode: ChannelHandler = (io, _, ch) => show(io, ch, flow.codeScreen(ch, ""));

const todaysInvite = (io: Io, ch: Channel, code: string, complete: boolean) =>
  io.store.settings().then((s) => (complete ? io.store.inviteByCode(code, ch.site.id, localDay(io.now(), s.timezone)) : undefined));

const enterCode: ChannelHandler = (io, req, ch) =>
  req.form().then((body) => {
    const { code, complete } = flow.sixDigits(body.code);
    return todaysInvite(io, ch, code, complete).then((inv) => {
      if (!inv) return show(io, ch, flow.codeRefused(ch, code));
      return usableTypes(io).then((types) => io.store.secret().then((secret) => show(io, ch, flow.codeAccepted(ch, types, inv, secret, io.now().getTime()))));
    });
  });

const staffBoard: ChannelHandler = (io, _, ch) =>
  io.all([io.store.hostsFor(ch.site.id), io.store.staffOnSite(ch.site.id)]).then(([people, on]) => show(io, ch, flow.staffBoardAnswer(ch, people, on)));

const staffTap: ChannelHandler = (io, req, ch) =>
  io.store.person(posInt(req.param("person"))).then((found) => {
    const p = flow.hostAt(found, ch.site.id);
    if (!p) return seeOther(`${ch.base}/staff`);
    return io.store.staffOnSite(ch.site.id).then((on) => {
      const step = flow.staffStep(ch, p, on);
      const tapped = step.signOut ? io.store.signOut(step.signOut, "kiosk") : io.store.signIn(step.signIn, [], null);
      return Promise.resolve<unknown>(tapped).then(() => show(io, ch, step.answer));
    });
  });

const arriveWith = (io: Io, ch: Channel, i: Invite, s: Settings, here: NonNullable<ReturnType<typeof flow.arriving>>, inductions: Induction[]) => {
  const { v, t } = here;
  return io.store.passes(v.id).then((passes) => {
    if (inductionsDue(t, inductions, passes, io.now()).length) return seeOther(`${ch.base}/in`);
    return judge(io, s, t, v.company).then(({ company, verdict }) => {
      if (!verdict.allow) return show(io, ch, flow.turnedAway(ch.home, verdict.warning, undefined));
      return finish(io, flow.posterChannelOf(ch), flow.arrivalDraft({ site: ch.site.id, invite: i, t, v, company, warning: verdict.warning, now: io.now().getTime() }));
    });
  });
};

const arrive: ChannelHandler = (io, _, ch) => {
  const ready = flow.readied(ch.invite);
  if (!ready) return seeOther(ch.base);
  const i = ready.invite;
  return io.all([io.store.settings(), io.store.visitor(ready.visitorId), usableTypes(io), io.store.inductions(true)]).then(([s, visitor, types, inductions]) => {
    const here = flow.arriving({ invite: i, visitor, types, s, now: io.now() });
    return here ? arriveWith(io, ch, i, s, here, inductions) : seeOther(ch.base);
  });
};

const pairView = (io: Io, error?: string, status?: 400) => io.store.settings().then((s): Answer => ({ html: kioskLayout(flow.pairScreen(s, error)), status }));

const showPair: PageHandler = (io) => pairView(io);

const pair: PageHandler = (io, req) =>
  req.form().then((body) => {
    const { code, complete } = flow.sixDigits(body.code, Infinity);
    return readIf(complete ? code : undefined, io.store.pairKiosk).then((cookie) =>
      cookie ? { ...seeOther("/kiosk"), cookies: [kioskCookie(cookie)] } : pairView(io, "That code has expired or is wrong. Make a new one.", 400),
    );
  });

const at =
  (resolve: Resolve, handler: ChannelHandler): PageHandler =>
  (io, req) =>
    io
      .demoTick()
      .catch(() => undefined)
      .then(() => resolve(io, req))
      .then((r) => (r.ch ? handler(io, req, r.ch) : r.no));

const mount = (app: App, on: On, prefix: string, resolve: Resolve, guard?: Guard) => {
  if (guard) {
    app.use(prefix, on.guard(guard));
    app.use(`${prefix}/*`, on.guard(guard));
  }
  const page = (handler: ChannelHandler) => on.page(at(resolve, handler));
  app.get(prefix, page(channelHome));
  app.get(`${prefix}/in`, page(choose));
  app.get(`${prefix}/in/:type`, page(details));
  app.post(`${prefix}/in/:type`, page(submitDetails));
  app.post(`${prefix}/induction`, page(induction));
  app.post(`${prefix}/photo`, page(photo));
  app.post(`${prefix}/upload`, page(upload));
  app.get(`${prefix}/done/:token`, page(done));
  app.get(`${prefix}/out`, page(signOutPage));
  app.post(`${prefix}/out`, page(signOutByPhone));
  app.post(`${prefix}/out/:id`, page(signOutOne));
  app.post(`${prefix}/leave`, page(leave));
  app.get(`${prefix}/code`, page(askCode));
  app.post(`${prefix}/code`, page(enterCode));
  app.get(`${prefix}/staff`, page(staffBoard));
  app.post(`${prefix}/staff/:person`, page(staffTap));
  app.post(`${prefix}/arrive`, page(arrive));
};

export const signInRoutes = (app: App, on: On) => {
  app.get("/kiosk/pair", on.page(showPair));
  app.post("/kiosk/pair", on.page(pair));

  mount(app, on, "/kiosk", kioskChannel);
  mount(app, on, "/s/:poster", phoneChannel);
  mount(app, on, "/i/:invite", inviteChannel);
  mount(app, on, "/desk/:site", deskChannel, staffRefusal);
};
