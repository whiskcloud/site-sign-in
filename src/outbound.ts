//purity:shell
import { lookup as dnsLookup } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { lookupAnswer, postResult, targetOf, timedOut, type LookupAnswer, type PostResult } from "./outbound-rules.js";

export { isPrivateAddress, type PostResult } from "./outbound-rules.js";

const guardedLookup = (hostname: string, options: { all?: boolean }, cb: (...answer: LookupAnswer) => void) =>
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => cb(...lookupAnswer(hostname, options.all, err, addresses)));

export const postJson = (raw: string, headers: Record<string, string>, body: string, timeoutMs: number, allowLocal = false): Promise<PostResult> =>
  new Promise((resolve, reject) => {
    const { refusal, url, local } = targetOf(raw, allowLocal);
    if (refusal) return reject(refusal);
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
        resolve(postResult(res.statusCode));
      },
    );
    const timer = setTimeout(() => req.destroy(timedOut()), timeoutMs);
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.end(body);
  });
