import { checkApiToken } from '@/lib/api-auth';
import { computeResults, getExperiment, resultsToJson } from '@/lib/service';

export const dynamic = 'force-dynamic';

// GET /api/v1/experiments/:id/results?device=all|desktop|mobile
// For dashboards (Power BI, Looker Studio) and scripts. Requires API_TOKEN.
export async function GET(req: Request, { params }: { params: { id: string } }) {
  if (!checkApiToken(req)) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const exp = await getExperiment(params.id);
  if (!exp) return Response.json({ error: 'not found' }, { status: 404 });
  const d = new URL(req.url).searchParams.get('device');
  const device = d === 'desktop' || d === 'mobile' ? d : 'all';
  return Response.json(resultsToJson(await computeResults(exp, device)));
}
