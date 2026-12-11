import { SCHEMA } from './schema';

// One query function for two backends:
//  - DATABASE_URL set  -> real Postgres (Supabase, Neon, RDS, ...)
//  - no DATABASE_URL   -> embedded Postgres (PGlite) stored in ./.data, for local development
type Row = Record<string, any>;
type Backend = { query: (text: string, params?: unknown[]) => Promise<Row[]> };

const g = globalThis as unknown as { __tiDb?: Promise<Backend> };

async function connect(): Promise<Backend> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const postgres = (await import('postgres')).default;
    const sql = postgres(url, { max: 5, prepare: false, ssl: url.includes('localhost') ? false : 'require' });
    await sql.unsafe(SCHEMA);
    return { query: async (text, params = []) => Array.from(await sql.unsafe(text, params as any[])) as Row[] };
  }
  if (process.env.VERCEL) throw new Error('DATABASE_URL is not set. On Vercel, add your Neon (or other Postgres) connection string as DATABASE_URL.');
  const { PGlite } = await import('@electric-sql/pglite');
  const { mkdirSync } = await import('node:fs');
  const dir = process.env.PGLITE_DIR || './.data/pglite';
  mkdirSync(dir, { recursive: true });
  const db = new PGlite(dir);
  await db.exec(SCHEMA);
  return { query: async (text, params = []) => (await db.query<Row>(text, params as any[])).rows };
}

export function db(): Promise<Backend> {
  if (!g.__tiDb) {
    g.__tiDb = connect().catch((err) => {
      g.__tiDb = undefined; // retry on the next request instead of caching the failure
      throw err;
    });
  }
  return g.__tiDb;
}

export async function q<T = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await (await db()).query(text, params)) as T[];
}

export function newId(len = 10): string {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => abc[b % abc.length]).join('');
}
