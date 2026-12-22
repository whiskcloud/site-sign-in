//purity:shell
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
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

export const isPrivateAddress = (ip: string): boolean => {
  const bare = ip.replace(/^\[|\]$/g, "");
  const v = isIP(bare);
  return v === 0 || blocked.check(bare, addressFamily(v));
};

class AddressRefused extends Error {
  readonly code = "ADDRESS_REFUSED";
}
class AnswerTimeout extends Error {
  override readonly name = "TimeoutError";
}

const refused = (host: string) => new AddressRefused(`${host} is a private or internal address, so the app does not call it.`);

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

const guardedLookup = (hostname: string, options: { all?: boolean }, cb: LookupCallback) =>
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return cb(err, []);
    const list = addresses as LookupAddress[];
    const unsafe = list.length === 0 || list.some((a) => isPrivateAddress(a.address));
    if (unsafe) return cb(refused(hostname), []);
    return options.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });

export type PostResult = { status: number; ok: boolean };

export const postJson = (raw: string, headers: Record<string, string>, body: string, timeoutMs: number, allowLocal = false): Promise<PostResult> =>
  new Promise((resolve, reject) => {
    const url = new URL(raw);
    const local = allowLocal && url.protocol === "http:" && url.hostname === "localhost";
    const insecure = url.protocol !== "https:" && !local;
    if (insecure) return reject(new Error("Only https addresses are called."));
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const internal = !local && isIP(host) !== 0 && isPrivateAddress(host);
    if (internal) return reject(refused(host));
    const send = local ? httpRequest : httpsRequest;
    const req = send(
      url,
      {
        method: "POST",
        headers: { ...headers, "content-length": Buffer.byteLength(body).toString() },
        ...(local ? {} : { lookup: guardedLookup }),
      },
      (res: IncomingMessage) => {
        res.resume();
        clearTimeout(timer);
        const status = res.statusCode ?? 0;
        resolve({ status, ok: status >= 200 && status < 300 });
      },
    );
    const timer = setTimeout(() => req.destroy(new AnswerTimeout("No answer in time.")), timeoutMs);
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.end(body);
  });
