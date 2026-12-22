//purity:shell
import { isDemo } from "./demo.js";
import { isPublicUrl } from "./model.js";
import { arrivalMessages, chatOf, emailRequest, errorText, expiringMessage, inviteMessage, unsent, type Arrival, type InviteNotice, type Outgoing } from "./notify-content.js";
import { postJson } from "./outbound.js";
import * as store from "./store.js";
import type { Settings } from "./store.js";
import { enqueue, isPreview, log, queueAvailable, whiskApi } from "./whisk.js";

export const baseUrl = () => (process.env.WHISK_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8080}`).replace(/\/$/, "");

const queue = async (m: Parameters<typeof store.addMessage>[0]) => {
  const id = await store.addMessage(m);
  try {
    const queued = queueAvailable() && !isPreview();
    await (queued ? enqueue("message.send", { message_id: id }, `message-${id}`) : sendNow(id, false));
  } catch (err) {
    log.error({ err: String(err), message_id: id }, "message not queued");
  }
  return id;
};

const post = (m: Outgoing | undefined) => (m ? queue(m) : undefined);

const deliverEmail = async (m: store.Message, s: Settings) => {
  await whiskApi("/email/send", emailRequest(m, s));
};

const deliverChat = async (m: store.Message) => {
  const safe = isPublicUrl(m.to_addr);
  if (!safe) throw new Error("The Slack or Teams address must be an https address.");
  const res = await postJson(m.to_addr, { "content-type": "application/json" }, JSON.stringify({ text: m.text }), 10_000);
  if (!res.ok) throw new Error(`The chat app answered ${res.status}.`);
};

export const sendNow = async (id: number, rethrow = true) => {
  const m = unsent(await store.message(id));
  if (!m) return "done";
  const s = await store.settings();
  const demo = isDemo();
  if (demo) {
    await store.markMessage(id, "demo", "Demo: recorded, not sent.");
    return "demo";
  }
  const deliver = { email: () => deliverEmail(m, s), chat: () => deliverChat(m) };
  try {
    await deliver[m.channel]();
    await store.markMessage(id, "sent");
    return "sent";
  } catch (err) {
    await store.markMessage(id, "failed", errorText(err).slice(0, 500));
    if (rethrow) throw err;
    return "failed";
  }
};

export const arrived = async (s: Settings, v: Arrival, host: { name: string; email: string } | undefined) => {
  await Promise.all(arrivalMessages(s, v, host, baseUrl()).map(post));
};

export const invited = (s: Settings, i: InviteNotice) => post(inviteMessage(s, i, baseUrl()));

export const expiring = (s: Settings, names: string[]) => post(expiringMessage(s, names, baseUrl()));

export const rollCallStarted = (s: Settings, siteName: string, by: string) => post(chatOf(s, "roll-call", `Roll call started at ${siteName} by ${by}.`));
