import type { LookupAddress } from "node:dns";
import { BlockList, isIP } from "node:net";
import { addressFamily } from "./address-family.js";

const ranges: readonly (readonly [string, number, "ipv4" | "ipv6"])[] = [
  ["0.0.0.0", 8, "ipv4"],
  ["10.0.0.0", 8, "ipv4"],
  ["100.64.0.0", 10, "ipv4"],
  ["127.0.0.0", 8, "ipv4"],
  ["169.254.0.0", 16, "ipv4"],
  ["172.16.0.0", 12, "ipv4"],
  ["192.0.0.0", 24, "ipv4"],
  ["192.0.2.0", 24, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["198.18.0.0", 15, "ipv4"],
  ["198.51.100.0", 24, "ipv4"],
  ["203.0.113.0", 24, "ipv4"],
  ["224.0.0.0", 4, "ipv4"],
  ["240.0.0.0", 4, "ipv4"],
  ["::", 128, "ipv6"],
  ["::1", 128, "ipv6"],
  ["64:ff9b::", 96, "ipv6"],
  ["100::", 64, "ipv6"],
  ["2001:db8::", 32, "ipv6"],
  ["2002::", 16, "ipv6"],
  ["fc00::", 7, "ipv6"],
  ["fe80::", 10, "ipv6"],
  ["ff00::", 8, "ipv6"],
];

const blocked = ranges.reduce((list, [net, prefix, type]) => (list.addSubnet(net, prefix, type), list), new BlockList());

type FamilyOf = (ip: string) => number;

export const isPrivateAddress = (ip: string, familyOf: FamilyOf = isIP): boolean => {
  const bare = ip.replace(/^\[|\]$/g, "");
  const v = familyOf(bare);
  return v === 0 || blocked.check(bare, addressFamily(v));
};

class AddressRefused extends Error {
  readonly code = "ADDRESS_REFUSED";
}
class AnswerTimeout extends Error {
  override readonly name = "TimeoutError";
}

const refused = (host: string) => new AddressRefused(`${host} is a private or internal address, so the app does not call it.`);

export const timedOut = () => new AnswerTimeout("No answer in time.");

export type LookupAnswer = [err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number];

export const lookupAnswer = (hostname: string, all: boolean | undefined, err: NodeJS.ErrnoException | null, addresses: string | LookupAddress[]): LookupAnswer => {
  if (err) return [err, []];
  const list = addresses as LookupAddress[];
  if (list.length === 0 || list.some((a) => isPrivateAddress(a.address))) return [refused(hostname), []];
  return all ? [null, list] : [null, list[0].address, list[0].family];
};

export type Target = { refusal: Error; url?: never; local?: never } | { refusal?: never; url: URL; local: boolean };

export const targetOf = (raw: string, allowLocal: boolean, familyOf: FamilyOf = isIP): Target => {
  const url = new URL(raw);
  const local = allowLocal && url.protocol === "http:" && url.hostname === "localhost";
  if (url.protocol !== "https:" && !local) return { refusal: new Error("Only https addresses are called.") };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!local && familyOf(host) !== 0 && isPrivateAddress(host, familyOf)) return { refusal: refused(host) };
  return { url, local };
};

export type PostResult = { status: number; ok: boolean };

export const postResult = (statusCode: number | undefined): PostResult => {
  const status = statusCode ?? 0;
  return { status, ok: status >= 200 && status < 300 };
};
