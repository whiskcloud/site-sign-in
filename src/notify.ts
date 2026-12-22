//purity:shell
import { isDemo } from "./demo.js";
import { dayLabel, isPublicUrl } from "./model.js";
import { arrivalWords, emailHtml, emailText, errorText, inviteLines, senderOf, unsent, type Arrival, type InviteNotice } from "./notify-content.js";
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

const email = (s: Settings, kind: string, to: string, subject: string, heading: string, lines: string[], button?: { href: string; label: string }, big?: string) =>
  to ? queue({ channel: "email", kind, to_addr: to, subject, html: emailHtml(s, heading, lines, button, big), text: emailText(heading, lines, button, big) }) : undefined;

const chat = (s: Settings, kind: string, text: string) => (s.chat_webhook_url ? queue({ channel: "chat", kind, to_addr: s.chat_webhook_url, subject: "", html: "", text }) : undefined);

const deliverEmail = async (m: store.Message, s: Settings) => {
  await whiskApi("/email/send", { to: m.to_addr, subject: m.subject, html: m.html, text: m.text, from: senderOf(s), reply_to: s.admin_email || undefined });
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
  const words = arrivalWords(v, host);
  await Promise.all([
    host?.email ? email(s, "arrived", host.email, words.subject, words.heading, words.lines, { href: `${baseUrl()}/visits/${v.visit_id}`, label: "See the visit" }) : undefined,
    chat(s, "arrived", words.chat),
  ]);
};

export const invited = (s: Settings, i: InviteNotice) =>
  email(
    s,
    "invite",
    i.email,
    `Your visit to ${s.business_name} on ${dayLabel(i.expected_on)}`,
    `See you on ${dayLabel(i.expected_on)}`,
    inviteLines(i),
    { href: `${baseUrl()}/i/${i.token}`, label: "Get ready for your visit" },
    i.code,
  );

export const expiring = (s: Settings, names: string[]) =>
  s.admin_email && names.length
    ? email(s, "expiring", s.admin_email, "Contractor documents expiring soon", "Contractor documents expiring soon", [`These lapse in the next two weeks: ${names.join(", ")}.`], { href: `${baseUrl()}/setup/contractors`, label: "See contractors" })
    : undefined;

export const rollCallStarted = (s: Settings, siteName: string, by: string) => chat(s, "roll-call", `Roll call started at ${siteName} by ${by}.`);

