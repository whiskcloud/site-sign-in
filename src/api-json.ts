import { companyState, rollCall, type Company, type Person, type Site, type VisitorType } from "./model.js";
import type { Invite, RollCallRow, VisitRow } from "./store.js";

export const apiIndex = {
    authentication: "Authorization: Bearer <key>, Basic auth with the key as the username, X-Api-Key: <key>, or ?token=<key>. Keys are made under Setup > Settings > API keys.",
    pagination: "Lists take ?limit= (1-200, default 50) and ?offset=, and answer next_offset (null on the last page).",
    errors: '{"error": {"code", "message", "fix"}}',
    endpoints: [
      "GET /api/v1/sites",
      "GET /api/v1/visitor-types",
      "GET /api/v1/on-site?site_id=",
      "GET /api/v1/visits?from=YYYY-MM-DD&to=YYYY-MM-DD&site_id=&type=&q=",
      "GET /api/v1/visits/:id",
      "POST /api/v1/visits {site_id, type_id, full_name, company?, phone_number?, email?, host_id?, answers?: [..] or {label: answer}, invite_id?} or {site_id, person_id} for staff",
      "POST /api/v1/visits/:id/sign-out",
      "GET /api/v1/invites?from=YYYY-MM-DD&site_id=",
      "POST /api/v1/invites {site_id, full_name, expected_on: YYYY-MM-DD, email?, company?, type_id?, host_id?}",
      "GET /api/v1/invites/:id",
      "DELETE /api/v1/invites/:id",
      "GET /api/v1/people?archived=true",
      "POST /api/v1/people {name, email?, site_id?}",
      "GET /api/v1/people/:id",
      "PATCH /api/v1/people/:id {name?, email?, site_id?, archived?}",
      "GET /api/v1/companies?archived=true",
      "POST /api/v1/companies {name, contact_email?, insurance_expires?, licence_expires?}",
      "GET /api/v1/companies/:id",
      "PATCH /api/v1/companies/:id {name?, contact_email?, insurance_expires?: YYYY-MM-DD | null, licence_expires?, archived?}",
      "GET /api/v1/roll-calls?site_id=",
      "POST /api/v1/roll-calls {site_id}",
      "GET /api/v1/roll-calls/:id",
      "POST /api/v1/roll-calls/:id/marks {visit_id, safe?: true}",
      "POST /api/v1/roll-calls/:id/finish",
    ],
  };

export const siteJson = (s: Site, base: string) => ({ id: s.id, name: s.name, address: s.address, archived: s.archived, poster_url: `${base}/s/${s.poster_token}` });

export const typeJson = (t: VisitorType) => ({
  id: t.id,
  name: t.name,
  contractor: t.contractor,
  asks: { company: t.ask_company, phone_number: t.ask_phone, email: t.ask_email, host: t.ask_host },
  questions: t.questions,
  induction_ids: t.induction_ids,
  archived: t.archived,
});

export const visitJson = (v: VisitRow, base: string) => ({
  id: v.id,
  site: { id: v.site_id, name: v.site_name },
  kind: kindOf(v),
  type: v.type_name,
  full_name: v.name,
  company: v.company,
  phone_number: v.phone,
  email: v.email,
  host: v.host_id ? { id: v.host_id, name: v.host_name } : null,
  person_id: v.person_id,
  visitor_id: v.visitor_id,
  warning: v.warning || null,
  source: v.source,
  answers: v.answers,
  inductions: v.inductions.map((i) => ({ id: i.induction_id, title: i.title, version: i.version, score: i.score })),
  signed_in_at: v.signed_in_at,
  signed_out_at: v.signed_out_at,
  signed_out_by: v.signed_out_by,
  url: `${base}/visits/${v.id}`,
});

export const inviteJson = (i: Invite, base: string) => ({
  id: i.id,
  site: { id: i.site_id, name: i.site_name },
  type: i.type_id ? { id: i.type_id, name: i.type_name } : null,
  host: i.host_id ? { id: i.host_id, name: i.host_name } : null,
  full_name: i.name,
  email: i.email,
  company: i.company,
  expected_on: i.expected_on,
  code: i.code,
  invite_url: `${base}/i/${i.token}`,
  ready: !!i.ready_at,
  arrived_at: i.arrived_at,
});

export const personJson = (p: Person) => ({ id: p.id, name: p.name, email: p.email, site_id: p.site_id, archived: p.archived });

export const companyJson = (co: Company, today: string) => {
  const s = companyState(co, today);
  return { id: co.id, name: co.name, contact_email: co.contact_email, insurance_expires: co.insurance_expires, licence_expires: co.licence_expires, state: s.state, lapsed: s.lapsed, expiring: s.soon, archived: co.archived };
};

const kindOf = (v: VisitRow) => (v.person_id !== null ? "staff" : v.contractor ? "contractor" : "visitor");

export const rollCallView = (rc: RollCallRow, visits: VisitRow[], safe: ReadonlySet<number>, siteName: string) => ({
  id: rc.id,
  site: { id: rc.site_id, name: siteName },
  started_by: rc.started_by,
  started_at: rc.started_at,
  finished_at: rc.ended_at,
  summary: rollCall(visits, safe as Set<number>),
  people: visits.map((v) => ({ visit_id: v.id, full_name: v.name, company: v.company, kind: kindOf(v), safe: safe.has(v.id) })),
});
