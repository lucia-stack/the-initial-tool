// MCP server (Streamable HTTP, stateless JSON responses) so Claude or another AI assistant can run the testing
// workflow: create a test from an idea, set goals, start/pause it, and read results with The Initial's verdicts.
// Connect with URL https://YOUR-APP/api/mcp and header "Authorization: Bearer <API_TOKEN>"
// (or https://YOUR-APP/api/mcp?token=<API_TOKEN> if the client only accepts a URL).
import { q, newId } from '@/lib/db';
import { checkApiToken } from '@/lib/api-auth';
import { changeStatus, computeResults, getExperiment, insertExperiment, patchExperiment, resultsToJson } from '@/lib/service';
import { testDuration, mdeByWeek } from '@/lib/stats';

export const dynamic = 'force-dynamic';

const variationSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'Keep the existing id when editing a variation.' },
    name: { type: 'string' },
    weight: { type: 'number', description: '% of test traffic. Defaults to an even split.' },
    control: { type: 'boolean', description: 'Exactly one variation is the control (the unchanged page).' },
    css: { type: 'string', description: 'CSS injected before paint (A/B tests).' },
    js: { type: 'string', description: 'JavaScript run on DOM ready (A/B tests). Use theInitial.waitFor(selector, fn) for elements that render late.' },
    redirect: { type: 'string', description: 'Split URL tests: URL this variant redirects to.' },
  },
};
const goalSchema = {
  type: 'object',
  required: ['name', 'type', 'value'],
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    type: { type: 'string', enum: ['pageview', 'click', 'custom'], description: 'pageview: visits a URL; click: clicks an element; custom: theInitial.track(name) on the site.' },
    value: { type: 'string', description: 'URL pattern (pageview), CSS selector (click) or event name (custom).' },
    match: { type: 'string', enum: ['contains', 'exact', 'starts_with', 'regex'], description: 'pageview only. Default contains.' },
    primary: { type: 'boolean', description: 'Exactly one goal is the primary KPI.' },
  },
};
const experimentFields = {
  name: { type: 'string' },
  type: { type: 'string', enum: ['ab', 'split_url', 'aa'] },
  hypothesis: { type: 'string', description: 'Copy it word for word from the Airtable test idea.' },
  ticket: { type: 'string', description: 'Airtable record URL or ticket ID (e.g. BOLT-72) of the test idea, so the test links back to Airtable.' },
  url_pattern: { type: 'string', description: 'Page(s) where the test runs. Empty = every page.' },
  url_match: { type: 'string', enum: ['contains', 'exact', 'starts_with', 'regex'] },
  device: { type: 'string', enum: ['all', 'desktop', 'mobile'] },
  traffic: { type: 'number', description: '% of matching visitors that enter the test (1-100).' },
  variations: { type: 'array', items: variationSchema, description: 'Control + variants. Replaces the whole list when editing.' },
  goals: { type: 'array', items: goalSchema, description: 'Replaces the whole list when editing.' },
};

const TOOLS = [
  { name: 'list_clients', description: 'List all clients with their number of running and total experiments.', inputSchema: { type: 'object', properties: {} } },
  { name: 'create_client', description: 'Create a client. Returns its id and the snippet to install on the website.', inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, domain: { type: 'string', description: 'Website, e.g. https://www.acme.com' } } } },
  { name: 'get_snippet', description: 'Get the <script> tag a client must install in the <head> of every page.', inputSchema: { type: 'object', required: ['client_id'], properties: { client_id: { type: 'string' } } } },
  { name: 'list_experiments', description: "List a client's experiments, newest first.", inputSchema: { type: 'object', required: ['client_id'], properties: { client_id: { type: 'string' }, status: { type: 'string', enum: ['draft', 'running', 'paused', 'finished'] } } } },
  { name: 'get_experiment', description: 'Full configuration of one experiment, including variation code, goals and QA preview parameters.', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } },
  { name: 'create_experiment', description: 'Create an experiment as a draft (nothing runs until set_experiment_status running). Returns id and QA preview parameters.', inputSchema: { type: 'object', required: ['client_id', 'name'], properties: { client_id: { type: 'string' }, ...experimentFields } } },
  { name: 'update_experiment', description: 'Change an experiment. Only the fields you pass change. Avoid changing variations, goals or the split while it runs.', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, ...experimentFields } } },
  { name: 'set_experiment_status', description: 'Start (running), pause (paused) or end (finished) an experiment.', inputSchema: { type: 'object', required: ['id', 'status'], properties: { id: { type: 'string' }, status: { type: 'string', enum: ['running', 'paused', 'finished'] } } } },
  { name: 'get_results', description: "Results per goal and variation with The Initial's rules: Bayesian probability to beat control (>= 80% win, <= 20% loss, else flat), probability to be best, credible interval, frequentist p-value, SRM and runtime checks, and result lines in the team deck format.", inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, device: { type: 'string', enum: ['all', 'desktop', 'mobile'] } } } },
  { name: 'plan_test', description: 'Sample size, duration and minimum detectable effect by week (80% power).', inputSchema: { type: 'object', required: ['baseline_conversion_rate', 'daily_visitors'], properties: { baseline_conversion_rate: { type: 'number', description: 'e.g. 0.03 for 3%' }, minimum_detectable_effect: { type: 'number', description: 'Relative, e.g. 0.1 for +10%. Default 0.1' }, daily_visitors: { type: 'number' }, variants: { type: 'number', description: 'Excluding control. Default 1' }, confidence_level: { type: 'number', description: 'Default 0.95' } } } },
];

function origin(req: Request) {
  return (process.env.PUBLIC_URL || new URL(req.url).origin).replace(/\/$/, '');
}

async function callTool(name: string, a: any, req: Request): Promise<unknown> {
  switch (name) {
    case 'list_clients':
      return q(`select c.id, c.name, c.domain, count(e.id) filter (where e.status='running')::int as running, count(e.id)::int as experiments
                from clients c left join experiments e on e.client_id = c.id group by c.id order by c.name`);
    case 'create_client': {
      const id = newId();
      const key = newId(16);
      await q('insert into clients (id, name, domain, snippet_key) values ($1,$2,$3,$4)', [id, String(a.name), String(a.domain || ''), key]);
      return { id, snippet: `<script src="${origin(req)}/api/snippet/${key}.js"></script>` };
    }
    case 'get_snippet': {
      const [c] = await q('select snippet_key from clients where id=$1', [a.client_id]);
      if (!c) throw new Error('Unknown client_id.');
      return { snippet: `<script src="${origin(req)}/api/snippet/${c.snippet_key}.js"></script>`, install: 'Synchronously, as high as possible in <head> on every page. No async/defer.' };
    }
    case 'list_experiments':
      return q(
        `select e.id, e.name, e.type, e.status, e.started_at, e.ended_at,
           (select count(*)::int from events v where v.experiment_id = e.id and v.kind='visit') as visitors
         from experiments e where e.client_id=$1 ${a.status ? 'and e.status=$2' : ''} order by e.created_at desc`,
        a.status ? [a.client_id, a.status] : [a.client_id],
      );
    case 'get_experiment': {
      const exp = await getExperiment(a.id);
      if (!exp) throw new Error('Unknown experiment id.');
      return { ...exp, preview: exp.variations.map((v) => ({ variation: v.name, query_parameter: `ti_preview=${exp.id}:${v.id}` })), dashboard: `${origin(req)}/experiments/${exp.id}` };
    }
    case 'create_experiment': {
      const { client_id, ...input } = a;
      const id = await insertExperiment(client_id, input);
      const exp = await getExperiment(id);
      return { id, status: 'draft', preview: exp!.variations.map((v) => ({ variation: v.name, query_parameter: `ti_preview=${id}:${v.id}` })), dashboard: `${origin(req)}/experiments/${id}` };
    }
    case 'update_experiment': {
      const { id, ...patch } = a;
      await patchExperiment(id, patch);
      return { id, updated: Object.keys(patch) };
    }
    case 'set_experiment_status': {
      if (!(await getExperiment(a.id))) throw new Error('Unknown experiment id.');
      await changeStatus(a.id, a.status);
      return { id: a.id, status: a.status };
    }
    case 'get_results': {
      const exp = await getExperiment(a.id);
      if (!exp) throw new Error('Unknown experiment id.');
      const device = a.device === 'desktop' || a.device === 'mobile' ? a.device : 'all';
      return { ...resultsToJson(await computeResults(exp, device)), report: `${origin(req)}/experiments/${exp.id}/report` };
    }
    case 'plan_test': {
      const base = Number(a.baseline_conversion_rate), mde = Number(a.minimum_detectable_effect ?? 0.1);
      const daily = Number(a.daily_visitors), variants = Number(a.variants ?? 1), conf = Number(a.confidence_level ?? 0.95);
      return { ...testDuration(base, mde, daily, variants, conf, 0.8), mde_by_week: mdeByWeek(base, daily, variants, conf, 0.8, 6) };
    }
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}

type RpcRequest = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: any };

async function handle(msg: RpcRequest, req: Request) {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: msg.params?.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'the-initial-testing', version: '1.0.0' },
        instructions: "The Initial's A/B testing platform. Test ideas live in Airtable. Typical flow: read the idea from Airtable -> list_clients -> create_experiment (draft, with ticket = the Airtable record) -> write the experiment id and dashboard link back to the Airtable record -> share the QA preview links -> set_experiment_status running -> get_results. Always use The Initial's verdict from get_results (Bayesian 80/20), not your own.",
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call':
      try {
        const out = await callTool(msg.params?.name, msg.params?.arguments || {}, req);
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: `Error: ${(e as Error).message}` }], isError: true });
      }
    default:
      if (msg.id === undefined) return null; // notification
      return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
  }
}

export async function POST(req: Request) {
  if (!checkApiToken(req)) return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: set API_TOKEN and send it as a Bearer token.' } }, { status: 401 });
  let body: RpcRequest | RpcRequest[];
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 });
  }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handle(m, req)))).filter(Boolean);
    return out.length ? Response.json(out) : new Response(null, { status: 202 });
  }
  const out = await handle(body, req);
  return out ? Response.json(out) : new Response(null, { status: 202 });
}

export async function GET() {
  return new Response('Method not allowed: this MCP server uses POST (stateless Streamable HTTP).', { status: 405, headers: { Allow: 'POST' } });
}
