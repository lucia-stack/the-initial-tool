import { notFound } from 'next/navigation';
import { q } from '@/lib/db';
import { normalizeExperiment } from '@/lib/types';
import { setStatus, resetData, duplicateExperiment, deleteExperiment } from '@/lib/actions';
import ExperimentForm from '@/app/components/ExperimentForm';
import ConfirmButton from '@/app/components/ConfirmButton';

export const dynamic = 'force-dynamic';

function StatusButton({ id, status, label, ghost }: { id: string; status: string; label: string; ghost?: boolean }) {
  return (
    <form action={setStatus}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <button className={`btn ${ghost ? 'ghost' : ''}`}>{label}</button>
    </form>
  );
}

function previewUrl(pattern: string, domain: string, expId: string, varId: string) {
  // The URL pattern may be a full URL, a host + path, or just a path ("/pricing"): resolve it against the client's website.
  try {
    const site = domain ? (/^https?:\/\//.test(domain) ? domain : `https://${domain}`) : '';
    let base = '';
    if (pattern && !pattern.startsWith('/')) base = /^https?:\/\//.test(pattern) ? pattern : `https://${pattern}`;
    else if (site) base = new URL(pattern || '/', site).toString();
    if (!base) return null;
    const u = new URL(base);
    u.searchParams.set('ti_preview', `${expId}:${varId}`);
    return u.toString();
  } catch {
    return null;
  }
}

export default async function ExperimentPage({ params }: { params: { id: string } }) {
  const [row] = await q('select * from experiments where id = $1', [params.id]);
  if (!row) notFound();
  const exp = normalizeExperiment(row);
  const [client] = await q('select * from clients where id = $1', [exp.client_id]);
  const [{ n }] = await q<{ n: number }>("select count(*)::int as n from events where experiment_id = $1 and kind = 'visit'", [exp.id]);

  return (
    <>
      <div className="crumbs"><a href="/">Clients</a> / <a href={`/clients/${client.id}`}>{client.name}</a> /</div>
      <div className="spread">
        <div>
          <h1>{exp.name} <span className={`badge ${exp.status}`} style={{ verticalAlign: 'middle' }}>{exp.status}</span></h1>
          <p className="sub">{n.toLocaleString('en')} visitors{exp.started_at ? ` · started ${new Date(exp.started_at).toLocaleDateString('en-GB')}` : ''}
            {exp.ticket && <> · Airtable: {/^https?:\/\//.test(exp.ticket) ? <a href={exp.ticket} target="_blank" rel="noreferrer">open ticket</a> : exp.ticket}</>}</p>
        </div>
        <div className="row">
          <a className="btn ghost" href={`/experiments/${exp.id}/report`}>View report</a>
          {(exp.status === 'draft' || exp.status === 'paused') && <StatusButton id={exp.id} status="running" label={exp.status === 'paused' ? 'Resume' : 'Start test'} />}
          {exp.status === 'running' && <StatusButton id={exp.id} status="paused" label="Pause" ghost />}
          {(exp.status === 'running' || exp.status === 'paused') && <StatusButton id={exp.id} status="finished" label="Finish" ghost />}
        </div>
      </div>

      <div className="panel">
        <h2>QA preview</h2>
        <p className="small muted">These links force a variation for you only and send no data, so they work on drafts too. Remove the parameter, or open a private window, to see the page as a normal visitor.</p>
        <table>
          <tbody>
            {exp.variations.map((v) => {
              const url = previewUrl(exp.url_match === 'regex' ? '' : exp.url_pattern, client.domain, exp.id, v.id);
              return (
                <tr key={v.id}>
                  <td style={{ width: 200 }}><strong>{v.name}</strong></td>
                  <td>{url ? <a href={url} target="_blank" rel="noreferrer">{url}</a> : <span className="muted">Add <code>?ti_preview={exp.id}:{v.id}</code> to the test page URL</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ExperimentForm clientId={exp.client_id} experiment={exp} />

      <div className="panel" style={{ marginTop: 20 }}>
        <h2>Manage</h2>
        <div className="row">
          <form action={duplicateExperiment}><input type="hidden" name="id" value={exp.id} /><button className="btn ghost">Duplicate</button></form>
          <form action={resetData}><input type="hidden" name="id" value={exp.id} /><ConfirmButton className="btn danger" message="Delete all collected visitors and conversions for this test? This cannot be undone.">Reset data</ConfirmButton></form>
          <form action={deleteExperiment}><input type="hidden" name="id" value={exp.id} /><ConfirmButton className="btn danger" message="Delete this experiment and its data? This cannot be undone.">Delete experiment</ConfirmButton></form>
        </div>
      </div>
    </>
  );
}
