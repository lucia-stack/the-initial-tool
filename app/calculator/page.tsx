'use client';

import { useMemo, useState } from 'react';
import { bayesian, frequentist, srm, testDuration, mdeByWeek, yearlyContribution, WIN_THRESHOLD, LOSS_THRESHOLD } from '@/lib/stats';

const pct = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? '-' : `${(x * 100).toFixed(d)}%`);
const signed = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? '-' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`);
const num = (n: number) => (Number.isFinite(n) ? Math.round(n).toLocaleString('en') : '-');

type Row = { name: string; visitors: number; conversions: number };

export default function Calculator() {
  // ---- results ----
  const [mode, setMode] = useState<'bayesian' | 'frequentist'>('bayesian');
  const [rows, setRows] = useState<Row[]>([
    { name: 'Control', visitors: 10000, conversions: 500 },
    { name: 'Variant 1', visitors: 10000, conversions: 545 },
  ]);
  const [days, setDays] = useState(14);
  const arms = rows.map((r) => ({ ...r, conversions: Math.min(r.conversions, r.visitors) }));
  const valid = arms.every((a) => a.visitors > 0);
  const bayes = useMemo(() => (valid ? bayesian(arms, 100_000) : []), [JSON.stringify(arms)]); // eslint-disable-line react-hooks/exhaustive-deps
  const freq = useMemo(() => (valid ? frequentist(arms) : []), [JSON.stringify(arms)]); // eslint-disable-line react-hooks/exhaustive-deps
  const ratio = valid ? srm(arms.map((a) => a.visitors), arms.map(() => 1)) : null;
  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  // ---- planning ----
  const [baseline, setBaseline] = useState(3);
  const [mde, setMde] = useState(10);
  const [variants, setVariants] = useState(1);
  const [daily, setDaily] = useState(2000);
  const [confidence, setConfidence] = useState(95);
  const [aov, setAov] = useState(75);
  const plan = testDuration(baseline / 100, mde / 100, daily, variants, confidence / 100, 0.8);
  const weeks = mdeByWeek(baseline / 100, daily, variants, confidence / 100, 0.8, 6);
  const contribution = yearlyContribution(daily, baseline / 100, mde / 100, aov);

  return (
    <>
      <h1>Calculator</h1>
      <p className="sub">The Initial A/B test calculator: results, sample size, test duration, MDE and contribution.</p>

      <div className="panel">
        <div className="spread">
          <h2>Test results</h2>
          <div className="tabs">
            <a href="#" className={mode === 'bayesian' ? 'on' : ''} onClick={(e) => { e.preventDefault(); setMode('bayesian'); }}>Bayesian</a>
            <a href="#" className={mode === 'frequentist' ? 'on' : ''} onClick={(e) => { e.preventDefault(); setMode('frequentist'); }}>Frequentist</a>
          </div>
        </div>
        <table>
          <thead>
            <tr><th>Variation</th><th>Users / sessions</th><th>Conversions</th><th className="num">Conv. rate</th><th className="num">Uplift</th>
              <th className="num">{mode === 'bayesian' ? 'P(beat control)' : 'Confidence'}</th><th style={{ width: 160 }}>{mode === 'bayesian' ? 'P(winner)' : 'p-value'}</th><th>Verdict</th><th></th></tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const b = bayes[i], f = freq[i];
              const verdict = mode === 'bayesian' ? b?.verdict : f?.verdict;
              return (
                <tr key={i}>
                  <td><input value={r.name} onChange={(e) => update(i, { name: e.target.value })} style={{ maxWidth: 140 }} /></td>
                  <td><input type="number" min={0} value={r.visitors} onChange={(e) => update(i, { visitors: Number(e.target.value) })} style={{ maxWidth: 130 }} /></td>
                  <td><input type="number" min={0} value={r.conversions} onChange={(e) => update(i, { conversions: Number(e.target.value) })} style={{ maxWidth: 120 }} /></td>
                  <td className="num">{pct(b?.cr)}</td>
                  <td className="num">{signed(b?.uplift)}</td>
                  <td className="num"><strong>{mode === 'bayesian' ? pct(b?.probBeatControl, 1) : pct(f?.confidence, 1)}</strong></td>
                  <td>
                    {mode === 'bayesian'
                      ? <div className="row" style={{ flexWrap: 'nowrap', gap: 8 }}><div className="bar" style={{ flex: 1 }}><div style={{ width: `${(b?.probBest || 0) * 100}%` }} /></div><span className="small">{pct(b?.probBest, 0)}</span></div>
                      : <span className="small">{f?.pValue == null ? '-' : f.pValue.toFixed(4)}</span>}
                  </td>
                  <td>{verdict ? <span className={`badge ${verdict}`}>{verdict}</span> : <span className="muted small">control</span>}</td>
                  <td>{i > 1 && <button className="linkbtn" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>Remove</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="spread" style={{ marginTop: 14 }}>
          <div className="row">
            <button className="btn ghost small" onClick={() => setRows((rs) => [...rs, { name: `Variant ${rs.length}`, visitors: 10000, conversions: 500 }])}>+ Add variant</button>
            <label className="row" style={{ margin: 0, fontWeight: 400, gap: 6 }}>Test duration <input type="number" min={1} value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 80 }} /> days</label>
          </div>
          <span className="small muted">{mode === 'bayesian' ? `Win ≥ ${WIN_THRESHOLD * 100}% · Loss ≤ ${LOSS_THRESHOLD * 100}% · Flat in between` : 'Two-sided z-test, 95% confidence'}</span>
        </div>
        {ratio?.mismatch && <div className="flag error" style={{ marginTop: 12 }}>Sample ratio mismatch (p = {ratio.pValue.toExponential(2)}), assuming an even split. Check the setup.</div>}
        {days < 14 && <div className="flag warn" style={{ marginTop: 12 }}>Run at least 14 days (2 full weekly cycles).</div>}
      </div>

      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="panel">
          <h2>Sample size &amp; duration</h2>
          <div className="grid2">
            <div className="field"><label>Baseline conversion rate (%)</label><input type="number" step="0.1" value={baseline} onChange={(e) => setBaseline(Number(e.target.value))} /></div>
            <div className="field"><label>Minimum detectable effect (% relative)</label><input type="number" step="0.5" value={mde} onChange={(e) => setMde(Number(e.target.value))} /></div>
            <div className="field"><label>Number of variants <span className="hint">(excl. control)</span></label><input type="number" min={1} value={variants} onChange={(e) => setVariants(Math.max(1, Number(e.target.value)))} /></div>
            <div className="field"><label>Daily visitors <span className="hint">(whole test)</span></label><input type="number" value={daily} onChange={(e) => setDaily(Number(e.target.value))} /></div>
            <div className="field"><label>Confidence level (%)</label><input type="number" value={confidence} onChange={(e) => setConfidence(Number(e.target.value))} /></div>
            <div className="field"><label>Statistical power</label><input value="80%" disabled /></div>
          </div>
          <div className="grid3">
            <div className="stat"><div className="k">Per variation</div><div className="v">{num(plan.perGroup)}</div></div>
            <div className="stat"><div className="k">Total visitors</div><div className="v">{num(plan.total)}</div></div>
            <div className="stat"><div className="k">Duration</div><div className="v">{Number.isFinite(plan.days) ? `${plan.days} d` : '-'}</div></div>
          </div>
          {variants > 1 && <p className="small muted" style={{ marginTop: 10 }}>Bonferroni-corrected for {variants} variants.</p>}
        </div>

        <div className="panel">
          <h2>MDE by week</h2>
          <table>
            <thead><tr><th>Week</th><th className="num">Visitors / variation</th><th className="num">MDE</th></tr></thead>
            <tbody>
              {weeks.map((w) => (
                <tr key={w.week}><td>Week {w.week}</td><td className="num">{num(w.perGroup)}</td><td className="num"><strong>{Number.isFinite(w.mde) ? `${(w.mde * 100).toFixed(1)}%` : '-'}</strong></td></tr>
              ))}
            </tbody>
          </table>
          <h3 style={{ marginTop: 22 }}>Contribution</h3>
          <div className="row" style={{ marginBottom: 12 }}>
            <label style={{ margin: 0, fontWeight: 400 }}>Average order value</label>
            <input type="number" value={aov} onChange={(e) => setAov(Number(e.target.value))} style={{ width: 120 }} />
          </div>
          <p style={{ margin: 0 }}>A {mde}% uplift on {baseline}% baseline with {num(daily)} daily visitors is about <strong>{num(contribution.extraConversions)}</strong> extra conversions and <strong>{num(contribution.revenue)}</strong> extra revenue per year.</p>
        </div>
      </div>
    </>
  );
}
