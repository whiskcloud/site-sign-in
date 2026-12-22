import assert from "node:assert/strict";
import { test } from "node:test";
import { generateCookie } from "hono/cookie";
import { adminRefusal, staffRefusal, type Answer, type On, type PageRequest } from "../src/answers.ts";
import { finishRollCall, signOutVisit, type Reply } from "../src/apiCalls.ts";
import type { Io } from "../src/ports.ts";
import { setupRoutes } from "../src/routes/setup.ts";
import { signInRoutes } from "../src/routes/signin.ts";
import { cookieOpts } from "../src/signin-rules.ts";

type Run = (io: Io, req: PageRequest) => Promise<Answer>;
const routes = new Map<string, Run>();
const add = (method: string) => (path: string, run: unknown) => void routes.set(`${method} ${path}`, run as Run);
const app = { get: add("GET"), post: add("POST"), use: () => {} };
const on = { page: (handler: unknown) => handler, guard: (check: unknown) => check } as On;
signInRoutes(app as never, on);
setupRoutes(app as never, on);

const site = { id: 1, name: "Main", address: "", poster_token: "p", position: 0, archived: false };
const fakeIo = (store: object, rest: object = {}) =>
  ({ store, demo: false, demoTick: () => Promise.resolve(), publicUrl: () => "http://x", qr: () => Promise.resolve(""), now: () => new Date(0), ...rest }) as unknown as Io;
const request = (rest: object = {}) =>
  ({ who: { audience: "anonymous", groups: [], roles: [], requestId: "" }, path: "/setup", param: () => "1", query: () => undefined, cookie: () => undefined, ...rest }) as unknown as PageRequest;

test("a kiosk cookie lasts as long as a cookie may, and opening the kiosk renews it", async () => {
  const io = fakeIo({
    pairKiosk: async (code: string) => (code === "123456" ? "token" : undefined),
    kioskByCookie: async () => ({ site_id: 1 }),
    site: async () => site,
    settings: async () => ({ timezone: "America/New_York", business_name: "B", accent: "", photos: false }),
    hostsFor: async () => [],
    kiosks: async () => [],
    addKiosk: async () => ({ id: 1, code: "123456" }),
  });
  const paired = await routes.get("POST /kiosk/pair")!(io, request({ form: async () => ({ code: "123 456" }) }));
  const here = await routes.get("POST /setup/sites/:id/this-device")!(io, request());
  const opened = await routes.get("GET /kiosk")!(io, request({ cookie: () => "token" }));
  for (const answer of [paired, here, opened]) {
    assert.deepEqual(answer.cookies, [{ name: "kiosk", value: "token", days: 400 }]);
    assert.doesNotThrow(() => generateCookie("kiosk", "token", cookieOpts(answer.cookies![0].days)));
  }
  const demo = await routes.get("GET /kiosk")!({ ...io, demo: true }, request({ cookie: () => "token" }));
  assert.deepEqual(demo.cookies, []);
});

test("only staff and admins get past the guards", () => {
  const io = fakeIo({});
  const team = (roles: string[]) => request({ who: { audience: "team", groups: [], roles, requestId: "" } });
  assert.equal(staffRefusal(io, request())?.to, "/.whisk/login?return=%2Fsetup");
  assert.equal(staffRefusal(io, request({ who: { audience: "customer", groups: [], roles: ["admin"] } }))?.status, 403);
  assert.equal(staffRefusal(io, team([])), undefined);
  assert.equal(adminRefusal(io, team(["member"]))?.status, 403);
  assert.equal(adminRefusal(io, team(["owner"])), undefined);
});

test("what is already done is not done again", async () => {
  const call = { actor: "API key", id: "1", query: () => undefined, body: async () => undefined };
  const code = (r: Reply) => (r.gone ? undefined : (r.json as { error: { code: string } }).error.code);
  const unused = () => assert.fail("should not write");
  const signedOut = fakeIo({ visitById: async () => ({ id: 1, name: "Ana Silva", signed_out_at: new Date(0) }), signOut: unused });
  assert.equal(code(await signOutVisit(signedOut, call)), "ALREADY_SIGNED_OUT");
  const lostRace = fakeIo({ visitById: async () => ({ id: 1, name: "Ana Silva", signed_out_at: null }), signOut: async () => false });
  assert.equal(code(await signOutVisit(lostRace, call)), "ALREADY_SIGNED_OUT");
  const ended = fakeIo({ rollCallById: async () => ({ id: 1, site_id: 1, ended_at: new Date(0) }), endRollCall: unused });
  assert.equal(code(await finishRollCall(ended, call)), "ROLL_CALL_FINISHED");
});
