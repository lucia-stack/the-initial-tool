import { q } from '@/lib/db';
import { buildSnippet } from '@/lib/snippet';
import { normalizeExperiment } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: { key: string } }) {
  const key = params.key.replace(/\.js$/, '');
  const clients = await q<{ id: string }>('select id from clients where snippet_key = $1', [key]);
  const headers = {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    // Short cache so starting or pausing a test reaches visitors within a minute.
    'Cache-Control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=300',
  };
  if (!clients.length) return new Response('/* The Initial: unknown snippet key */', { status: 404, headers });

  // Drafts and paused tests are included so ?ti_preview= works for QA; the runtime only runs 'running' ones for real visitors.
  const rows = await q("select * from experiments where client_id = $1 and status in ('running','draft','paused') order by created_at", [clients[0].id]);
  const origin = process.env.PUBLIC_URL || new URL(req.url).origin;
  return new Response(buildSnippet(rows.map(normalizeExperiment), `${origin}/api/collect`, key), { headers });
}
