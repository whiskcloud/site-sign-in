//purity:shell
import { randomBytes } from "node:crypto";
import { Inngest } from "inngest";
import pino from "pino";
import { devCall } from "./dev-stub.js";

export const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is not set`);
  return v;
};

export const log = pino({ level: process.env.LOG_LEVEL ?? "info", base: { app: process.env.WHISK_APP_NAME } });

export { identity, canStaff, canAdmin, type Identity } from "./identity.js";

export const appApi = (path: string) => env("WHISK_QUEUE_URL").replace(/\/events$/, "") + path;

export type ApiError = { code: string; message: string; fix?: string };

class WhiskApiError extends Error {
  readonly api: ApiError | undefined;
  constructor(message: string, api: ApiError | undefined) {
    super(message);
    this.api = api;
  }
}

export const whiskApi = async <T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> => {
  const stubbed = devStub();
  if (stubbed) return (await devApi(path, body, method)) as T;
  const res = await fetch(appApi(path), {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${env("WHISK_SERVICE_TOKEN")}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: ApiError };
  if (!res.ok) throw new WhiskApiError(json.error?.message ?? `Whisk API ${res.status}`, json.error);
  return json as T;
};

export const inngest = new Inngest({
  id: process.env.WHISK_APP_NAME ?? "visitors",
  eventKey: process.env.WHISK_INNGEST_EVENT_KEY,
  signingKey: process.env.WHISK_INNGEST_SIGNING_KEY,
  baseUrl: process.env.WHISK_INNGEST_URL,
  isDev: process.env.WHISK_DEV === "1",
  logger: log,
});

export const queueAvailable = () => !!process.env.WHISK_QUEUE_URL && !!process.env.WHISK_SERVICE_TOKEN;

export const enqueue = async (name: string, data: unknown, dedupeKey?: string): Promise<void> => {
  const res = await fetch(env("WHISK_QUEUE_URL"), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env("WHISK_SERVICE_TOKEN")}` },
    body: JSON.stringify({ name, data, dedupe_key: dedupeKey }),
  });
  if (!res.ok) throw new Error(`enqueue ${name}: ${res.status} ${await res.text()}`);
};
export const isPreview = () => (process.env.WHISK_ENV ?? "").startsWith("preview:");

export const devStub = () => process.env.WHISK_DEV === "1" && !process.env.WHISK_QUEUE_URL;
const devBase = () => process.env.WHISK_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8080}`;

export const devApi = async (path: string, body: unknown, method: string): Promise<unknown> => {
  const b = (body ?? {}) as Record<string, string>;
  const call = devCall(path, method);
  const answers = {
    "new-upload": () => {
      const id = `up${randomBytes(8).toString("hex")}`;
      return { id, url: `${devBase()}/.dev/storage/${id}`, fields: { key: id } };
    },
    upload: () => ({ id: call.id, status: "clean", url: `${devBase()}/.dev/storage/${call.id}` }),
    email: () => {
      log.info({ to: b.to, subject: b.subject }, "dev: email not sent");
      return { id: "dev" };
    },
    unknown: () => {
      throw new WhiskApiError(`No local stand-in for ${method} ${path}`, { code: "DEV_STUB", message: "Not available locally." });
    },
  };
  return answers[call.kind]();
};
