export const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export const bool = (v: unknown) => v === "on" || v === "true" || v === "1";
export const intIn = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;
};
export const all = (v: unknown) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).filter((x): x is string => typeof x === "string");

export const posInt = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0;
};

export const isProbe = (method: string, probe: string | undefined) => method === "POST" && !!probe;

export const uploadedFile = (v: unknown) => (v instanceof File ? v : undefined);

export const reference = (requestId: string) => requestId.replace(/[^A-Za-z0-9_-]/g, "") || "none";

export const isTeam = (audience: string | undefined) => audience === "team";

export const isAnonymous = (id: { audience: string }) => id.audience === "anonymous";

export const actor = (id: { name?: string; email?: string }) => id.name || id.email || "someone";

export const loginPath = (demo: boolean, path: string) => (demo ? "/" : `/.whisk/login?return=${encodeURIComponent(path)}`);

export const stopDelay = (graceSeconds: string | undefined) => (Number(graceSeconds ?? 28) - 2) * 1000;
