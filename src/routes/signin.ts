//purity:shell
import type { Next } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { html, raw } from "hono/html";
import QRCode from "qrcode";
import { demoTick, isDemo } from "../demo.js";
import { admit, checkDetails, dayLabel, findOnSite, grade, inductionsDue, localDay, phoneKey, seal, shortName, timeOf, unseal, type Details, type Site, type VisitorType } from "../model.js";
import { arrived, baseUrl } from "../notify.js";
import { answersFrom, blockedWarning, carriedInvite, closedTo, completeCode, cookieOpts, currentDraft, emptyDetails, expiringPasses, firstName, labelFor, inviteCodeFrom, inviteDetails, inviteOf, isDesk, isPhone, newDraft, nextInduction, onOwnPhone, passedInductions, photoDue, photoFrom, prefilled, readyToday, rememberedId, remainingInductions, samePerson, digitsOf, sourceOf, stepCount, stillHere, textField, visitorDetails, welcomeWords, withoutInduction, atAnotherSite, expectedToday, failedGrade, signingErrors, soleType, sourceOfStaff, staffless, staffPresence, staffVisit, typeFor, visitOf, detailsBack, maybeText, type Draft, type Kind } from "../signin-rules.js";
import * as store from "../store.js";
import * as k from "../views/kiosk.js";
import { kioskLayout, type Html } from "../views/layout.js";
import { staffOnly, who, actor, form, kioskMessage, type App, type C } from "../web.js";
import { canStaff, devStub, log, whiskApi } from "../whisk.js";

export const KIOSK_COOKIE = "kiosk";
const ME_COOKIE = "me";
const VISIT_COOKIE = "visit";

type Channel = { kind: Kind; base: string; home: string; site: Site; invite?: store.Invite };
type Resolved = { ok: true; ch: Channel } | { ok: false; response: Response };

const page = async (c: C, ch: Channel, title: string, body: Html, opts: { status?: 200 | 400 | 403 | 404; idle?: boolean } = {}) => {
  const phone = onOwnPhone(ch.kind);
  return c.html(
    kioskLayout({ s: await store.settings(), title, site: ch.site.name, body, phone, home: ch.home, challenge: phone || isDemo(), idle: opts.idle ?? ch.kind === "kiosk" }),
    opts.status ?? 200,
  );
};

const qr = async (text: string) => raw(await QRCode.toString(text, { type: "svg", margin: 1, color: { dark: "#1c1b19", light: "#ffffff" } }));

type Resolve = (c: C) => Promise<Resolved>;

const kioskChannel: Resolve = async (c) => {
  const cookie = getCookie(c, KIOSK_COOKIE);
  const kiosk = cookie ? await store.kioskByCookie(cookie) : undefined;
  const site = kiosk ? await store.site(kiosk.site_id) : undefined;
  if (!site || site.archived) return { ok: false, response: c.redirect("/kiosk/pair") };
  return { ok: true, ch: { kind: "kiosk", base: "/kiosk", home: "/kiosk", site } };
};

const phoneChannel: Resolve = async (c) => {
  const site = await store.siteByPoster(c.req.param("poster") ?? "");
  if (!site) return { ok: false, response: await kioskMessage(c, "This poster is out of date", "Ask at reception for the new one.", { status: 404, phone: true }) };
  const base = `/s/${site.poster_token}`;
  return { ok: true, ch: { kind: "phone", base, home: base, site } };
};

const inviteChannel: Resolve = async (c) => {
  const invite = await store.inviteByToken(c.req.param("invite") ?? "");
  const site = invite ? await store.site(invite.site_id) : undefined;
  if (!invite || !site) return { ok: false, response: await kioskMessage(c, "This link has expired", "Ask the person who invited you for a new one.", { status: 404, phone: true }) };
  const base = `/i/${invite.token}`;
  return { ok: true, ch: { kind: "invite", base, home: base, site, invite } };
};

const deskChannel: Resolve = async (c) => {
  const site = await store.site(Number(c.req.param("site")));
  if (!site || site.archived) return { ok: false, response: c.redirect("/") };
  return { ok: true, ch: { kind: "desk", base: `/desk/${site.id}`, home: "/", site } };
};

const usableTypes = async () => (await store.types()).filter((t) => !t.archived);

const readDraft = async (ch: Channel, body: Record<string, unknown>): Promise<Draft | undefined> =>
  currentDraft(unseal<Draft>(await store.secret(), maybeText(body.d)), ch.site.id, Date.now());

const expired = (c: C, ch: Channel) => kioskMessage(c, "Timed out", "", { home: ch.home, phone: ch.kind !== "kiosk" });

const next = async (c: C, ch: Channel, d: Draft, extra?: { answers: (number | null)[]; graded?: ReturnType<typeof grade>; errors?: Record<string, string> }) => {
  const s = await store.settings();
  const t = await store.type(d.type);
  if (!t) return expired(c, ch);
  const secret = await store.secret();
  const remaining = remainingInductions(d);
  const total = stepCount(ch.kind, s, t, d.due.length);
  if (remaining.length) {
    const ind = await store.induction(remaining[0]);
    if (!ind) return finish(c, ch, withoutInduction(d, remaining[0]));
    return page(
      c,
      ch,
      ind.title,
      k.inductionPage({ base: ch.base, ind, draft: seal(secret, d), total, at: 1 + d.passes.length, ...extra, video: true, homeHref: ch.home }),
      { status: extra ? 400 : 200, idle: false },
    );
  }
  const wantsPhoto = photoDue(ch.kind, s, t, d);
  if (wantsPhoto) return page(c, ch, "Photo", k.photoPage({ base: ch.base, draft: seal(secret, d), total, at: total - 2, homeHref: ch.home }), { idle: false });
  return finish(c, ch, d);
};

const finish = async (c: C, ch: Channel, d: Draft): Promise<Response> => {
  const [s, t, inductions] = await Promise.all([store.settings(), store.type(d.type), store.inductions(true)]);
  if (!t) return expired(c, ch);
  const passes = expiringPasses(d.passes, inductions, new Date());
  const secret = await store.secret();
  const preparing = inviteOf(ch);
  if (preparing) {
    const visitorId = await store.prepare(preparing.id, d.visitor, d.details, passes, d.company);
    setCookie(c, ME_COOKIE, seal(secret, { visitor: visitorId }), cookieOpts(365));
    return c.redirect(ch.base, 303);
  }
  const visit = await store.signIn(
    {
      site_id: ch.site.id,
      visitor_id: d.visitor,
      person_id: null,
      type_id: t.id,
      type_name: t.name,
      invite_id: d.invite,
      ...d.details,
      inductions: passedInductions(d.passes, inductions),
      photo_upload_id: d.photo,
      warning: d.warning,
      source: sourceOf(ch.kind),
    },
    passes,
    d.company,
  );
  const host = d.details.host_id ? await store.person(d.details.host_id) : undefined;
  await arrived(s, { ...d.details, type_name: t.name, site_name: ch.site.name, warning: d.warning, visit_id: visit.id }, host).catch((err) => log.error({ err: String(err) }, "host not told"));
  const onPhone = isPhone(ch.kind);
  if (onPhone) {
    if (visit.visitorId) setCookie(c, ME_COOKIE, seal(secret, { visitor: visit.visitorId }), cookieOpts(365));
    setCookie(c, VISIT_COOKIE, visit.token, cookieOpts(1));
  }
  const atDesk = isDesk(ch.kind);
  if (atDesk) return c.redirect("/?ok=in", 303);
  return c.redirect(`${ch.base}/done/${visit.token}`, 303);
};

const startDraft = async (c: C, ch: Channel, t: VisitorType, body: Record<string, unknown>, carried: { invite: number | null }): Promise<Response> => {
  const [s, hosts, inductions] = await Promise.all([store.settings(), store.hostsFor(ch.site.id), store.inductions(true)]);
  const checked = checkDetails(t, hosts, body);
  if (!checked.ok) {
    const secret = await store.secret();
    return page(
      c,
      ch,
      t.name,
      k.detailsForm({ base: ch.base, type: t, hosts, d: checked.details, errors: checked.errors, total: stepCount(ch.kind, s, t, t.induction_ids.length), backTo: `${ch.base}/in`, draft: carried.invite ? seal(secret, { invite: carried.invite, exp: Date.now() + 3600000 }) : undefined }),
      { status: 400 },
    );
  }
  const details = checked.details;
  const fromCookie = unseal<{ visitor: number }>(await store.secret(), getCookie(c, ME_COOKIE))?.visitor;
  const found = await store.findVisitor(phoneKey(details.phone), details.email);
  const remembered = rememberedId(ch.kind, fromCookie);
  const known = samePerson(found, details.name) ?? (remembered ? await store.visitor(remembered) : undefined) ?? (ch.invite?.visitor_id ? await store.visitor(ch.invite.visitor_id) : undefined);
  const company = t.contractor && details.company ? await store.companyByName(details.company) : undefined;
  const today = localDay(new Date(), s.timezone);
  const verdict = admit(t, company, s.contractor_policy, today, (await store.companies()).length > 0);
  if (!verdict.allow) {
    const host = details.host_id ? await store.person(details.host_id) : undefined;
    return page(c, ch, "Please see reception", k.blocked({ home: ch.home, warning: blockedWarning(verdict.warning), hostName: host?.name }));
  }
  const passes = known ? await store.passes(known.id) : [];
  const due = inductionsDue(t, inductions, passes, new Date()).map((i) => i.id);
  const d = newDraft(
    { site: ch.site.id, type: t.id, visitor: known?.id ?? null, invite: carried.invite, company: company?.id ?? null, warning: verdict.warning, details, due },
    Date.now(),
  );
  return next(c, ch, d);
};

const prefill = async (c: C, ch: Channel): Promise<{ d: Details; known?: string }> => {
  const secret = await store.secret();
  const ownPhone = onOwnPhone(ch.kind);
  const fromCookie = ownPhone ? unseal<{ visitor: number }>(secret, getCookie(c, ME_COOKIE))?.visitor : undefined;
  const visitorId = ch.invite?.visitor_id ?? fromCookie;
  const v = visitorId ? await store.visitor(visitorId) : undefined;
  if (v) return { d: visitorDetails(v, ch.invite), known: firstName(v.name) };
  if (ch.invite) return { d: inviteDetails(ch.invite) };
  return { d: emptyDetails() };
};

const inviteHome = async (c: C, ch: Channel, i: store.Invite, s: store.Settings, now: Date) => {
  const site = await store.site(i.site_id);
  return page(c, ch, "Your visit", k.inviteStart({ base: ch.base, name: i.name, day: dayLabel(i.expected_on), site: i.site_name, address: site?.address ?? "", host: i.host_name, ready: !!i.ready_at, today: readyToday(i, now, s.timezone), code: i.code }));
};

const phoneHome = async (c: C, ch: Channel, s: store.Settings) => {
  const open = await openVisitHere(c, ch);
  if (!open) return c.redirect(`${ch.base}/in`);
  const badge = k.badge({ s, name: open.name, company: open.company, type: open.type_name, host: open.host_name ?? undefined, site: ch.site.name, date: dayLabel(localDay(open.signed_in_at, s.timezone)), photo: open.photo_upload_id });
  return page(c, ch, "On site", k.phoneOnSite({ base: ch.base, first: firstName(open.name), since: timeOf(open.signed_in_at, s.timezone), site: ch.site.name, outAction: `${ch.base}/leave`, badge }));
};

const kioskHome = async (c: C, ch: Channel, s: store.Settings, now: Date) => {
  const { hello, clock } = welcomeWords(now, s.timezone);
  const staff = (await store.hostsFor(ch.site.id)).length > 0;
  return page(c, ch, "Welcome", k.welcome({ s, base: ch.base, hello, clock, staff, codes: true, posterQr: await qr(`${baseUrl()}/s/${ch.site.poster_token}`) }), { idle: false });
};

const signOutForm = (base: string) => html`<main class="k-main narrow"><a class="k-back" href="${base}/in">Back</a><h1 class="k-title">Sign out</h1><p class="k-sub">The phone number you signed in with.</p>
          <form class="k-form" method="post" action="${base}/out"><div class="field"><label class="sr" for="f-phone">Phone number</label><input id="f-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel"></div>
          <div class="k-actions"><span></span><button class="btn primary" type="submit">Sign out</button></div></form></main>`;

const mount = (app: App, prefix: string, resolve: Resolve, guard?: (c: C, next: Next) => Promise<Response | void>) => {
  const withChannel =
    (handler: (c: C, ch: Channel) => Promise<Response>) =>
    async (c: C): Promise<Response> => {
      await demoTick().catch(() => undefined);
      const resolved = await resolve(c);
      if (!resolved.ok) return resolved.response;
      return handler(c, resolved.ch);
    };
  if (guard) {
    app.use(prefix, guard);
    app.use(`${prefix}/*`, guard);
  }

  app.get(
    prefix,
    withChannel(async (c, ch) => {
      const s = await store.settings();
      const now = new Date();
      const homes = {
        invite: () => inviteHome(c, ch, ch.invite!, s, now),
        phone: () => phoneHome(c, ch, s),
        desk: async () => c.redirect(`${ch.base}/in`),
        kiosk: () => kioskHome(c, ch, s, now),
      };
      return homes[ch.kind]();
    }),
  );

  app.get(
    `${prefix}/in`,
    withChannel(async (c, ch) => {
      const types = await usableTypes();
      const invited = inviteOf(ch);
      if (invited) {
        const t = typeFor(types, invited.type_id);
        return t ? c.redirect(`${ch.base}/in/${t.id}`) : kioskMessage(c, "Nothing to sign in to yet", "Ask at reception.", { phone: true });
      }
      const sole = soleType(types);
      if (sole) return c.redirect(`${ch.base}/in/${sole.id}`);
      const known = (await prefill(c, ch)).known;
      return page(c, ch, "Sign in", k.chooseType({ base: ch.base, types, home: ch.home, title: known ? `Welcome back, ${known}` : undefined }));
    }),
  );

  app.get(
    `${prefix}/in/:type`,
    withChannel(async (c, ch) => {
      const t = await store.type(Number(c.req.param("type")));
      if (!t || t.archived) return c.redirect(`${ch.base}/in`);
      const [s, hosts, pre] = await Promise.all([store.settings(), store.hostsFor(ch.site.id), prefill(c, ch)]);
      const secret = await store.secret();
      const ticket = unseal<{ invite: number; exp: number }>(secret, c.req.query("t"));
      const ticketed = carriedInvite(ticket, Date.now());
      const carried = ticketed ? await store.invite(ticketed) : undefined;
      const d = prefilled(pre.d, carried, ch.site.id);
      return page(
        c,
        ch,
        t.name,
        k.detailsForm({ base: ch.base, type: t, hosts, d, errors: {}, total: stepCount(ch.kind, s, t, t.induction_ids.length), backTo: detailsBack(ch), welcomeBack: carried ? undefined : pre.known, draft: carried ? seal(secret, { invite: carried.id, exp: Date.now() + 3600000 }) : undefined }),
      );
    }),
  );

  app.post(
    `${prefix}/in/:type`,
    withChannel(async (c, ch) => {
      const t = await store.type(Number(c.req.param("type")));
      if (!t || t.archived) return c.redirect(`${ch.base}/in`, 303);
      const body = await form(c);
      const carried = unseal<{ invite: number; exp: number }>(await store.secret(), maybeText(body.d));
      const invite = ch.invite?.id ?? carriedInvite(carried, Date.now());
      return startDraft(c, ch, t, body, { invite });
    }),
  );

  app.post(
    `${prefix}/induction`,
    withChannel(async (c, ch) => {
      const body = await form(c);
      const d = await readDraft(ch, body);
      if (!d) return expired(c, ch);
      const id = nextInduction(d);
      const ind = id ? await store.induction(id) : undefined;
      if (!ind) return next(c, ch, d);
      const answers = answersFrom(ind.questions.length, body);
      const graded = grade(ind.questions, answers, ind.pass_mark);
      const signature = textField(body.signature);
      const errors = signingErrors(body.agree, signature);
      const retry = !graded.passed || Object.keys(errors).length > 0;
      if (retry) return next(c, ch, d, { answers, graded: failedGrade(graded), errors });
      return next(c, ch, { ...d, passes: [...d.passes, { induction_id: ind.id, version: ind.version, score: graded.score, signature }] });
    }),
  );

  app.post(
    `${prefix}/photo`,
    withChannel(async (c, ch) => {
      const body = await form(c);
      const d = await readDraft(ch, body);
      if (!d) return expired(c, ch);
      return next(c, ch, { ...d, photo: photoFrom(body), photoDone: true });
    }),
  );

  app.post(
    `${prefix}/upload`,
    withChannel(async (c, ch) => {
      const body = (await c.req.json().catch(() => ({}))) as { d?: string };
      const draft = await readDraft(ch, body);
      if (!draft) return c.json({ error: "Start again." }, 400);
      const demo = isDemo();
      if (demo) return c.json({ error: "Photos are off in the demo." }, 400);
      try {
        const up = await whiskApi<{ id: string; url: string; fields: Record<string, string> }>("/uploads", { filename: "photo.jpg", content_type: "image/jpeg", max_bytes: 5_000_000 });
        return c.json(up);
      } catch (err) {
        log.error({ err: String(err) }, "photo upload refused");
        return c.json({ error: "The photo could not be saved." }, 502);
      }
    }),
  );

  app.get(
    `${prefix}/done/:token`,
    withChannel(async (c, ch) => {
      const v = await store.visitByToken(c.req.param("token") ?? "");
      const elsewhere = atAnotherSite(v, ch.site.id);
      if (!v || elsewhere) return c.redirect(ch.home);
      const s = await store.settings();
      const phone = ch.kind === "phone";
      const b = k.badge({ s, name: v.name, company: v.company, type: v.type_name, host: v.host_name ?? undefined, site: ch.site.name, date: dayLabel(localDay(v.signed_in_at, s.timezone)), photo: v.photo_upload_id });
      return page(c, ch, "Signed in", k.signedIn({ home: ch.home, first: firstName(v.name), host: v.host_name ?? undefined, warning: v.warning || undefined, badge: s.badges || phone ? b : undefined, print: s.badges, phone, outAction: phone ? `${ch.base}/leave` : undefined }));
    }),
  );

  app.get(
    `${prefix}/out`,
    withChannel(async (c, ch) => {
      const s = await store.settings();
      const phone = isPhone(ch.kind);
      if (phone) {
        const open = await openVisitHere(c, ch);
        if (open) return c.redirect(ch.base);
        return page(c, ch, "Sign out", signOutForm(ch.base));
      }
      const q = (c.req.query("q") ?? "").slice(0, 60);
      const onSite = staffless(await store.onSite(ch.site.id));
      const results = findOnSite(onSite, q)
        .slice(0, 8)
        .map((v) => ({ id: v.id, label: labelFor(ch.kind, v.name, shortName), company: v.company, since: timeOf(v.signed_in_at, s.timezone) }));
      return page(c, ch, "Sign out", k.signOutSearch({ base: ch.base, home: ch.home, q, results }));
    }),
  );

  app.post(
    `${prefix}/out`,
    withChannel(async (c, ch) => {
      const phone = isPhone(ch.kind);
      if (!phone) return c.redirect(`${ch.base}/out`, 303);
      const body = await form(c);
      const v = await store.openVisitByPhone(ch.site.id, phoneKey(textField(body.phone)));
      if (v) await store.signOut(v.id, "phone");
      deleteCookie(c, VISIT_COOKIE, { path: "/" });
      return v ? page(c, ch, "Signed out", k.goodbye({ home: ch.home, first: firstName(v.name), phone: true })) : kioskMessage(c, "Nobody on site with that number", "Check the number, or sign out at reception.", { home: `${ch.base}/out`, phone: true });
    }),
  );

  app.post(
    `${prefix}/out/:id`,
    withChannel(async (c, ch) => {
      const ownPhone = onOwnPhone(ch.kind);
      if (ownPhone) return c.redirect(ch.base, 303);
      const v = stillHere(await store.visitById(Number(c.req.param("id"))), ch.site.id);
      if (!v) return c.redirect(`${ch.base}/out`, 303);
      const atDesk = isDesk(ch.kind);
      await store.signOut(v.id, atDesk ? actor(who(c)) : "kiosk");
      if (atDesk) return c.redirect("/?ok=out", 303);
      return page(c, ch, "Signed out", k.goodbye({ home: ch.home, first: firstName(v.name), phone: false }));
    }),
  );

  app.post(
    `${prefix}/leave`,
    withChannel(async (c, ch) => {
      const open = await openVisitHere(c, ch);
      if (open) await store.signOut(open.id, "phone");
      deleteCookie(c, VISIT_COOKIE, { path: "/" });
      return page(c, ch, "Signed out", k.goodbye({ home: ch.home, first: open ? firstName(open.name) : "", phone: true }));
    }),
  );

  app.get(
    `${prefix}/code`,
    withChannel(async (c, ch) => page(c, ch, "Your code", k.codeEntry({ base: ch.base, home: ch.home, value: "" }))),
  );
  app.post(
    `${prefix}/code`,
    withChannel(async (c, ch) => {
      const body = await form(c);
      const code = inviteCodeFrom(body.code);
      const s = await store.settings();
      const complete = completeCode(code);
      const inv = complete ? await store.inviteByCode(code, ch.site.id, localDay(new Date(), s.timezone)) : undefined;
      if (!inv) return page(c, ch, "Your code", k.codeEntry({ base: ch.base, home: ch.home, value: code, error: "That code isn't for today at this site." }), { status: 400 });
      const types = await usableTypes();
      const t = typeFor(types, inv.type_id);
      return c.redirect(`${ch.base}/in/${t.id}?t=${seal(await store.secret(), { invite: inv.id, exp: Date.now() + 3600000 })}`, 303);
    }),
  );

  app.get(
    `${prefix}/staff`,
    withChannel(async (c, ch) => {
      const [people, on] = await Promise.all([store.hostsFor(ch.site.id), store.staffOnSite(ch.site.id)]);
      return page(c, ch, "Staff", k.staffBoard({ base: ch.base, home: ch.home, people: staffPresence(people, on) }));
    }),
  );
  app.post(
    `${prefix}/staff/:person`,
    withChannel(async (c, ch) => {
      const p = await store.person(Number(c.req.param("person")));
      const closed = p ? closedTo(p, ch.site.id) : true;
      if (!p || closed) return c.redirect(`${ch.base}/staff`, 303);
      const on = visitOf(await store.staffOnSite(ch.site.id), p.id);
      if (on) await store.signOut(on.visit_id, "kiosk");
      else
        await store.signIn(
          staffVisit(ch.site.id, p, sourceOfStaff(ch.kind)),
          [],
          null,
        );
      return page(c, ch, on ? "Signed out" : "Signed in", on ? k.goodbye({ home: ch.home, first: firstName(p.name), phone: false }) : k.signedIn({ home: ch.home, first: firstName(p.name), print: false, phone: false }));
    }),
  );

  app.post(
    `${prefix}/arrive`,
    withChannel(async (c, ch) => {
      const i = ch.invite;
      if (!i || !i.visitor_id) return c.redirect(ch.base, 303);
      const [s, v, types, inductions] = await Promise.all([store.settings(), store.visitor(i.visitor_id), usableTypes(), store.inductions(true)]);
      const t = typeFor(types, i.type_id);
      const onTheDay = expectedToday(i, new Date(), s.timezone);
      if (!v || !t || !onTheDay) return c.redirect(ch.base, 303);
      const due = inductionsDue(t, inductions, await store.passes(v.id), new Date());
      if (due.length) return c.redirect(`${ch.base}/in`, 303);
      const company = t.contractor && v.company ? await store.companyByName(v.company) : undefined;
      const verdict = admit(t, company, s.contractor_policy, localDay(new Date(), s.timezone), (await store.companies()).length > 0);
      if (!verdict.allow) return page(c, ch, "Please see reception", k.blocked({ home: ch.home, warning: blockedWarning(verdict.warning) }));
      const phoneCh: Channel = { ...ch, kind: "phone", base: `/s/${ch.site.poster_token}`, home: `/s/${ch.site.poster_token}` };
      return finish(c, phoneCh, {
        site: ch.site.id,
        type: t.id,
        visitor: v.id,
        invite: i.id,
        company: company?.id ?? null,
        warning: verdict.warning,
        details: { name: v.name, company: v.company, phone: v.phone, email: v.email, host_id: i.host_id, answers: [] },
        due: [],
        passes: [],
        photo: null,
        photoDone: true,
        exp: Date.now() + 60000,
      });
    }),
  );
};

const openVisitHere = async (c: C, ch: Channel) => {
  const t = getCookie(c, VISIT_COOKIE);
  return stillHere(t ? await store.visitByToken(t) : undefined, ch.site.id);
};

export const signInRoutes = (app: App) => {
  app.get("/kiosk/pair", async (c) =>
    c.html(kioskLayout({ s: await store.settings(), title: "Set up this kiosk", body: k.pairPage({}), home: "/kiosk/pair", challenge: true })),
  );
  app.post("/kiosk/pair", async (c) => {
    const body = await form(c);
    const code = digitsOf(body.code);
    const complete = completeCode(code);
    const cookie = complete ? await store.pairKiosk(code) : undefined;
    if (!cookie) return c.html(kioskLayout({ s: await store.settings(), title: "Set up this kiosk", body: k.pairPage({ error: "That code has expired or is wrong. Make a new one." }), home: "/kiosk/pair", challenge: true }), 400);
    setCookie(c, KIOSK_COOKIE, cookie, cookieOpts(3650));
    return c.redirect("/kiosk", 303);
  });

  mount(app, "/kiosk", kioskChannel);
  mount(app, "/s/:poster", phoneChannel);
  mount(app, "/i/:invite", inviteChannel);
  mount(app, "/desk/:site", deskChannel, async (c, n) => {
    const allowed = canStaff(who(c));
    return allowed ? n() : staffOnly(c, n);
  });
};

export const posterUrl = (site: Site) => `${baseUrl()}/s/${site.poster_token}`;
export { qr };
export const localUploads = devStub;
