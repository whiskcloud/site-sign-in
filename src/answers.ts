import type { Handler, MiddlewareHandler } from "hono";
import { html } from "hono/html";
import { canAdmin, canStaff, type Identity } from "./identity.js";
import type { Io } from "./ports.js";
import type { Answer as Outcome, Channel, Cookie, Notice } from "./signin-flow.js";
import { frame } from "./signin-flow.js";
import type { Settings } from "./store.js";
import { actor, isAnonymous, loginPath } from "./values.js";
import { kioskLayout, layout, type Html, type Section } from "./views/layout.js";
import { kioskNotice, message } from "./views/message.js";
import type { Env } from "./web.js";

type Not<K extends string> = { readonly [k in K]?: undefined };
type Kinds = "to" | "framed" | "html" | "page" | "json" | "file";
type Only<K extends Kinds, T> = Readonly<T> & Not<Exclude<Kinds, K>>;

export type Page = { readonly title: string; readonly body: Html; readonly nav?: Section; readonly poster?: boolean };
export type Answer = {
  readonly cookies?: readonly Cookie[];
  readonly clear?: readonly string[];
  readonly headers?: Readonly<Record<string, string>>;
} & (
  | Only<"to", { to: string; status?: 303 }>
  | Only<"framed", { framed: (s: Settings) => Html; status?: 200 | 400 | 403 | 404 }>
  | Only<"html", { html: Html; status?: 200 | 400 }>
  | Only<"page", { page: Page; status?: 200 | 400 | 403 | 404 }>
  | Only<"json", { json: object; status?: 400 | 502 }>
  | Only<"file", { file: { body: string; headers: Record<string, string> } }>
);

export const staffLayout = (s: Settings, id: Identity, demo: boolean, p: Page) => {
  const who = { name: actor(id), email: id.email, admin: canAdmin(id), guest: id.userId === "demo-guest" };
  return layout({ s, who, title: p.title, nav: p.nav, body: p.body, poster: p.poster, challenge: demo });
};

export type PageRequest = {
  readonly who: Identity;
  readonly path: string;
  readonly param: (name: string) => string | undefined;
  readonly query: (name: string) => string | undefined;
  readonly header: (name: string) => string | undefined;
  readonly cookie: (name: string) => string | undefined;
  readonly form: () => Promise<Record<string, string | string[] | File>>;
  readonly upload: () => Promise<Record<string, unknown>>;
  readonly json: () => Promise<unknown>;
};

export type PageHandler = (io: Io, req: PageRequest) => Answer | Promise<Answer>;
export type Guard = (io: Io, req: PageRequest) => Answer | undefined;
export type On = {
  readonly page: (handler: PageHandler) => Handler<Env>;
  readonly guard: (check: Guard) => MiddlewareHandler<Env>;
};

export const redirect = (to: string): Answer => ({ to });
export const seeOther = (to: string): Answer => ({ to, status: 303 });

export const notFound = (what = "page"): Answer => ({
  page: { title: "Not found", body: message(`No such ${what}`, "It may have been removed.", { href: "/", label: "Back to reception" }) },
  status: 404,
});

export const staffRefusal: Guard = (io, req) => {
  if (canStaff(req.who)) return undefined;
  if (isAnonymous(req.who)) return redirect(loginPath(io.demo, req.path));
  return { page: { title: "Not allowed", body: message("This part is for staff", "Ask an owner of this business to give you access to this app.") }, status: 403 };
};

export const adminRefusal: Guard = (_, req) =>
  canAdmin(req.who) ? undefined : { page: { title: "Not allowed", body: message("This part is for admins", "Ask an owner to add you to the reception-admins group.") }, status: 403 };

export const notice = (n: Notice): Answer => ({
  framed: (s) => kioskLayout({ s, title: n.title, phone: n.phone, home: n.home, body: kioskNotice(n.title, n.text, n.home) }),
  status: n.status,
});

export const shown = (ch: Channel, a: Outcome, demo: boolean): Answer => {
  if (a.go) return { to: a.go.to, status: a.go.status, cookies: a.go.cookies };
  if (a.notice) return notice(a.notice);
  return { framed: (s) => kioskLayout(frame(s, ch, a, demo)), status: a.status };
};

const flashes: Readonly<Record<string, string>> = {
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
export const flash = (req: Pick<PageRequest, "query">) => flashes[req.query("ok") ?? ""];
export const backLink = (href: string, label: string) => html`<a class="btn ghost" href="${href}">${label}</a>`;
