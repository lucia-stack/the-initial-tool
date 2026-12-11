import { notFound } from 'next/navigation';
import { q } from '@/lib/db';
import { deleteClient } from '@/lib/actions';
import { appOrigin } from '@/lib/origin';
import ConfirmButton from '@/app/components/ConfirmButton';

export const dynamic = 'force-dynamic';

const TYPE: Record<string, string> = { ab: 'A/B', split_url: 'Split URL', aa: 'A/A' };

export default async function ClientPage({ params }: { params: { id: string } }) {
  const [client] = await q('select * from clients where id = $1', [params.id]);
  if (!client) notFound();
  const experiments = await q(
    `select e.id, e.name, e.type, e.status, e.started_at, e.created_at,
       (select count(*)::int from events v where v.experiment_id = e.id and v.kind = 'visit') as visitors
     from experiments e where e.client_id = $1 order by e.created_at desc`,
    [params.id],
  );
  const snippet = `<script src="${appOrigin()}/api/snippet/${client.snippet_key}.js"></script>`;

  return (
    <>
      <div className="crumbs"><a href="/">Clients</a> /</div>
      <div className="spread">
        <div>
          <h1>{client.name}</h1>
          <p className="sub">{client.domain || 'No website set'}</p>
        </div>
        <a className="btn" href={`/experiments/new?client=${client.id}`}>+ New experiment</a>
      </div>

      <div className="panel">
        <h2>Experiments</h2>
        {experiments.length === 0 ? (
          <div className="empty">No experiments yet.</div>
        ) : (
          <table>
            <thead><tr><th>Name</th><th>Type</th><th>Status</th><th>Started</th><th className="num">Visitors</th><th></th></tr></thead>
            <tbody>
              {experiments.map((e: any) => (
                <tr key={e.id}>
                  <td><a href={`/experiments/${e.id}`}><strong>{e.name}</strong></a></td>
                  <td>{TYPE[e.type] || e.type}</td>
                  <td><span className={`badge ${e.status}`}>{e.status}</span></td>
                  <td className="muted">{e.started_at ? new Date(e.started_at).toLocaleDateString('en-GB') : '-'}</td>
                  <td className="num">{e.visitors.toLocaleString('en')}</td>
                  <td className="num"><a href={`/experiments/${e.id}/report`}>Report →</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel">
        <h2>Install the snippet</h2>
        <p>Add this line to every page of {client.domain || 'the client site'}, as high in the <code>&lt;head&gt;</code> as possible, without <code>async</code> or <code>defer</code>. Loading it synchronously is what prevents flicker.</p>
        <pre>{snippet}</pre>
        <p className="small muted">Custom goals: call <code>window.theInitial.track(&apos;purchase&apos;, 49.95)</code> from the client site. QA a variation without counting data with <code>?ti_preview=EXPERIMENT_ID:VARIATION_ID</code>; links are on each experiment page.</p>
        <p className="small muted">Using a tag manager? Put the snippet in a Custom HTML tag that fires on every page as early as possible. Expect some flicker that way.</p>
      </div>

      <form action={deleteClient} className="row" style={{ justifyContent: 'flex-end' }}>
        <input type="hidden" name="id" value={client.id} />
        <ConfirmButton className="linkbtn" message="Delete this client, all its experiments and all collected data? This cannot be undone.">Delete client and all its data</ConfirmButton>
      </form>
    </>
  );
}
