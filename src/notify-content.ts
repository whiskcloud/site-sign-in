import { dayLabel } from "./model.js";
import type { Message, Settings } from "./store.js";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const emailHtml = (s: Settings, heading: string, lines: string[], button?: { href: string; label: string }, big?: string) =>
  `<!doctype html><html><body style="margin:0;background:#f5f4f0;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d1c1a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:16px;border:1px solid #e4e1d9">
<tr><td style="padding:28px 32px 8px;font-weight:700;font-size:15px"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${s.accent};margin-right:8px"></span>${escape(s.business_name)}</td></tr>
<tr><td style="padding:8px 32px 28px">
<h1 style="font-size:22px;line-height:1.3;margin:8px 0 12px">${escape(heading)}</h1>
${lines.map((l) => `<p style="font-size:16px;line-height:1.55;margin:0 0 10px;color:#45423d">${escape(l)}</p>`).join("")}
${big ? `<p style="font:700 34px/1.2 ui-monospace,Menlo,monospace;letter-spacing:.18em;margin:18px 0;color:#1d1c1a">${escape(big)}</p>` : ""}
${button ? `<p style="margin:20px 0 0"><a href="${escape(button.href)}" style="display:inline-block;background:${s.accent};color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">${escape(button.label)}</a></p>` : ""}
</td></tr></table></td></tr></table></body></html>`;

export const emailText = (heading: string, lines: string[], button?: { href: string; label: string }, big?: string) =>
  [heading, "", ...lines, ...(big ? ["", big] : []), ...(button ? ["", `${button.label}: ${button.href}`] : [])].join("\n");

export const senderOf = (s: Pick<Settings, "email_from" | "business_name">) => (s.email_from ? `"${s.business_name.replace(/["\\\r\n]/g, "")}" <${s.email_from}>` : undefined);

export const unsent = <M extends { status: string }>(m: M | undefined) => (m && m.status !== "sent" ? m : undefined);

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export type Arrival = { name: string; company: string; type_name: string; site_name: string; warning: string; visit_id: number };

export const arrivalWords = (v: Arrival, host: { name: string } | undefined) => {
  const who = v.company ? `${v.name} from ${v.company}` : v.name;
  return {
    who,
    subject: `${who} is here`,
    heading: `${v.name} is here to see you`,
    lines: [`${who} has signed in at ${v.site_name}.`, ...(v.warning ? [`Heads up: ${v.warning}.`] : [])],
    chat: `${v.type_name}: ${who} signed in at ${v.site_name}${host ? ` to see ${host.name}` : ""}.${v.warning ? ` Heads up: ${v.warning}.` : ""}`,
  };
};

export type InviteNotice = { name: string; email: string; expected_on: string; site_name: string; host_name: string | null; code: string; token: string };

export const inviteLines = (i: InviteNotice) => [
  `Hi ${i.name.split(" ")[0]}, you're expected at ${i.site_name}${i.host_name ? ` to see ${i.host_name}` : ""}.`,
  "Fill in your details and do the site induction before you come, then type this code at reception:",
];

export type Outgoing = Pick<Message, "channel" | "kind" | "to_addr" | "subject" | "html" | "text">;

const emailOf = (s: Settings, kind: string, to: string, subject: string, heading: string, lines: string[], button?: { href: string; label: string }, big?: string): Outgoing | undefined =>
  to ? { channel: "email", kind, to_addr: to, subject, html: emailHtml(s, heading, lines, button, big), text: emailText(heading, lines, button, big) } : undefined;

export const chatOf = (s: Settings, kind: string, text: string): Outgoing | undefined =>
  s.chat_webhook_url ? { channel: "chat", kind, to_addr: s.chat_webhook_url, subject: "", html: "", text } : undefined;

export const arrivalMessages = (s: Settings, v: Arrival, host: { name: string; email: string } | undefined, base: string) => {
  const words = arrivalWords(v, host);
  return [
    emailOf(s, "arrived", host?.email ?? "", words.subject, words.heading, words.lines, { href: `${base}/visits/${v.visit_id}`, label: "See the visit" }),
    chatOf(s, "arrived", words.chat),
  ];
};

export const inviteMessage = (s: Settings, i: InviteNotice, base: string) =>
  emailOf(
    s,
    "invite",
    i.email,
    `Your visit to ${s.business_name} on ${dayLabel(i.expected_on)}`,
    `See you on ${dayLabel(i.expected_on)}`,
    inviteLines(i),
    { href: `${base}/i/${i.token}`, label: "Get ready for your visit" },
    i.code,
  );

export const expiringMessage = (s: Settings, names: string[], base: string) =>
  names.length
    ? emailOf(s, "expiring", s.admin_email, "Contractor documents expiring soon", "Contractor documents expiring soon", [`These lapse in the next two weeks: ${names.join(", ")}.`], { href: `${base}/setup/contractors`, label: "See contractors" })
    : undefined;

export const emailRequest = (m: Pick<Message, "to_addr" | "subject" | "html" | "text">, s: Settings) => ({ to: m.to_addr, subject: m.subject, html: m.html, text: m.text, from: senderOf(s), reply_to: s.admin_email || undefined });
