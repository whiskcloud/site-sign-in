import { addDays, atLocal } from "./model.js";

export const pick = <T>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];

export const hosts = ["Sarah Mitchell", "Sam Patel", "Mei Chen", "Tom Fletcher", "Lucy Walsh", "Marcus Bennett", "Grace Kim"] as const;
export const staffBoard = ["Sarah Mitchell", "Sam Patel", "Tom Fletcher", "Grace Kim"] as const;

export type Sample = { name: string; company: string; phone: string; type: "Visitor" | "Contractor" | "Delivery" | "Interview"; work?: string };
export const samples: Sample[] = [
  { name: "James Wilson", company: "Oakwood Plumbing", phone: "212-555-0142", type: "Contractor", work: "Replace the water heater" },
  { name: "Kevin Walker", company: "Southern Electrical", phone: "212-555-0178", type: "Contractor", work: "Electrical safety inspection" },
  { name: "Priya Sharma", company: "Northwind Accounting", phone: "212-555-0113", type: "Visitor" },
  { name: "Olivia Brown", company: "Lakeside Insurance", phone: "212-555-0190", type: "Visitor" },
  { name: "Daniel Ruiz", company: "Bright Scaffolding", phone: "212-555-0121", type: "Contractor", work: "Scaffold for the roof repair" },
  { name: "Sophie Martin", company: "Swift Couriers", phone: "", type: "Delivery" },
  { name: "Liam O'Connor", company: "Main Street Office Supplies", phone: "", type: "Delivery" },
  { name: "Ana Silva", company: "", phone: "212-555-0167", type: "Interview" },
  { name: "Ben Taylor", company: "Oakwood Plumbing", phone: "212-555-0155", type: "Contractor", work: "Fix the leaking faucet in the kitchen" },
  { name: "Chloe Nguyen", company: "Pacific Design Studio", phone: "212-555-0109", type: "Visitor" },
  { name: "Megan Parker", company: "Interstate Logistics", phone: "212-555-0184", type: "Visitor" },
  { name: "Jack Robinson", company: "Southern Electrical", phone: "212-555-0136", type: "Contractor", work: "New sockets in the meeting room" },
  { name: "Emily Clarke", company: "", phone: "212-555-0127", type: "Interview" },
  { name: "Noah Singh", company: "Fresh Fruit Co", phone: "", type: "Delivery" },
];

export const today: { who: string; at: string; leave?: string; site: 0 | 1; host?: string }[] = [
  { who: "Sophie Martin", at: "07:55", leave: "08:05", site: 1 },
  { who: "James Wilson", at: "08:10", site: 1, host: "Tom Fletcher" },
  { who: "Kevin Walker", at: "08:40", leave: "12:20", site: 1, host: "Tom Fletcher" },
  { who: "Priya Sharma", at: "09:05", leave: "10:30", site: 0, host: "Mei Chen" },
  { who: "Daniel Ruiz", at: "09:30", site: 1, host: "Tom Fletcher" },
  { who: "Olivia Brown", at: "10:15", site: 0, host: "Sarah Mitchell" },
  { who: "Liam O'Connor", at: "11:00", leave: "11:10", site: 0 },
  { who: "Ana Silva", at: "13:20", leave: "14:15", site: 0, host: "Lucy Walsh" },
  { who: "Chloe Nguyen", at: "14:00", site: 0, host: "Sam Patel" },
  { who: "Jack Robinson", at: "14:45", site: 1, host: "Grace Kim" },
];

export const TZ = "America/New_York";

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const isWorkday = (day: string) => weekday(day) !== 0 && weekday(day) !== 6;

export const pastWorkdays = (day: string) => Array.from({ length: 30 }, (_, i) => addDays(day, i - 30)).filter(isWorkday);

export const visitsThatDay = (r: () => number) => Array.from({ length: 3 + Math.floor(r() * 6) });

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export const pastVisit = (r: () => number, day: string) => {
  const sample = pick(r, samples);
  const startMin = 7 * 60 + 30 + Math.floor(r() * 8 * 60);
  const stay = sample.type === "Delivery" ? 5 + Math.floor(r() * 10) : 30 + Math.floor(r() * 300);
  const inAt = atLocal(day, hhmm(startMin), TZ);
  const forgot = r() < 0.08;
  const outAt = forgot ? atLocal(day, "23:00", TZ) : new Date(inAt.getTime() + stay * 60000);
  const site = sample.type === "Contractor" ? 1 : r() < 0.7 ? 0 : 1;
  const host = sample.type === "Delivery" ? undefined : pick(r, hosts);
  const outBy = forgot ? "automatic" : r() < 0.6 ? "kiosk" : "phone";
  return { sample, site, host, inAt, outAt, outBy };
};

export const pastSource = (r: () => number) => (r() < 0.7 ? "kiosk" : "phone");

export const expectedGuests = [
  ["Ryan Morgan", "Interstate Logistics", 0, 0, "Sarah Mitchell"],
  ["Hannah Lee", "Oakwood Plumbing", 0, 1, "Tom Fletcher"],
  ["George Smith", "Lakeside Insurance", 1, 0, "Mei Chen"],
  ["Isla Thompson", "", 2, 0, "Lucy Walsh"],
  ["Mason Reid", "Southern Electrical", 3, 1, "Grace Kim"],
] as const;

export const guestType = (company: string) => (company === "Oakwood Plumbing" || company === "Southern Electrical" ? "Contractor" : company ? "Visitor" : "Interview");

export const hostSite = (index: number, siteIds: readonly number[]) => (index % 3 === 0 ? siteIds[1] : siteIds[0]);

export const staffEmail = (name: string) => `${name.split(" ")[0].toLowerCase().normalize("NFD").replace(/[^a-z]/g, "")}@example.com`;

export const siteWarning = (company: string) => (company === "Bright Scaffolding" ? "Bright Scaffolding: insurance expired" : "");

export const staffSite = (index: number) => index % 2;

export const phoneOrKiosk = (index: number) => (index % 3 === 1 ? "phone" : "kiosk");

export const mayBeGuest = (demo: boolean, audience: string | undefined) => demo && audience !== "team";

export const liveGuest = (g: { exp: number } | undefined, now: number) => (g && g.exp >= now ? g : undefined);

export const tickDue = (now: Date, last: number) => now.getTime() - last >= 30000;

export const readyForDay = (sites: number, visitors: number) => sites >= 2 && visitors > 0;

export const staffAreIn = (day: string, staffAt: Date, now: Date) => isWorkday(day) && staffAt <= now;

export const hasPassed = (at: Date | undefined, now: Date) => !!at && at <= now;
