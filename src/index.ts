//purity:shell
import { serve as nodeServe } from "@hono/node-server";
import { Hono } from "hono";
import { serve as inngestServe } from "inngest/hono";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { api } from "./api.js";
import { sql } from "./db.js";
import { demoRoutes } from "./demo.js";
import { demoLanding } from "./views/demo.js";
import { functions } from "./functions.js";
import { setupRoutes } from "./routes/setup.js";
import { signInRoutes } from "./routes/signin.js";
import { KIOSK_COOKIE } from "./signin-flow.js";
import { staffRoutes } from "./routes/staff.js";
import * as store from "./store.js";
import { kioskLayout } from "./views/layout.js";
import { js } from "./views/scripts.js";
import { css } from "./views/styles.js";
import { notFound } from "./answers.js";
import { identify, on, send, who, type Env } from "./web.js";
import { isProbe, reference, stopDelay, uploadedFile } from "./values.js";
import { devStub, env, inngest, log } from "./whisk.js";

if (process.env.SENTRY_DSN) {
  const Sentry = await import("@sentry/node");
  Sentry.init({ dsn: process.env.SENTRY_DSN, environment: process.env.WHISK_ENV });
}

const app = new Hono<Env>();

app.use("*", identify);
app.use("*", async (c, next) => {
  const probe = isProbe(c.req.method, c.req.query("_probe"));
  return probe ? c.body(null, 204) : next();
});
app.use("*", async (c, next) => {
  const started = Date.now();
  await next();
  const id = who(c);
  log.info({ request_id: id.requestId, method: c.req.method, path: c.req.path, status: c.res.status, audience: id.audience, ms: Date.now() - started }, "request");
});

app.get("/health", async (c) => {
  try {
    await sql`select 1`;
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: String(err) }, 503);
  }
});

app.get("/assets/app.css", (c) => {
  c.header("Cache-Control", "public, max-age=3600");
  return c.body(css, 200, { "content-type": "text/css; charset=utf-8" });
});
app.get("/assets/app.js", (c) => {
  c.header("Cache-Control", "public, max-age=3600");
  return c.body(js, 200, { "content-type": "text/javascript; charset=utf-8" });
});

const fontFiles = Object.fromEntries(
  await Promise.all(
    [
      ["figtree-latin-wght-normal.woff2", "@fontsource-variable/figtree"],
      ["figtree-latin-ext-wght-normal.woff2", "@fontsource-variable/figtree"],
      ["jetbrains-mono-latin-400-normal.woff2", "@fontsource/jetbrains-mono"],
      ["jetbrains-mono-latin-600-normal.woff2", "@fontsource/jetbrains-mono"],
    ].map(async ([file, pkg]) => [file, await readFile(new URL(`../node_modules/${pkg}/files/${file}`, import.meta.url))] as const),
  ),
);
app.get("/assets/fonts/:file", (c) => {
  const font = fontFiles[c.req.param("file")];
  if (!font) return c.notFound();
  c.header("Cache-Control", "public, max-age=31536000, immutable");
  return c.body(new Uint8Array(font), 200, { "content-type": "font/woff2" });
});

const inngestHandler = inngestServe({ client: inngest, functions });
app.on(["GET", "POST", "PUT"], "/.whisk/inngest", (c) => inngestHandler(c));

const stubbed = devStub();
if (stubbed) {
  const dir = "/tmp/visitors-dev-storage";
  await mkdir(dir, { recursive: true });
  const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, "");
  app.post("/.dev/storage/:id", async (c) => {
    const file = uploadedFile((await c.req.parseBody()).file);
    if (!file) return c.text("no file", 400);
    await writeFile(`${dir}/${safe(c.req.param("id"))}`, new Uint8Array(await file.arrayBuffer()));
    return c.body(null, 204);
  });
  app.get("/.whisk/img/:id", async (c) => {
    const data = await readFile(`${dir}/${safe(c.req.param("id"))}`).catch(() => undefined);
    return data ? c.body(new Uint8Array(data), 200, { "content-type": "image/jpeg" }) : c.notFound();
  });
}

app.route("/api/v1", api as never);
app.all("/api/*", (c) => c.json({ error: { code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints." } }, 404));

demoRoutes(app as never, async (c) => c.html(kioskLayout({ s: await store.settings(), title: "Site sign-in", body: demoLanding((await store.settings()).business_name), challenge: true })), KIOSK_COOKIE);
signInRoutes(app, on);
staffRoutes(app, on);
setupRoutes(app, on);

app.notFound((c) => send(c, notFound()));

app.onError(async (err, c) => {
  log.error({ request_id: who(c).requestId, err: err.message, stack: err.stack }, "unhandled error");
  if (process.env.SENTRY_DSN) (await import("@sentry/node")).captureException(err);
  const ref = reference(who(c).requestId);
  return c.html(
    `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Something went wrong</title><body style="font-family:system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1>Something went wrong</h1><p>Try again in a moment. If it keeps happening, quote ${ref}.</p><p><a href="javascript:history.back()">Go back</a></p></body>`,
    500,
  );
});

const server = nodeServe({ fetch: app.fetch, port: Number(env("PORT", "8080")), hostname: "0.0.0.0" }, (info) => log.info({ port: info.port }, "listening"));

const shutdown = () => {
  log.info("shutting down");
  server.close(async () => {
    await sql.end({ timeout: 5 });
    process.exit(0);
  });
  setTimeout(() => process.exit(1), stopDelay(process.env.WHISK_STOP_GRACE)).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
