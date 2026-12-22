import assert from "node:assert/strict";
import { test } from "node:test";
import { markRequest } from "../src/api-rules.ts";
import { seal, unseal, type Induction } from "../src/model.ts";
import { attempt, hostAt, signedInAnswer, signingIn, uploadRefusal, type Channel } from "../src/signin-flow.ts";
import type { Draft, Kind } from "../src/signin-rules.ts";

const site = { id: 1, name: "Main", address: "", poster_token: "p", position: 0, archived: false };
const channel = (kind: Kind): Channel => ({ kind, base: "/b", home: "/h", site });
const draft: Draft = { site: 1, type: 1, visitor: null, invite: null, company: null, warning: "", details: { name: "Ana Silva", company: "", phone: "", email: "", host_id: null, answers: [] }, due: [1], passes: [], photo: null, photoDone: true, exp: 1 };

test("who gets which cookie and screen after signing in", () => {
  const cases: [Kind, number | null, string, string[]][] = [
    ["phone", 4, "/b/done/t", ["me", "visit"]],
    ["phone", null, "/b/done/t", ["visit"]],
    ["kiosk", 4, "/b/done/t", []],
    ["desk", 4, "/?ok=in", []],
  ];
  for (const [kind, visitorId, to, names] of cases) {
    const a = signedInAnswer(channel(kind), "secret", { token: "t", visitorId });
    assert.equal(a.go?.to, to);
    assert.deepEqual(a.go?.cookies?.map((c) => c.name), names);
    if (names[0] === "me") assert.deepEqual(unseal("secret", a.go?.cookies?.[0].value), { visitor: 4 });
  }
  assert.notEqual(seal("a", 1), seal("b", 1));
});

test("an induction counts only when passed, agreed and signed", () => {
  const ind: Induction = { id: 1, title: "I", body: "", video_upload_id: null, questions: [{ prompt: "?", choices: ["a", "b"], answer: 1 }], pass_mark: 100, valid_months: 12, version: 2, archived: false };
  const good = { a0: "1", agree: "on", signature: "M10 30 L 20 10 30 50" };
  for (const bad of [{ ...good, a0: "0" }, { ...good, agree: "" }, { ...good, signature: "x" }]) {
    const tried = attempt(draft, ind, bad);
    assert.ok(tried.retry);
    assert.deepEqual(tried.draft.passes, []);
  }
  assert.deepEqual(attempt(draft, ind, good).draft.passes, [{ induction_id: 1, version: 2, score: 100, signature: good.signature }]);
});

test("only an invite link prepares a visit ahead of time", () => {
  const t = { id: 1, name: "Visitor", icon: "", position: 0, ask_company: false, ask_phone: false, ask_email: false, ask_host: false, photo: false, contractor: false, questions: [], induction_ids: [], archived: false };
  const invite = { id: 9 } as NonNullable<Channel["invite"]>;
  for (const [kind, prepare, source] of [["invite", 9, "invite"], ["phone", undefined, "phone"], ["kiosk", undefined, "kiosk"], ["desk", undefined, "staff"]] as const) {
    const s = signingIn({ ch: { ...channel(kind), invite }, d: draft, t, inductions: [], now: new Date(0) });
    assert.equal(s.prepare, prepare);
    assert.equal(s.visit.source, source);
  }
});

test("staff, uploads and roll call marks", () => {
  const p = { id: 1, name: "Mei", email: "", site_id: 2, archived: false };
  assert.equal(hostAt(p, 1), undefined);
  assert.equal(hostAt({ ...p, site_id: null }, 1)?.id, 1);
  assert.equal(hostAt({ ...p, site_id: 1, archived: true }, 1), undefined);
  assert.equal(uploadRefusal(undefined, false), "Start again.");
  assert.equal(uploadRefusal(draft, true), "Photos are off in the demo.");
  assert.equal(uploadRefusal(draft, false), undefined);
  const rc = { id: 1, site_id: 1, started_by: "", started_at: new Date(0), ended_at: null };
  const badJson = { status: 400 as const, code: "BODY_INVALID", message: "", fix: "" };
  const code = (r: ReturnType<typeof markRequest>) => (r.ok ? r.value : r.error.code);
  assert.equal(code(markRequest({ ...rc, ended_at: new Date(1) }, undefined, badJson)), "ROLL_CALL_FINISHED");
  assert.equal(code(markRequest(rc, undefined, badJson)), "BODY_INVALID");
  assert.equal(code(markRequest(rc, { safe: "yes" }, badJson)), "SAFE_INVALID");
  assert.deepEqual(code(markRequest(rc, { visit_id: 3, safe: false }, badJson)), { visit: 3, safe: false });
});
