//purity:shell
import { readdir, readFile } from "node:fs/promises";
import { sql } from "./db.js";
import { isDemo, reset } from "./demo.js";
import { seed } from "./seed.js";

await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
const done = new Set((await sql<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).toSorted();
for (const f of files.filter((f) => !done.has(f))) {
  const text = await readFile(`migrations/${f}`, "utf8");
  await sql.begin(async (tx) => {
    await tx.unsafe(text);
    await tx`insert into schema_migrations (name) values (${f})`;
  });
  console.log(`applied ${f}`);
}
const emptyDemo = isDemo() && (await sql`select 1 from people limit 1`).length === 0;
const addDemo = async () => {
  await reset();
  console.log("added the demo's sample data");
};
const addStarter = async () => {
  const added = await seed(sql);
  if (added) console.log("added a site, visitor types and inductions");
};
await (emptyDemo ? addDemo() : addStarter());
await sql.end();
