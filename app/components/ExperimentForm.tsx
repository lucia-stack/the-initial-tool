'use client';

import { useState } from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { saveExperiment } from '@/lib/actions';
import type { Experiment, Goal, Variation } from '@/lib/types';

const uid = () => Math.random().toString(36).slice(2, 8);
const blankVariation = (name: string, control = false): Variation => ({ id: uid(), name, weight: 50, control, css: '', js: '', redirect: '' });

function SaveButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return <button className="btn" disabled={pending}>{pending ? 'Saving…' : label}</button>;
}

export default function ExperimentForm({ clientId, experiment }: { clientId: string; experiment?: Experiment }) {
  const [state, action] = useFormState(saveExperiment, null as null | { error?: string; ok?: boolean });
  const [type, setType] = useState<Experiment['type']>(experiment?.type || 'ab');
  const [variations, setVariations] = useState<Variation[]>(experiment?.variations?.length ? experiment.variations : [blankVariation('Control', true), blankVariation('Variant 1')]);
  const [goals, setGoals] = useState<Goal[]>(experiment?.goals?.length ? experiment.goals : [{ id: uid(), name: 'Primary goal', type: 'pageview', value: '', match: 'contains', primary: true }]);
  const running = experiment?.status === 'running';

  const updateV = (i: number, patch: Partial<Variation>) => setVariations((vs) => vs.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const updateG = (i: number, patch: Partial<Goal>) => setGoals((gs) => gs.map((g, j) => (j === i ? { ...g, ...patch } : patch.primary ? { ...g, primary: false } : g)));
  const evenSplit = (vs: Variation[]) => {
    const base = Math.floor(100 / vs.length);
    return vs.map((v, i) => ({ ...v, weight: i === 0 ? 100 - base * (vs.length - 1) : base }));
  };
  const totalWeight = variations.reduce((s, v) => s + Number(v.weight || 0), 0);

  return (
    <form action={action}>
      <input type="hidden" name="client_id" value={clientId} />
      {experiment && <input type="hidden" name="id" value={experiment.id} />}
      <input type="hidden" name="variations" value={JSON.stringify(variations)} />
      <input type="hidden" name="goals" value={JSON.stringify(goals)} />

      {running && <div className="flag warn">This test is live. Changing variations, goals or the split mid-test makes the results unreliable. Prefer duplicating it.</div>}

      <div className="panel">
        <h2>Setup</h2>
        <div className="grid2">
          <div className="field"><label>Name</label><input name="name" defaultValue={experiment?.name} required placeholder="Homepage hero CTA" /></div>
          <div className="field">
            <label>Type</label>
            <select name="type" value={type} onChange={(e) => setType(e.target.value as Experiment['type'])}>
              <option value="ab">A/B test (CSS / JS changes)</option>
              <option value="split_url">Split URL (redirect to another page)</option>
              <option value="aa">A/A test (tracking check)</option>
            </select>
          </div>
        </div>
        <div className="field"><label>Airtable ticket <span className="hint">(record URL or ID, e.g. BOLT-72)</span></label><input name="ticket" defaultValue={experiment?.ticket} placeholder="https://airtable.com/app…/tbl…/rec…" /></div>
        <div className="field"><label>Hypothesis</label><textarea name="hypothesis" defaultValue={experiment?.hypothesis} placeholder="Because we saw…, we expect that…, which we'll measure by…" /></div>
      </div>

      <div className="panel">
        <h2>Targeting</h2>
        <div className="grid3" style={{ gridTemplateColumns: '2fr 1fr 1fr' }}>
          <div className="field"><label>Page URL <span className="hint">(empty = every page)</span></label><input name="url_pattern" defaultValue={experiment?.url_pattern} placeholder="https://www.acme.com/pricing" /></div>
          <div className="field">
            <label>Match</label>
            <select name="url_match" defaultValue={experiment?.url_match || 'contains'}>
              <option value="contains">URL contains</option><option value="exact">URL is exactly</option>
              <option value="starts_with">URL starts with</option><option value="regex">URL matches regex</option>
            </select>
          </div>
          <div className="field">
            <label>Device</label>
            <select name="device" defaultValue={experiment?.device || 'all'}>
              <option value="all">All devices</option><option value="desktop">Desktop only</option><option value="mobile">Mobile only</option>
            </select>
          </div>
        </div>
        <div className="field" style={{ maxWidth: 240 }}>
          <label>Traffic in test <span className="hint">(% of matching visitors)</span></label>
          <input name="traffic" type="number" min={1} max={100} defaultValue={experiment?.traffic ?? 100} />
        </div>
      </div>

      <div className="panel">
        <div className="spread">
          <h2>Variations</h2>
          <div className="row">
            <span className={`small ${totalWeight === 100 ? 'muted' : ''}`} style={totalWeight === 100 ? {} : { color: 'var(--loss)' }}>Split total: {totalWeight}%</span>
            <button type="button" className="btn ghost small" onClick={() => setVariations(evenSplit)}>Split evenly</button>
            <button type="button" className="btn ghost small" onClick={() => setVariations((vs) => evenSplit([...vs, blankVariation(`Variant ${vs.length}`)]))}>+ Add variant</button>
          </div>
        </div>
        {variations.map((v, i) => (
          <div className="card-v" key={v.id}>
            <div className="grid3" style={{ gridTemplateColumns: '2fr 1fr auto' }}>
              <div className="field"><label>Name {v.control && <span className="badge" style={{ marginLeft: 6 }}>control</span>}</label><input value={v.name} onChange={(e) => updateV(i, { name: e.target.value })} /></div>
              <div className="field"><label>Traffic %</label><input type="number" min={0} max={100} value={v.weight} onChange={(e) => updateV(i, { weight: Number(e.target.value) })} /></div>
              <div className="field" style={{ alignSelf: 'end' }}>
                {!v.control && variations.length > 2 && <button type="button" className="linkbtn" onClick={() => setVariations((vs) => evenSplit(vs.filter((_, j) => j !== i)))}>Remove</button>}
              </div>
            </div>
            {!v.control && type === 'split_url' && (
              <div className="field"><label>Redirect to URL</label><input value={v.redirect} onChange={(e) => updateV(i, { redirect: e.target.value })} placeholder="https://www.acme.com/pricing-new" /></div>
            )}
            {!v.control && type === 'ab' && (
              <div className="grid2">
                <div className="field"><label>CSS <span className="hint">(applied before paint)</span></label><textarea className="code" value={v.css} onChange={(e) => updateV(i, { css: e.target.value })} placeholder=".hero h1 { font-size: 48px; }" /></div>
                <div className="field"><label>JavaScript <span className="hint">(runs on DOM ready)</span></label><textarea className="code" value={v.js} onChange={(e) => updateV(i, { js: e.target.value })} placeholder={"theInitial.waitFor('.hero h1', function (el) {\n  el.textContent = 'New headline';\n});"} /></div>
              </div>
            )}
            {v.control && <p className="small muted" style={{ margin: 0 }}>The original page, unchanged.</p>}
            {!v.control && type === 'aa' && <p className="small muted" style={{ margin: 0 }}>Identical to control. Used to check tracking and the split.</p>}
          </div>
        ))}
      </div>

      <div className="panel">
        <div className="spread">
          <h2>Goals</h2>
          <button type="button" className="btn ghost small" onClick={() => setGoals((gs) => [...gs, { id: uid(), name: `Goal ${gs.length + 1}`, type: 'click', value: '', match: 'contains', primary: false }])}>+ Add goal</button>
        </div>
        {goals.map((g, i) => (
          <div className="card-v" key={g.id}>
            <div className="grid4" style={{ gridTemplateColumns: '1.4fr 1fr 2fr auto' }}>
              <div className="field"><label>Name</label><input value={g.name} onChange={(e) => updateG(i, { name: e.target.value })} /></div>
              <div className="field">
                <label>Type</label>
                <select value={g.type} onChange={(e) => updateG(i, { type: e.target.value as Goal['type'] })}>
                  <option value="pageview">Visits a page</option><option value="click">Clicks an element</option><option value="custom">Custom event</option>
                </select>
              </div>
              <div className="field">
                <label>{g.type === 'pageview' ? 'URL contains / pattern' : g.type === 'click' ? 'CSS selector' : 'Event name'}</label>
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  {g.type === 'pageview' && (
                    <select style={{ width: 130 }} value={g.match} onChange={(e) => updateG(i, { match: e.target.value as Goal['match'] })}>
                      <option value="contains">contains</option><option value="exact">exact</option><option value="starts_with">starts with</option><option value="regex">regex</option>
                    </select>
                  )}
                  <input value={g.value} onChange={(e) => updateG(i, { value: e.target.value })} placeholder={g.type === 'pageview' ? '/thank-you' : g.type === 'click' ? '#buy-button, .cta' : 'purchase'} />
                </div>
              </div>
              <div className="field" style={{ alignSelf: 'end', minWidth: 120 }}>
                <label className="row" style={{ fontWeight: 400, gap: 6 }}>
                  <input type="radio" style={{ width: 'auto' }} checked={g.primary} onChange={() => updateG(i, { primary: true })} /> Primary
                </label>
                {goals.length > 1 && <button type="button" className="linkbtn" onClick={() => setGoals((gs) => gs.filter((_, j) => j !== i))}>Remove</button>}
              </div>
            </div>
          </div>
        ))}
      </div>

      {state?.error && <div className="flag error">{state.error}</div>}
      {state?.ok && <div className="flag ok">Saved. Live visitors get the change within about a minute.</div>}
      <div className="row"><SaveButton label={experiment ? 'Save changes' : 'Create experiment'} /></div>
    </form>
  );
}
