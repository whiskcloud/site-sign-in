//purity:shell
import { Hono, type Context } from "hono";
import * as calls from "./apiCalls.js";
import { apiIndex } from "./api-json.js";
import { io } from "./io.js";
import type * as store from "./store.js";

type Env = { Variables: { key: store.ApiKey } };
export const api = new Hono<Env>();

const send = (c: Context<Env>, reply: calls.Reply) => {
  if (reply.gone) return c.body(null, 204);
  return c.json(reply.json, reply.status);
};

const on = (call: calls.ApiCall) => async (c: Context<Env>) =>
  send(
    c,
    await call(io, { actor: `API key "${c.get("key").label}"`, id: c.req.param("id"), query: (name) => c.req.query(name), body: () => c.req.json().catch(() => undefined) }),
  );

api.get("/", (c) => c.json(apiIndex));

api.use("*", async (c, next) => {
  const key = await calls.authorise(io, { authorization: c.req.header("authorization"), xApiKey: c.req.header("x-api-key"), token: c.req.query("token") });
  if (!key) return send(c, calls.keyRefused);
  c.set("key", key);
  c.header("Cache-Control", "no-store");
  await next();
});

api.get("/sites", on(calls.listSites));
api.get("/visitor-types", on(calls.listTypes));
api.get("/on-site", on(calls.onSite));
api.get("/visits", on(calls.listVisits));
api.get("/visits/:id", on(calls.getVisit));
api.post("/visits", on(calls.createVisit));
api.post("/visits/:id/sign-out", on(calls.signOutVisit));
api.get("/invites", on(calls.listInvites));
api.get("/invites/:id", on(calls.getInvite));
api.post("/invites", on(calls.createInvite));
api.delete("/invites/:id", on(calls.deleteInvite));
api.get("/people", on(calls.listPeople));
api.get("/people/:id", on(calls.getPerson));
api.post("/people", on(calls.createPerson));
api.patch("/people/:id", on(calls.patchPerson));
api.get("/companies", on(calls.listCompanies));
api.get("/companies/:id", on(calls.getCompany));
api.post("/companies", on(calls.createCompany));
api.patch("/companies/:id", on(calls.patchCompany));
api.get("/roll-calls", on(calls.listRollCalls));
api.post("/roll-calls", on(calls.startRollCall));
api.get("/roll-calls/:id", on(calls.getRollCall));
api.post("/roll-calls/:id/marks", on(calls.markRollCall));
api.post("/roll-calls/:id/finish", on(calls.finishRollCall));

api.all("*", (c) => send(c, calls.unknownEndpoint));
