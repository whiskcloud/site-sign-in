//purity:shell
import type { Context, Hono, MiddlewareHandler, Next } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { staffLayout, type Answer, type On, type PageRequest } from "./answers.js";
import { demoWho } from "./demo.js";
import { io } from "./io.js";
import { cookieOpts } from "./signin-rules.js";
import * as store from "./store.js";
import { identity, type Identity } from "./whisk.js";

export type Env = { Variables: { id: Identity } };
export type App = Hono<Env>;
export type C = Context<Env>;

export const identify = async (c: C, next: Next) => {
  c.set("id", (await demoWho(c)) ?? identity((n) => c.req.header(n)));
  await next();
};

export const who = (c: C): Identity => c.get("id") ?? identity((n) => c.req.header(n));

export const send = async (c: C, a: Answer) => {
  Object.entries(a.headers ?? {}).forEach(([name, value]) => c.header(name, value));
  a.cookies?.forEach((k) => setCookie(c, k.name, k.value, cookieOpts(k.days)));
  a.clear?.forEach((name) => deleteCookie(c, name, { path: "/" }));
  if (a.to) return c.redirect(a.to, a.status);
  if (a.json) return c.json(a.json, a.status);
  if (a.file) return c.body(a.file.body, 200, a.file.headers);
  const framed = a.framed ?? ((s: store.Settings) => staffLayout(s, who(c), io.demo, a.page!));
  return c.html(a.html ?? framed(await store.settings()), a.status ?? 200);
};

const requestOf = (c: C): PageRequest => ({
  who: who(c),
  path: c.req.path,
  param: (name) => c.req.param(name),
  query: (name) => c.req.query(name),
  header: (name) => c.req.header(name),
  cookie: (name) => getCookie(c, name),
  form: async () => (await c.req.parseBody({ all: true })) as Record<string, string | string[] | File>,
  upload: () => c.req.parseBody(),
  json: () => c.req.json().catch(() => undefined).then((sent) => sent ?? {}),
});

const guard =
  (check: (req: PageRequest) => Answer | undefined): MiddlewareHandler<Env> =>
  async (c, next) => {
    const answer = check(requestOf(c));
    if (answer) return send(c, answer);
    await next();
  };

export const on: On = {
  page: (handler) => async (c: C) => send(c, await handler(io, requestOf(c))),
  guard: (check) => guard((req) => check(io, req)),
};
