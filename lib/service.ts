// Shared business logic for the dashboard, the MCP endpoint and the REST API.
import { q, newId } from './db';
import { normalizeExperiment, type Experiment, type Goal, type Variation } from './types';
import { bayesian, frequentist, qualityChecks, srm, type Arm, type Verdict } from './stats';

export type ExperimentInput = Partial<Pick<Experiment, 'name' | 'type' | 'url_pattern' | 'url_match' | 'device' | 'traffic' | 'hypothesis' | 'ticket'>> & {
  variations?: Partial<Variation>[];
  goals?: Partial<Goal>[];
};

const MATCHES = ['contains', 'exact', 'starts_with', 'regex'];

/** Validates and fills defaults. Throws Error with a readable message on bad input. */
export function cleanExperiment(input: ExperimentInput) {
  const type = input.type && ['ab', 'split_url', 'aa'].includes(input.type) ? input.type : 'ab';
  const rawV = input.variations?.length ? input.variations : [{ name: 'Control', control: true }, { name: 'Variant 1' }];
  if (rawV.length < 2) throw new Error('A test needs at least two variations (control + at least one variant).');
  const even = Math.floor(100 / rawV.length);
  let variations: Variation[] = rawV.map((v, i) => ({
    id: v.id || newId(6),
    name: String(v.name || (i === 0 ? 'Control' : `Variant ${i}`)),
    weight: v.weight == null ? (i === 0 ? 100 - even * (rawV.length - 1) : even) : Math.max(0, Number(v.weight) || 0),
    control: Boolean(v.control),
    css: String(v.css || ''),
    js: String(v.js || ''),
    redirect: String(v.redirect || ''),
  }));
  if (!variations.some((v) => v.control)) variations[0].control = true;
  if (variations.filter((v) => v.control).length > 1) throw new Error('Only one variation can be the control.');
  variations = [...variations].sort((a, b) => Number(b.control) - Number(a.control)); // control first
  if (variations.reduce((s, v) => s + v.weight, 0) <= 0) throw new Error('Variation weights add up to 0.');
  if (type === 'split_url' && variations.some((v) => !v.control && !v.redirect)) throw new Error('Split URL tests need a redirect URL on every variant.');

  const rawG = input.goals || [];
  const goals: Goal[] = rawG.map((g, i) => {
    const gtype = g.type && ['pageview', 'click', 'custom'].includes(g.type) ? g.type : 'pageview';
    if (!g.value) throw new Error(`Goal "${g.name || i + 1}" needs a value (URL pattern, CSS selector or event name).`);
    return { id: g.id || newId(6), name: String(g.name || `Goal ${i + 1}`), type: gtype, value: String(g.value), match: (MATCHES.includes(String(g.match)) ? g.match : 'contains') as Goal['match'], primary: Boolean(g.primary) };
  });
  if (goals.length && !goals.some((g) => g.primary)) goals[0].primary = true;
  if (goals.filter((g) => g.primary).length > 1) throw new Error('Only one goal can be primary.');

  return {
    name: String(input.name || 'Untitled test').trim(),
    type,
    url_pattern: String(input.url_pattern || '').trim(),
    url_match: (MATCHES.includes(String(input.url_match)) ? input.url_match : 'contains') as Goal['match'],
    device: (['all', 'desktop', 'mobile'].includes(String(input.device)) ? input.device : 'all') as Experiment['device'],
    traffic: Math.min(100, Math.max(1, Number(input.traffic ?? 100) || 100)),
    hypothesis: String(input.hypothesis || ''),
    ticket: String(input.ticket || '').trim(),
    variations,
    goals,
  };
}

export async function getExperiment(id: string): Promise<Experiment | null> {
  const [row] = await q('select * from experiments where id = $1', [id]);
  return row ? normalizeExperiment(row) : null;
}

export async function insertExperiment(clientId: string, input: ExperimentInput): Promise<string> {
  const [client] = await q('select id from clients where id = $1', [clientId]);
  if (!client) throw new Error(`Unknown client_id "${clientId}".`);
  const d = cleanExperiment(input);
  const id = newId();
  await q(
    `insert into experiments (id, client_id, name, type, url_pattern, url_match, device, traffic, hypothesis, variations, goals, ticket)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12)`,
    [id, clientId, d.name, d.type, d.url_pattern, d.url_match, d.device, d.traffic, d.hypothesis, JSON.stringify(d.variations), JSON.stringify(d.goals), d.ticket],
  );
  return id;
}

/** Partial update: fields left out keep their current value. */
export async function patchExperiment(id: string, patch: ExperimentInput): Promise<void> {
  const cur = await getExperiment(id);
  if (!cur) throw new Error(`Unknown experiment id "${id}".`);
  const d = cleanExperiment({ ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) });
  await q(
    `update experiments set name=$2, type=$3, url_pattern=$4, url_match=$5, device=$6, traffic=$7, hypothesis=$8, variations=$9::jsonb, goals=$10::jsonb, ticket=$11 where id=$1`,
    [id, d.name, d.type, d.url_pattern, d.url_match, d.device, d.traffic, d.hypothesis, JSON.stringify(d.variations), JSON.stringify(d.goals), d.ticket],
  );
}

export async function changeStatus(id: string, status: string): Promise<void> {
  if (status === 'running') await q("update experiments set status='running', started_at=coalesce(started_at, now()), ended_at=null where id=$1", [id]);
  else if (status === 'paused') await q("update experiments set status='paused' where id=$1", [id]);
  else if (status === 'finished') await q("update experiments set status='finished', ended_at=now() where id=$1", [id]);
  else throw new Error('Status must be running, paused or finished.');
}

// ---------- results ----------
export type GoalResult = {
  goal: Goal;
  arms: Arm[];
  bayesian: ReturnType<typeof bayesian>;
  frequentist: ReturnType<typeof frequentist>;
  revenue: number[];
};

export type Results = {
  experiment: Experiment;
  device: 'all' | 'desktop' | 'mobile';
  totalVisitors: number;
  runtimeDays: number | null;
  srm: ReturnType<typeof srm>;
  flags: ReturnType<typeof qualityChecks>;
  verdict: Verdict | null;
  goals: GoalResult[];
  resultLines: string[];
};

const signed = (x: number | null) => (x == null || !Number.isFinite(x) ? '-' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`);

export async function computeResults(exp: Experiment, device: 'all' | 'desktop' | 'mobile' = 'all'): Promise<Results> {
  const deviceSql = device === 'all' ? '' : 'and device = $2';
  const args = device === 'all' ? [exp.id] : [exp.id, device];
  const visits = await q<{ variation_id: string; n: number }>(`select variation_id, count(*)::int as n from events where experiment_id = $1 and kind = 'visit' ${deviceSql} group by variation_id`, args);
  const convs = await q<{ goal_id: string; variation_id: string; n: number; revenue: number }>(
    `select goal_id, variation_id, count(*)::int as n, coalesce(sum(revenue), 0)::float as revenue from events where experiment_id = $1 and kind = 'conversion' ${deviceSql} group by goal_id, variation_id`, args);
  const visitsBy = new Map(visits.map((v) => [v.variation_id, v.n]));
  const convBy = (g: string, v: string) => convs.find((c) => c.goal_id === g && c.variation_id === v);

  const goals = [...exp.goals].sort((a, b) => Number(b.primary) - Number(a.primary));
  const totalVisitors = exp.variations.reduce((s, v) => s + (visitsBy.get(v.id) || 0), 0);
  const end = exp.ended_at ? new Date(exp.ended_at) : new Date();
  const runtimeDays = exp.started_at ? (end.getTime() - new Date(exp.started_at).getTime()) / 86_400_000 : null;

  const goalResults: GoalResult[] = goals.map((g) => {
    const arms = exp.variations.map((v) => ({ name: v.name, visitors: visitsBy.get(v.id) || 0, conversions: convBy(g.id, v.id)?.n || 0, weight: v.weight }));
    return { goal: g, arms, bayesian: bayesian(arms), frequentist: frequentist(arms), revenue: exp.variations.map((v) => convBy(g.id, v.id)?.revenue || 0) };
  });
  const primary = goalResults[0];
  const flags = primary && totalVisitors > 0 ? qualityChecks({ arms: primary.arms, runtimeDays, isAA: exp.type === 'aa', verdicts: primary.bayesian.map((r) => r.verdict) }) : [];

  // Overall verdict = primary goal, Bayesian 80/20; with several variants a single winner makes it a win.
  let verdict: Verdict | null = null;
  if (primary && totalVisitors > 0) {
    const vs = primary.bayesian.slice(1).map((r) => r.verdict);
    verdict = vs.includes('win') ? 'win' : vs.every((v) => v === 'loss') ? 'loss' : 'flat';
  }

  const resultLines: string[] = [];
  if (totalVisitors > 0 && verdict) {
    resultLines.push(`Result: ${verdict[0].toUpperCase()}${verdict.slice(1)}`);
    goalResults.forEach((gr, gi) => {
      gr.bayesian.slice(1).forEach((r, vi) => {
        resultLines.push(`V${vi + 1}: ${signed(r.uplift)} ${gr.goal.name} (${Math.round((r.probBeatControl || 0) * 100)}% probability to be better, ${r.verdict}), ${gi === 0 ? 'primary' : 'secondary'} KPI`);
      });
    });
  }

  return {
    experiment: exp, device, totalVisitors, runtimeDays,
    srm: srm(exp.variations.map((v) => visitsBy.get(v.id) || 0), exp.variations.map((v) => v.weight)),
    flags, verdict, goals: goalResults, resultLines,
  };
}

/** Compact JSON for the API and MCP. */
export function resultsToJson(r: Results) {
  const round = (x: number | null | undefined, d = 4) => (x == null || !Number.isFinite(x) ? null : Number(x.toFixed(d)));
  return {
    experiment: { id: r.experiment.id, name: r.experiment.name, type: r.experiment.type, status: r.experiment.status, ticket: r.experiment.ticket, started_at: r.experiment.started_at, ended_at: r.experiment.ended_at, hypothesis: r.experiment.hypothesis },
    device: r.device,
    visitors: r.totalVisitors,
    runtime_days: round(r.runtimeDays, 1),
    verdict: r.verdict,
    rules: 'Bayesian Beta(conv+1, visitors-conv+1); P(beat control) >= 80% win, <= 20% loss, else flat. SRM flagged at chi-square p < 0.01. Runtime < 14 days flagged.',
    sample_ratio_mismatch: { p_value: round(r.srm.pValue, 6), mismatch: r.srm.mismatch },
    quality_flags: r.flags,
    goals: r.goals.map((g) => ({
      goal: { id: g.goal.id, name: g.goal.name, type: g.goal.type, value: g.goal.value, primary: g.goal.primary },
      variations: g.bayesian.map((b, i) => ({
        name: b.name, visitors: b.visitors, conversions: b.conversions, conversion_rate: round(b.cr), uplift: round(b.uplift),
        prob_beat_control: round(b.probBeatControl), prob_best: round(b.probBest), credible_interval_95: b.ci95?.map((x) => round(x)) ?? null,
        verdict: b.verdict, frequentist_p_value: round(g.frequentist[i].pValue, 6), revenue: round(g.revenue[i], 2),
      })),
    })),
    result_lines: r.resultLines,
  };
}
