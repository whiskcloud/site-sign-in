//purity:shell
import { createHmac } from "node:crypto";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { sql } from "./db.js";
import { expectedGuests, guestType, hasPassed, hostSite, liveGuest, mayBeGuest, pastSource, pastVisit, pastWorkdays, phoneOrKiosk, readyForDay, samples, siteWarning, staffAreIn, staffBoard, staffEmail, staffSite, tickDue, today, TZ, visitsThatDay, hosts, type Sample } from "./demo-data.js";
import { isTeam } from "./values.js";
import { addDays, atLocal, localDay, passExpiry, seal, unseal } from "./model.js";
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
const ids = async () => {
  const [sites, types, people, visitors, inductions] = await Promise.all([
    sql<{ id: number }[]>`select id from sites order by position, id`,
    sql<{ id: number; name: string; induction_ids: number[] }[]>`select id, name, induction_ids from visitor_types`,
    sql<{ id: number; name: string }[]>`select id, name from people`,
    sql<{ id: number; name: string }[]>`select id, name from visitors`,
    sql<{ id: number; title: string; version: number; valid_months: number }[]>`select id, title, version, valid_months from inductions`,
  ]);
  const by = <T extends { name: string }>(xs: T[]) => new Map(xs.map((x) => [x.name, x]));
  return { sites, types: by(types), people: by(people), visitors: by(visitors), inductions };
};

const insertVisit = async (k: Awaited<ReturnType<typeof ids>>, s: Sample, siteIndex: number, hostName: string | undefined, inAt: Date, outAt: Date | null, outBy: string | null, token: string, source: string) => {
  const t = k.types.get(s.type)!;
  const done = k.inductions.filter((i) => t.induction_ids.includes(i.id)).map((i) => ({ induction_id: i.id, title: i.title, version: i.version, score: 100 }));
  const answers = s.work ? [{ label: "What work are you doing today?", answer: s.work }] : [];
  await sql`insert into visits (site_id, visitor_id, type_id, type_name, host_id, name, company, phone, answers, inductions, source, token, signed_in_at, signed_out_at, signed_out_by, warning)
    values (${k.sites[siteIndex].id}, ${k.visitors.get(s.name)!.id}, ${t.id}, ${s.type}, ${hostName ? k.people.get(hostName)!.id : null}, ${s.name}, ${s.company}, ${s.phone},
      ${sql.json(answers as never)}, ${sql.json(done as never)}, ${source}, ${token}, ${inAt}, ${outAt}, ${outBy},
      ${siteWarning(s.company)})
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
  for (const [i, name] of hosts.entries()) {
    await sql`insert into people (name, email, site_id) values (${name}, ${staffEmail(name)}, ${hostSite(i, siteIds)})`;
  }
  await sql`insert into companies (name, contact_email, insurance_expires, licence_expires) values
    ('Oakwood Plumbing', 'office@example.com', ${addDays(day, 170)}, ${addDays(day, 260)}),
    ('Southern Electrical', 'admin@example.com', ${addDays(day, 9)}, ${addDays(day, 300)}),
    ('Bright Scaffolding', 'hello@example.com', ${addDays(day, -12)}, ${addDays(day, 90)})`;
  const k0 = await ids();
  for (const s of samples) {
    const [c] = await sql<{ id: number }[]>`select id from companies where name = ${s.company}`;
    const [v] = await sql<{ id: number }[]>`insert into visitors (name, phone, company, company_id, created_at, last_visit_at)
      values (${s.name}, ${s.phone}, ${s.company}, ${c?.id ?? null}, ${new Date(now.getTime() - 40 * 86400000)}, ${now}) returning id`;
    const t = k0.types.get(s.type)!;
    for (const i of k0.inductions.filter((x) => t.induction_ids.includes(x.id))) {
      const passed = new Date(now.getTime() - 30 * 86400000);
      await sql`insert into passes (visitor_id, induction_id, version, score, signature, passed_at, expires_at)
        values (${v.id}, ${i.id}, ${i.version}, 100, 'M10 30 C 20 10, 30 50, 40 30 S 60 10, 70 30', ${passed}, ${passExpiry(passed, i.valid_months)})`;
    }
  }
  const k = await ids();
  const r = rng(Number(day.replace(/-/g, "")));
  for (const d of pastWorkdays(day)) {
    for (const _ of visitsThatDay(r)) {
      const v = pastVisit(r, d);
      const token = store.token();
      await insertVisit(k, v.sample, v.site, v.host, v.inAt, v.outAt, v.outBy, token, pastSource(r));
    }
  }
  for (const [name, company, inDays, site, host] of expectedGuests) {
    const type = k.types.get(guestType(company))!;
    await store.addInvite(
      { site_id: k.sites[site].id, type_id: type.id, host_id: k.people.get(host)!.id, name, email: "", company, expected_on: addDays(day, inDays), created_by: "reception@example.com" },
      () => String(100000 + Math.floor(Math.random() * 900000)),
    );
  }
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
  const staffAt = atLocal(day, "07:20", TZ);
  const staffIn = staffAreIn(day, staffAt, now);
  if (staffIn) {
    for (const [i, name] of staffBoard.entries()) {
      const p = k.people.get(name);
      if (!p) continue;
      await sql`insert into visits (site_id, person_id, type_name, name, source, token, signed_in_at)
        values (${k.sites[staffSite(i)].id}, ${p.id}, 'Staff', ${name}, 'kiosk', ${`demo-${day}-staff-${i}`}, ${new Date(staffAt.getTime() + i * 7 * 60000)})
        on conflict (token) do nothing`;
    }
  }
  for (const [i, a] of today.entries()) {
    const s = samples.find((x) => x.name === a.who);
    const inAt = atLocal(day, a.at, TZ);
    const arrivedYet = hasPassed(inAt, now);
    const known = s ? k.visitors.get(s.name) : undefined;
    if (!s || !known || !arrivedYet) continue;
    const t = `demo-${day}-${i}`;
    await insertVisit(k, s, a.site, a.host, inAt, null, null, t, phoneOrKiosk(i));
    const outAt = a.leave ? atLocal(day, a.leave, TZ) : undefined;
    const gone = hasPassed(outAt, now);
    if (outAt && gone) await sql`update visits set signed_out_at = ${outAt}, signed_out_by = 'kiosk' where token = ${t} and signed_out_at is null`;
  }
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
