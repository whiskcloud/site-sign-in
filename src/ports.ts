import type { Logger } from "pino";
import type { Arrival, InviteNotice } from "./notify-content.js";
import type * as store from "./store.js";
import type { Html } from "./views/layout.js";

export type Io = {
  readonly store: typeof store;
  readonly all: <T extends readonly unknown[] | []>(started: T) => Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }>;
  readonly now: () => Date;
  readonly demo: boolean;
  readonly demoTick: () => Promise<void>;
  readonly publicUrl: () => string;
  readonly log: Pick<Logger, "error">;
  readonly whiskApi: <T>(path: string, body?: unknown) => Promise<T>;
  readonly qr: (text: string) => Promise<Html>;
  readonly newKey: () => string;
  readonly newInviteCode: () => string;
  readonly arrived: (s: store.Settings, v: Arrival, host: { name: string; email: string } | undefined) => Promise<void>;
  readonly invited: (s: store.Settings, i: InviteNotice) => Promise<unknown>;
  readonly rollCallStarted: (s: store.Settings, siteName: string, by: string) => Promise<unknown>;
};

export const when = (wanted: unknown, run: () => PromiseLike<unknown>): Promise<unknown> => (wanted ? Promise.resolve(run()) : Promise.resolve(undefined));
