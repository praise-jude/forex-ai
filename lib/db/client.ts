import { Pool } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

// globalThis-keyed exactly like every store in lib/market/ (see e.g. deviceStore.ts's
// own comment on why) -- critical here specifically to survive Next dev's hot-reload
// without leaking Postgres connections: without this, every hot-reload of a module that
// imports this file would create a brand new Pool, and the old one's connections are
// never closed.
const globalKey = Symbol.for("forex-ai.db.pool");
type GlobalWithPool = typeof globalThis & { [globalKey]?: Pool };
const g = globalThis as GlobalWithPool;

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Missing required env var: DATABASE_URL");
  return new Pool({ connectionString });
}

type Db = NodePgDatabase<typeof schema>;

// Created on first use, not at import: `next build` imports every route module to collect
// page data, and a build machine has no DATABASE_URL -- creating the pool at module load
// made the whole build (and any test that merely imports this file) fail with
// "Missing required env var: DATABASE_URL". A missing variable still throws, but only when a
// query is actually made, which is where it matters at runtime.
let cached: Db | undefined;
function getDb(): Db {
  if (!cached) {
    const pool = g[globalKey] ?? (g[globalKey] = createPool());
    cached = drizzle(pool, { schema });
  }
  return cached;
}

export const db: Db = new Proxy({} as Db, {
  get(_target, prop) {
    const real = getDb();
    const value = Reflect.get(real, prop, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});
