import { notFound } from 'next/navigation';
import { q } from '@/lib/db';
import ExperimentForm from '@/app/components/ExperimentForm';

export const dynamic = 'force-dynamic';

export default async function NewExperiment({ searchParams }: { searchParams: { client?: string } }) {
  const [client] = await q('select * from clients where id = $1', [searchParams.client || '']);
  if (!client) notFound();
  return (
    <>
      <div className="crumbs"><a href="/">Clients</a> / <a href={`/clients/${client.id}`}>{client.name}</a> /</div>
      <h1>New experiment</h1>
      <p className="sub">It is saved as a draft. Nothing runs for visitors until you start it.</p>
      <ExperimentForm clientId={client.id} />
    </>
  );
}
