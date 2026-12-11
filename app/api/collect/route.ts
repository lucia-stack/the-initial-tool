import { q } from '@/lib/db';
import { normalizeExperiment, type Experiment } from '@/lib/types';

export const dynamic = 'force-dynamic';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

type Incoming = { t: 'visit' | 'conversion'; x: string; v: string; g?: string; r?: number };

// Small in-memory cache so a burst of events doesn't hit the database for config each time.
const cache = new Map<string, { at: number; exps: Map<string, Experiment> }>();

async function experimentsFor(key: string) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.exps;
  const rows = await q("select e.* from experiments e join clients c on c.id = e.client_id where c.snippet_key = $1 and e.status = 'running'", [key]);
  const exps = new Map(rows.map((r) => [r.id as string, normalizeExperiment(r)]));
  cache.set(key, { at: Date.now(), exps });
  return exps;
}

export async function POST(req: Request) {
  let body: { k?: string; vid?: string; d?: string; e?: Incoming[] };
  try {
    body = JSON.parse(await req.text());
  } catch {
    return new Response('bad json', { status: 400, headers: CORS });
  }
  const { k, vid, e } = body;
  if (!k || !vid || !Array.isArray(e) || vid.length > 64) return new Response('bad request', { status: 400, headers: CORS });
  const device = body.d === 'mobile' ? 'mobile' : 'desktop';
  const exps = await experimentsFor(k);

  for (const ev of e.slice(0, 50)) {
    const exp = exps.get(ev.x);
    if (!exp) continue; // unknown or not running: ignore
    if (!exp.variations.some((v) => v.id === ev.v)) continue;
    if (ev.t === 'visit') {
      await q(
        `insert into events (experiment_id, variation_id, visitor_id, kind, goal_id, device)
         values ($1, $2, $3, 'visit', '', $4) on conflict do nothing`,
        [exp.id, ev.v, vid, device],
      );
    } else if (ev.t === 'conversion' && ev.g && exp.goals.some((g) => g.id === ev.g)) {
      // Only count conversions from visitors who were actually bucketed into this variation.
      const revenue = Number.isFinite(Number(ev.r)) ? Math.max(0, Number(ev.r)) : 0;
      await q(
        `insert into events (experiment_id, variation_id, visitor_id, kind, goal_id, device, revenue)
         select $1, $2, $3, 'conversion', $4, $5, $6
         where exists (select 1 from events where experiment_id = $1 and visitor_id = $3 and kind = 'visit' and variation_id = $2)
         on conflict do nothing`,
        [exp.id, ev.v, vid, ev.g, device, revenue],
      );
    }
  }
  return new Response('ok', { status: 200, headers: CORS });
}
