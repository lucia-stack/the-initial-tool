import { q } from '@/lib/db';
import { createClient } from '@/lib/actions';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const clients = await q(`
    select c.*,
      count(e.id) filter (where e.status = 'running')::int as running,
      count(e.id)::int as total
    from clients c left join experiments e on e.client_id = c.id
    group by c.id order by c.name`);
  return (
    <>
      <h1>Clients</h1>
      <p className="sub">Each client gets its own snippet and set of experiments.</p>
      <div className="grid2" style={{ gridTemplateColumns: '2fr 1fr', alignItems: 'start' }}>
        <div className="panel">
          {clients.length === 0 ? (
            <div className="empty">No clients yet. Add your first one on the right.</div>
          ) : (
            <table>
              <thead><tr><th>Client</th><th>Domain</th><th className="num">Running</th><th className="num">Tests</th></tr></thead>
              <tbody>
                {clients.map((c: any) => (
                  <tr key={c.id}>
                    <td><a href={`/clients/${c.id}`}><strong>{c.name}</strong></a></td>
                    <td className="muted">{c.domain}</td>
                    <td className="num">{c.running > 0 ? <span className="badge running">{c.running} live</span> : '0'}</td>
                    <td className="num">{c.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <form className="panel" action={createClient}>
          <h2>New client</h2>
          <div className="field"><label>Name</label><input name="name" required placeholder="Acme Insurance" /></div>
          <div className="field"><label>Website <span className="hint">(optional)</span></label><input name="domain" placeholder="www.acme.com" /></div>
          <button className="btn">Add client</button>
        </form>
      </div>
    </>
  );
}
