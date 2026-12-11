import { notFound } from 'next/navigation';
import { q } from '@/lib/db';
import { normalizeExperiment } from '@/lib/types';
import { WIN_THRESHOLD, LOSS_THRESHOLD, type Verdict } from '@/lib/stats';
import { computeResults } from '@/lib/service';
import CopyBox from '@/app/components/CopyBox';

export const dynamic = 'force-dynamic';

const pct = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? '-' : `${(x * 100).toFixed(d)}%`);
const signed = (x: number | null | undefined, d = 1) => (x == null || !Number.isFinite(x) ? '-' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}%`);
const int = (n: number) => n.toLocaleString('en');

function VerdictBadge({ v }: { v: Verdict | null }) {
  return v ? <span className={`badge ${v}`}>{v}</span> : <span className="muted small">control</span>;
}

type Daily = { day: string; variation_id: string; visits: number; conv: number };

function CumulativeChart({ days, series }: { days: string[]; series: { name: string; values: number[] }[] }) {
  if (days.length < 2) return <p className="small muted">The chart appears after two days of data.</p>;
  const W = 760, H = 220, P = { l: 52, r: 16, t: 12, b: 28 };
  const all = series.flatMap((s) => s.values).filter(Number.isFinite);
  const max = Math.max(...all, 0.0001) * 1.1;
  const min = Math.max(0, Math.min(...all) * 0.9);
  const x = (i: number) => P.l + (i / (days.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - (v - min) / (max - min || 1)) * (H - P.t - P.b);
  const colors = ['#6b6f78', '#1f3a5f', '#157a4a', '#b8641e', '#7a3fa0'];
  const ticks = [min, (min + max) / 2, max];
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Cumulative conversion rate per variation">
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="#e4e2dc" />
            <text x={P.l - 8} y={y(t) + 4} fontSize="11" textAnchor="end" fill="#6b6f78">{(t * 100).toFixed(1)}%</text>
          </g>
        ))}
        {[0, days.length - 1].map((i) => (
          <text key={i} x={x(i)} y={H - 8} fontSize="11" textAnchor={i === 0 ? 'start' : 'end'} fill="#6b6f78">{days[i]}</text>
        ))}
        {series.map((s, si) => (
          <polyline key={s.name} fill="none" stroke={colors[si % colors.length]} strokeWidth={si === 0 ? 2 : 2.5} strokeDasharray={si === 0 ? '5 4' : undefined}
            points={s.values.map((v, i) => `${x(i)},${y(Number.isFinite(v) ? v : 0)}`).join(' ')} />
        ))}
      </svg>
      <div className="row small" style={{ gap: 18 }}>
        {series.map((s, si) => (
          <span key={s.name} className="row" style={{ gap: 6 }}><span style={{ width: 14, height: 3, background: colors[si % colors.length], display: 'inline-block' }} />{s.name}</span>
        ))}
      </div>
    </div>
  );
}

export default async function Report({ params, searchParams }: { params: { id: string }; searchParams: { mode?: string; device?: string } }) {
  const [row] = await q('select * from experiments where id = $1', [params.id]);
  if (!row) notFound();
  const exp = normalizeExperiment(row);
  const [client] = await q('select * from clients where id = $1', [exp.client_id]);
  const mode = searchParams.mode === 'frequentist' ? 'frequentist' : 'bayesian';
  const device = ['desktop', 'mobile'].includes(searchParams.device || '') ? searchParams.device! : 'all';
  const deviceSql = device === 'all' ? '' : 'and device = $2';
  const args = device === 'all' ? [exp.id] : [exp.id, device];

  const r = await computeResults(exp, device as 'all' | 'desktop' | 'mobile');
  const { totalVisitors, runtimeDays, flags, verdict: overall, resultLines: lines } = r;
  const srmResult = r.srm;
  const primary = r.goals[0]?.goal;
  const results = r.goals.map((g) => ({ goal: g.goal, rows: mode === 'bayesian' ? g.bayesian : g.frequentist, revenue: g.revenue }));

  // Daily cumulative conversion rate for the primary goal.
  let chart: { days: string[]; series: { name: string; values: number[] }[] } = { days: [], series: [] };
  if (primary) {
    const daily = await q<Daily>(
      `select to_char(date_trunc('day', created_at), 'DD Mon') as day, min(created_at) as first, variation_id,
         count(*) filter (where kind = 'visit')::int as visits,
         count(*) filter (where kind = 'conversion' and goal_id = $${args.length + 1})::int as conv
       from events where experiment_id = $1 ${deviceSql}
       group by date_trunc('day', created_at), variation_id order by date_trunc('day', created_at)`,
      [...args, primary.id],
    );
    const days = Array.from(new Set(daily.map((d) => d.day)));
    chart = {
      days,
      series: exp.variations.map((v) => {
        let cv = 0, cc = 0;
        return {
          name: v.name,
          values: days.map((day) => {
            const d = daily.find((r) => r.day === day && r.variation_id === v.id);
            cv += d?.visits || 0; cc += d?.conv || 0;
            return cv ? cc / cv : NaN;
          }),
        };
      }),
    };
  }

  const link = (m: string, dv: string) => `/experiments/${exp.id}/report?mode=${m}&device=${dv}`;

  return (
    <>
      <div className="crumbs"><a href="/">Clients</a> / <a href={`/clients/${client.id}`}>{client.name}</a> / <a href={`/experiments/${exp.id}`}>{exp.name}</a> /</div>
      <div className="spread">
        <div>
          <h1>{exp.name}: report</h1>
          <p className="sub">
            <span className={`badge ${exp.status}`}>{exp.status}</span>{' '}
            {exp.started_at ? `${new Date(exp.started_at).toLocaleDateString('en-GB')} – ${exp.ended_at ? new Date(exp.ended_at).toLocaleDateString('en-GB') : 'now'} · ` : 'Not started · '}
            {exp.type === 'aa' ? 'A/A test' : exp.type === 'split_url' ? 'Split URL test' : 'A/B test'}
          </p>
        </div>
        <div className="row">
          <div className="tabs">
            <a className={mode === 'bayesian' ? 'on' : ''} href={link('bayesian', device)}>Bayesian</a>
            <a className={mode === 'frequentist' ? 'on' : ''} href={link('frequentist', device)}>Frequentist</a>
          </div>
          <div className="tabs">
            {['all', 'desktop', 'mobile'].map((dv) => <a key={dv} className={device === dv ? 'on' : ''} href={link(mode, dv)}>{dv === 'all' ? 'All devices' : dv[0].toUpperCase() + dv.slice(1)}</a>)}
          </div>
        </div>
      </div>

      <div className="grid4" style={{ marginBottom: 20 }}>
        <div className="stat"><div className="k">Verdict (primary)</div><div className="v">{overall ? <span className={`badge ${overall}`} style={{ fontSize: 18 }}>{overall}</span> : '-'}</div></div>
        <div className="stat"><div className="k">Visitors</div><div className="v">{int(totalVisitors)}</div></div>
        <div className="stat"><div className="k">Runtime</div><div className="v">{runtimeDays === null ? '-' : `${Math.floor(runtimeDays)} days`}</div></div>
        <div className="stat"><div className="k">Sample ratio</div><div className="v" style={{ fontSize: 18 }}>{totalVisitors === 0 ? '-' : srmResult.mismatch ? <span className="badge loss">mismatch</span> : <span className="badge win">ok</span>}</div></div>
      </div>

      {(exp.hypothesis || exp.ticket) && (
        <div className="panel">
          <div className="spread"><h3>Hypothesis</h3>{exp.ticket && <span className="small">Airtable: {/^https?:\/\//.test(exp.ticket) ? <a href={exp.ticket} target="_blank" rel="noreferrer">open ticket</a> : exp.ticket}</span>}</div>
          <p style={{ margin: 0 }}>{exp.hypothesis || <span className="muted">No hypothesis yet.</span>}</p>
        </div>
      )}

      <div className="panel">
        <h2>Data quality</h2>
        {totalVisitors === 0 ? <p className="muted">No data yet.</p> : flags.length === 0 ? <div className="flag ok">No issues found: split matches the plan, runtime and volume look fine.</div> : flags.map((f, i) => <div key={i} className={`flag ${f.level}`}>{f.message}</div>)}
      </div>

      {results.map(({ goal, rows, revenue }) => (
        <div className="panel" key={goal.id}>
          <div className="spread">
            <h2>{goal.name} {goal.primary && <span className="badge" style={{ marginLeft: 6 }}>primary</span>}</h2>
            <span className="small muted">{goal.type === 'pageview' ? `Visits a page: ${goal.match} “${goal.value}”` : goal.type === 'click' ? `Click: ${goal.value}` : `Event: ${goal.value}`}</span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Variation</th><th className="num">Visitors</th><th className="num">Conversions</th><th className="num">Conv. rate</th><th className="num">Uplift</th>
                {mode === 'bayesian' ? <><th className="num">P(beat control)</th><th style={{ width: 140 }}>P(best)</th><th className="num">95% credible</th></> : <><th className="num">p-value</th><th className="num">Confidence</th><th className="num">95% CI</th></>}
                {revenue.some((r) => r > 0) && <th className="num">Revenue</th>}
                <th>Verdict</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r: any, i) => (
                <tr key={i}>
                  <td><strong>{r.name}</strong></td>
                  <td className="num">{int(r.visitors)}</td>
                  <td className="num">{int(r.conversions)}</td>
                  <td className="num">{pct(r.cr)}</td>
                  <td className="num">{signed(r.uplift)}</td>
                  {mode === 'bayesian' ? (
                    <>
                      <td className="num">{r.probBeatControl == null ? '-' : <strong>{pct(r.probBeatControl, 1)}</strong>}</td>
                      <td><div className="row" style={{ flexWrap: 'nowrap', gap: 8 }}><div className="bar" style={{ flex: 1 }}><div style={{ width: `${r.probBest * 100}%` }} /></div><span className="small">{pct(r.probBest, 0)}</span></div></td>
                      <td className="num small">{r.ci95 ? `${signed(r.ci95[0])} to ${signed(r.ci95[1])}` : '-'}</td>
                    </>
                  ) : (
                    <>
                      <td className="num">{r.pValue == null ? '-' : r.pValue.toFixed(4)}</td>
                      <td className="num">{r.confidence == null ? '-' : <strong>{pct(r.confidence, 1)}</strong>}</td>
                      <td className="num small">{r.ci95 ? `${signed(r.ci95[0])} to ${signed(r.ci95[1])}` : '-'}</td>
                    </>
                  )}
                  {revenue.some((x) => x > 0) && <td className="num">{revenue[i].toLocaleString('en', { maximumFractionDigits: 2 })}</td>}
                  <td><VerdictBadge v={r.verdict} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {mode === 'bayesian' && <p className="small muted" style={{ marginTop: 10, marginBottom: 0 }}>Win at ≥ {WIN_THRESHOLD * 100}% probability to beat control, loss at ≤ {LOSS_THRESHOLD * 100}%, flat in between.</p>}
          {mode === 'frequentist' && <p className="small muted" style={{ marginTop: 10, marginBottom: 0 }}>Two-sided two-proportion z-test at 95% confidence.</p>}
        </div>
      ))}

      {primary && (
        <div className="panel">
          <h2>Cumulative conversion rate: {primary.name}</h2>
          <CumulativeChart days={chart.days} series={chart.series} />
        </div>
      )}

      {lines.length > 0 && (
        <div className="panel">
          <h2>Result lines for the deck</h2>
          <p className="small muted">In the team format, with our own Bayesian probability.</p>
          <CopyBox text={lines.join('\n')} />
        </div>
      )}
    </>
  );
}
