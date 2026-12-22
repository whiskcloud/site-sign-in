import { isDay, isPublicUrl, type Company, type Induction, type Question, type VisitorType } from "./model.js";
import type { Settings } from "./store.js";
import { all, bool, posInt, text } from "./values.js";

type Body = Readonly<Record<string, unknown>>;

export const pairedCount = (kiosks: readonly { paired_at: Date | null }[]) => kiosks.filter((k) => k.paired_at).length;

const typeQuestions = (body: Body) =>
  Array.from({ length: 12 }, (_, i) => ({ label: text(body[`q${i}`], 160), required: bool(body[`q${i}_required`]) })).filter((q) => q.label);

const chosenInductions = (body: Body, inductions: readonly { id: number }[]) => {
  const known = new Set(inductions.map((i) => i.id));
  return all(body.inductions).map(Number).filter((id) => known.has(id));
};

export const moveDirection = (by: unknown): -1 | 1 => (Number(by) < 0 ? -1 : 1);

export const inductionQuestions = (body: Body): Question[] =>
  Array.from({ length: 20 }, (_, n) => {
    const choices = [0, 1, 2, 3].map((j) => text(body[`q${n}_c${j}`], 200));
    const kept = choices.filter(Boolean);
    const answer = Number(body[`q${n}_answer`]);
    return { prompt: text(body[`q${n}`], 300), choices: kept, answer: Number.isInteger(answer) && choices[answer] ? kept.indexOf(choices[answer]) : -1 };
  }).filter((q) => q.prompt);

export const editedInduction = (i: Induction, body: Body, questions: Question[]) => ({
  ...i,
  title: text(body.title, 120) || i.title,
  body: text(body.body, 20000),
  questions,
  pass_mark: posInt(body.pass_mark) || 100,
  valid_months: Math.max(0, Math.min(60, Number(body.valid_months) || 0)),
  archived: bool(body.archived),
});

export const contentChanged = (next: Pick<Induction, "body" | "questions">, was: Pick<Induction, "body" | "questions">) =>
  next.body !== was.body || JSON.stringify(next.questions) !== JSON.stringify(was.questions);

export const uploadIdFrom = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(v) ? v : null);

export type SetupUpload = { filename?: string; content_type?: string; size?: number; kind?: string };

export const setupUpload = (b: SetupUpload) => {
  const video = b.kind === "video";
  const type = String(b.content_type ?? "");
  const wrong = video ? !type.startsWith("video/") : !(type === "application/pdf" || type.startsWith("image/"));
  if (wrong) return { ok: false as const, error: video ? "Choose a video." : "Choose a PDF or a photo." };
  return {
    ok: true as const,
    request: {
      filename: String(b.filename ?? "file").slice(0, 120),
      content_type: type,
      max_bytes: video ? 2_000_000_000 : 20_000_000,
      ...(video ? { visibility: "public" } : {}),
    },
  };
};

export const dayOrNull = (x: unknown) => (typeof x === "string" && isDay(x) ? x : null);

const timezoneOr = (value: string, fallback: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    return fallback;
  }
};

const looksLikeAddress = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export const editedSettings = (body: Body, s: Settings, demo: boolean, isColor: (v: string) => boolean) => ({
  business_name: text(body.business_name, 80),
  accent: isColor(text(body.accent, 7)) ? text(body.accent, 7) : s.accent,
  timezone: timezoneOr(text(body.timezone, 60), s.timezone),
  privacy_note: text(body.privacy_note, 600),
  photos: bool(body.photos),
  badges: bool(body.badges),
  retention_months: Math.max(1, Math.min(120, posInt(body.retention_months) || 12)),
  contractor_policy: body.contractor_policy === "block" ? ("block" as const) : ("warn" as const),
  chat_webhook_url: demo ? s.chat_webhook_url : text(body.chat_webhook_url, 500),
  email_from: demo ? s.email_from : text(body.email_from, 200).toLowerCase(),
  admin_email: demo ? s.admin_email : text(body.admin_email, 200).toLowerCase(),
});

export const settingsErrors = (next: ReturnType<typeof editedSettings>) => ({
  ...(next.business_name ? {} : { business_name: "Enter a name." }),
  ...(next.chat_webhook_url && !isPublicUrl(next.chat_webhook_url) ? { chat_webhook_url: "Use the https address Slack or Teams gave you." } : {}),
  ...(next.email_from && !looksLikeAddress(next.email_from) ? { email_from: "Check the address." } : {}),
  ...(next.admin_email && !looksLikeAddress(next.admin_email) ? { admin_email: "Check the address." } : {}),
});

export const nextKioskName = (kiosks: readonly unknown[]) => `Kiosk ${kiosks.length + 1}`;

export const editedType = (t: VisitorType, body: Body, inductions: readonly { id: number }[]): VisitorType => ({
  ...t,
  name: text(body.name, 80) || t.name,
  icon: text(body.icon, 30) || t.icon,
  ask_company: bool(body.ask_company),
  ask_phone: bool(body.ask_phone),
  ask_email: bool(body.ask_email),
  ask_host: bool(body.ask_host),
  photo: bool(body.photo),
  contractor: bool(body.contractor),
  questions: typeQuestions(body),
  induction_ids: chosenInductions(body, inductions),
  archived: bool(body.archived),
});

export const editedPerson = (body: Body) => ({ name: text(body.name, 120), email: text(body.email, 200).toLowerCase(), site: posInt(body.site) || null, archived: bool(body.archived) });

export const editedCompany = (co: Company, body: Body) => ({
  id: co.id,
  name: text(body.name, 120) || co.name,
  contact_email: text(body.contact_email, 200),
  insurance_expires: dayOrNull(body.insurance_expires),
  licence_expires: dayOrNull(body.licence_expires),
  archived: bool(body.archived),
});
