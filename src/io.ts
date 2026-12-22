//purity:shell
import { randomBytes } from "node:crypto";
import { raw } from "hono/html";
import QRCode from "qrcode";
import { makeKey } from "./api-model.js";
import { demoTick, isDemo } from "./demo.js";
import { inviteCode } from "./model.js";
import { arrived, baseUrl, invited, rollCallStarted } from "./notify.js";
import type { Io } from "./ports.js";
import * as store from "./store.js";
import { log, whiskApi } from "./whisk.js";

export const io: Io = {
  store,
  all: (started) => Promise.all(started),
  now: () => new Date(),
  demo: isDemo(),
  demoTick: () => demoTick(),
  publicUrl: baseUrl,
  log,
  whiskApi,
  qr: async (text) => raw(await QRCode.toString(text, { type: "svg", margin: 1, color: { dark: "#1c1b19", light: "#ffffff" } })),
  newKey: () => makeKey(randomBytes),
  newInviteCode: () => inviteCode(Math.random),
  arrived,
  invited: async (s, i) => invited(s, i),
  rollCallStarted: async (s, siteName, by) => rollCallStarted(s, siteName, by),
};
