//purity:shell
import { createHmac } from "node:crypto";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { sql } from "./db.js";
import { arrivalsToday, byName, guestInvites, hostSite, liveGuest, mayBeGuest, pastHistory, readyForDay, samplePasses, samples, staffEmail, staffToday, tickDue, TZ, hosts, visitRow, type Known, type Sample } from "./demo-data.js";
import { isTeam } from "./values.js";
import { inTurn } from "./in-turn.js";
import { addDays, inviteCode, localDay, seal, unseal } from "./model.js";
import { seed } from "./seed.js";
import * as store from "./store.js";
import { inngest, type Identity } from "./whisk.js";

export const isDemo = () => process.env.DEMO === "1";

const GUEST = "guest";

export const demoWho = async (c: Context): Promise<Identity | undefined> => {
  const possible = mayBeGuest(isDemo(), c.req.header("x-whisk-audience"));
  if (!possible) return undefined;
  const g = liveGuest(unseal<{ exp: number }>(await store.secret(), getCookie(c, GUEST)), Date.now());
  if (!g) return undefined;
  return { audience: "team", userId: "demo-guest", email: "guest@example.com", name: "Guest", groups: [], roles: ["member", "admin"], requestId: c.req.header("x-whisk-request-id") ?? "" };
};

const cookie = (c: Context, name: string, value: string, days: number) =>
  setCookie(c, name, value, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: days * 86400 });

export const demoRoutes = (app: Hono, landing: (c: Context) => Promise<Response>, kioskCookie: string) => {
  const demo = isDemo();
  if (!demo) return;
  app.get("/", async (c, next) => {
    const guest = await demoWho(c);
    const team = isTeam(c.req.header("x-whisk-audience"));
    return guest || team ? next() : landing(c);
  });
  app.post("/demo/start", async (c) => {
    cookie(c, GUEST, seal(await store.secret(), { exp: Date.now() + 7 * 86400000 }), 7);
    return c.redirect("/", 303);
  });
  app.get("/demo/leave", (c) => {
    deleteCookie(c, GUEST, { path: "/" });
    deleteCookie(c, kioskCookie, { path: "/" });
    return c.redirect("/");
  });
  app.post("/demo/kiosk", async (c) => {
    cookie(c, kioskCookie, kioskToken(await store.secret()), 7);
    return c.redirect("/kiosk", 303);
  });
};

const rng = (seedValue: number) => {
  let a = seedValue >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const ids = async (): Promise<Known> => {
  const [sites, types, people, visitors, inductions] = await Promise.all([
    sql<{ id: number }[]>`select id from sites order by position, id`,
    sql<{ id: number; name: string; induction_ids: number[] }[]>`select id, name, induction_ids from visitor_types`,
    sql<{ id: number; name: string }[]>`select id, name from people`,
    sql<{ id: number; name: string }[]>`select id, name from visitors`,
    sql<{ id: number; title: string; version: number; valid_months: number }[]>`select id, title, version, valid_months from inductions`,
  ]);
  return { sites, types: byName(types), people: byName(people), visitors: byName(visitors), inductions };
};

type Stay = { sample: Sample; site: number; host: string | undefined; inAt: Date; outAt: Date | null; outBy: string | null; token: string; source: string };

const insertVisit = async (k: Known, v: Stay) => {
  const row = visitRow(k, v.sample, v.site, v.host);
  await sql`insert into visits (site_id, visitor_id, type_id, type_name, host_id, name, company, phone, answers, inductions, source, token, signed_in_at, signed_out_at, signed_out_by, warning)
    values (${row.site}, ${row.visitor}, ${row.type}, ${v.sample.type}, ${row.host}, ${v.sample.name}, ${v.sample.company}, ${v.sample.phone},
      ${sql.json(row.answers as never)}, ${sql.json(row.done as never)}, ${v.source}, ${v.token}, ${v.inAt}, ${v.outAt}, ${v.outBy},
      ${row.warning})
    on conflict (token) do nothing`;
};

const kioskToken = (secret: string) => createHmac("sha256", secret).update("demo-kiosk").digest("base64url");

const sample = async (now: Date) => {
  const day = localDay(now, TZ);
  await sql`update settings set business_name = 'Summit Build Co.', badges = true, admin_email = 'reception@example.com'`;
  const [first] = await sql<{ id: number }[]>`select id from sites order by id limit 1`;
  await sql`update sites set name = 'Downtown office', address = '12 Garden Street, Albany, NY 12207' where id = ${first.id}`;
  await sql`insert into sites (name, address, poster_token, position) values ('Riverside yard', '48 Station Road, Albany, NY 12205', ${store.token(9)}, 1)`;
  const siteIds = (await sql<{ id: number }[]>`select id from sites order by position, id`).map((r) => r.id);
  await sql`insert into kiosks (site_id, name, token_hash, paired_at) values (${siteIds[0]}, 'Reception tablet', ${store.hash(kioskToken(await store.secret()))}, now())`;
  await inTurn([...hosts.entries()], ([i, name]) => sql`insert into people (name, email, site_id) values (${name}, ${staffEmail(name)}, ${hostSite(i, siteIds)})`);
  await sql`insert into companies (name, contact_email, insurance_expires, licence_expires) values
    ('Oakwood Plumbing', 'office@example.com', ${addDays(day, 170)}, ${addDays(day, 260)}),
    ('Southern Electrical', 'admin@example.com', ${addDays(day, 9)}, ${addDays(day, 300)}),
    ('Bright Scaffolding', 'hello@example.com', ${addDays(day, -12)}, ${addDays(day, 90)})`;
  const k0 = await ids();
  await inTurn(samples, (s) => sampleVisitor(k0, s, now));
  const k = await ids();
  const r = rng(Number(day.replace(/-/g, "")));
  await inTurn(pastHistory(day, r), (v) => insertVisit(k, { ...v, token: store.token() }));
  await inTurn(guestInvites(k, day), (guest) => store.addInvite(guest, () => inviteCode(Math.random)));
};

const sampleVisitor = async (k: Known, s: Sample, now: Date) => {
  const [c] = await sql<{ id: number }[]>`select id from companies where name = ${s.company}`;
  const [v] = await sql<{ id: number }[]>`insert into visitors (name, phone, company, company_id, created_at, last_visit_at)
    values (${s.name}, ${s.phone}, ${s.company}, ${c?.id ?? null}, ${new Date(now.getTime() - 40 * 86400000)}, ${now}) returning id`;
  const passes = samplePasses(k.inductions, k.types.get(s.type)!.induction_ids, now);
  await inTurn(passes, (p) => sql`insert into passes (visitor_id, induction_id, version, score, signature, passed_at, expires_at)
    values (${v.id}, ${p.induction}, ${p.version}, 100, 'M10 30 C 20 10, 30 50, 40 30 S 60 10, 70 30', ${p.passed}, ${p.expires})`);
};

let lastTick = 0;
export const demoTick = async (now = new Date()) => {
  const due = isDemo() && tickDue(now, lastTick);
  if (!due) return;
  lastTick = now.getTime();
  const day = localDay(now, TZ);
  const k = await ids();
  const ready = readyForDay(k.sites.length, k.visitors.size);
  if (!ready) return;
  await inTurn(staffToday(k, day, now), (p) => sql`insert into visits (site_id, person_id, type_name, name, source, token, signed_in_at)
    values (${p.site}, ${p.person}, 'Staff', ${p.name}, 'kiosk', ${p.token}, ${p.inAt})
    on conflict (token) do nothing`);
  await inTurn(arrivalsToday(k, day, now), (a) => arrive(k, a));
};

const arrive = async (k: Known, a: ReturnType<typeof arrivalsToday>[number]) => {
  await insertVisit(k, { ...a, outAt: null, outBy: null });
  if (a.leftAt) await sql`update visits set signed_out_at = ${a.leftAt}, signed_out_by = 'kiosk' where token = ${a.token} and signed_out_at is null`;
};

export const reset = async (now = new Date()) => {
  await sql`truncate api_keys, messages, roll_call_marks, roll_calls, kiosks, visits, invites, passes, visitors, companies, visitor_types, inductions, people, sites restart identity cascade`;
  await sql`update settings set business_name = 'Reception', accent = '#0f766e', timezone = ${TZ}, photos = false, badges = false, retention_months = 12,
    contractor_policy = 'warn', chat_webhook_url = '', email_from = '', admin_email = '',
    privacy_note = 'We keep your details to know who is on site and to keep everyone safe. They are deleted after 12 months.'`;
  await seed(sql);
  await sample(now);
  lastTick = 0;
  await demoTick(now);
};

export const demoFunctions = () => {
  const demo = isDemo();
  return demo ? [inngest.createFunction({ id: "demo-reset", triggers: [{ cron: "0 3 * * *" }] }, async ({ step }) => step.run("reset", () => reset().then(() => "reset")))] : [];
};
