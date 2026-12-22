import { fieldErrors, str, id, type ApiError, type Body } from "./api-model.js";
import { isDay, type checkDetails, type Induction, type Person, type VisitorType } from "./model.js";
import type { Invite, RollCallRow } from "./store.js";

export const asBody = (b: unknown): Body | undefined => (b && typeof b === "object" && !Array.isArray(b) ? (b as Body) : undefined);

export const isUnreadable = (n: number | null | undefined) => Number.isNaN(n);
export const areDays = (from: string, to: string) => isDay(from) && isDay(to);
export const openOnly = (rollCalls: readonly (RollCallRow | undefined)[]) => rollCalls.filter((r): r is RollCallRow => !!r);

export const isGiven = (v: unknown) => v !== undefined && v !== null;
export const isForStaff = (b: Body) => b.person_id !== undefined;
export const namesInvite = (b: Body) => b.invite_id !== undefined;
export const lacksName = (b: Body) => b.name === undefined;
export const badSafe = (v: unknown) => v !== undefined && typeof v !== "boolean";

export const staffAt = (p: Person | undefined, siteId: number) => (p && !p.archived && (p.site_id === null || p.site_id === siteId) ? p : undefined);

export const wrongInvite = (b: Body, invite: Invite | undefined, siteId: number) => namesInvite(b) && (!invite || invite.site_id !== siteId);

export const visitType = (all: readonly VisitorType[], b: Body, invited: number | null | undefined) => {
  const types = all.filter((t) => !t.archived);
  const wanted = b.type_id !== undefined ? id(b.type_id) : invited;
  return types.find((x) => x.id === wanted) ?? (b.type_id === undefined && types.length === 1 ? types[0] : undefined);
};

export const inviteFields = (i: Invite | undefined) => (i ? { full_name: i.name, company: i.company, email: i.email, host_id: i.host_id ?? undefined } : {});

export const inviteValues = (b: Body) => ({ name: str(b.full_name ?? b.name, 200), email: str(b.email, 200).toLowerCase(), company: str(b.company, 200), day: str(b.expected_on, 10) });

export const signInRefusal = (error: ApiError, checked: ReturnType<typeof checkDetails>, due: readonly Induction[]) => ({
  error: {
    code: error.code,
    message: error.message,
    fix: error.fix,
    ...(checked.ok ? {} : { fields: fieldErrors(checked.errors) }),
    ...(due.length ? { inductions: due.map((i) => ({ id: i.id, title: i.title })) } : {}),
  },
});
