//purity:shell
import type { Context, Hono, Next } from "hono";
import { html } from "hono/html";
import { demoWho, isDemo } from "./demo.js";
import * as store from "./store.js";
import { kioskLayout, layout, type Html, type Section } from "./views/layout.js";
import { icon } from "./views/icons.js";
import { message } from "./views/message.js";
import { isAnonymous, posInt } from "./values.js";
import { canAdmin, canStaff, identity, type Identity } from "./whisk.js";

export type Env = { Variables: { id: Identity } };
export type App = Hono<Env>;
export type C = Context<Env>;

export const identify = async (c: C, next: Next) => {
  c.set("id", (await demoWho(c)) ?? identity((n) => c.req.header(n)));
  await next();
};

export { all, bool, intIn, posInt, text } from "./values.js";
export { message };

export const who = (c: C): Identity => c.get("id") ?? identity((n) => c.req.header(n));
export const actor = (id: Identity) => id.name || id.email || "someone";

export const render = async (c: C, title: string, body: Html, opts: { nav?: Section; status?: 200 | 400 | 403 | 404; poster?: boolean } = {}) => {
  const id = who(c);
  const s = await store.settings();
  return c.html(layout({ s, who: { name: actor(id), email: id.email, admin: canAdmin(id), guest: id.userId === "demo-guest" }, title, nav: opts.nav, body, poster: opts.poster, challenge: isDemo() }), opts.status ?? 200);
};

export const kioskMessage = async (c: C, title: string, text: string, opts: { status?: 400 | 403 | 404; home?: string; phone?: boolean } = {}) =>
  c.html(
    kioskLayout({
      s: await store.settings(),
      title,
      phone: opts.phone,
      home: opts.home,
      body: html`<main class="k-main narrow"><div class="done"><div class="tick out">${icon.alert}</div><h1 class="k-title">${title}</h1><p class="k-sub">${text}</p>
        ${opts.home ? html`<a class="btn primary" href="${opts.home}">Start again</a>` : ""}</div></main>`,
    }),
    opts.status ?? 200,
  );

export const notFound = (c: C, what = "page") => render(c, "Not found", message(`No such ${what}`, "It may have been removed.", { href: "/", label: "Back to reception" }), { status: 404 });

export const staffOnly = async (c: C, next: Next) => {
  const id = who(c);
  const staff = canStaff(id);
  if (staff) return next();
  const anonymous = isAnonymous(id);
  const demo = isDemo();
  if (anonymous) return c.redirect(demo ? "/" : `/.whisk/login?return=${encodeURIComponent(c.req.path)}`);
  return render(c, "Not allowed", message("This part is for staff", "Ask an owner of this business to give you access to this app."), { status: 403 });
};

export const adminOnly = async (c: C, next: Next) => {
  const admin = canAdmin(who(c));
  if (admin) return next();
  return render(c, "Not allowed", message("This part is for admins", "Ask an owner to add you to the reception-admins group."), { status: 403 });
};

const flashes: Record<string, string> = {
  saved: "Saved.",
  added: "Added.",
  deleted: "Deleted.",
  out: "Signed out.",
  in: "Signed in.",
  invited: "Added. Their code is on its way.",
  invited_no_email: "Added. Give them their code.",
  forgotten: "Everything about them is deleted.",
  ended: "Roll call ended.",
  paired: "Kiosk ready.",
  poster: "New poster made. Print it and take the old ones down.",
  removed: "Removed.",
  key_off: "Key turned off. Anything using it stops working now.",
};
export const flash = (c: C) => flashes[c.req.query("ok") ?? ""];

export const idParam = (c: C, name = "id") => {
  return posInt(c.req.param(name));
};
export const form = async (c: C) => (await c.req.parseBody({ all: true })) as Record<string, string | string[] | File>;
