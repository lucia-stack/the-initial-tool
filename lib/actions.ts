'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { q, newId } from './db';
import { SESSION_COOKIE, createSession, adminPassword } from './auth';
import { insertExperiment, patchExperiment, changeStatus } from './service';

// ---------- auth ----------
export async function login(_: unknown, form: FormData) {
  const pw = adminPassword();
  if (!pw) return { error: 'ADMIN_PASSWORD is not set on the server.' };
  if (String(form.get('password') || '') !== pw) return { error: 'Wrong password.' };
  cookies().set(SESSION_COOKIE, await createSession(), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 14 });
  redirect('/');
}

export async function logout() {
  cookies().delete(SESSION_COOKIE);
  redirect('/login');
}

// ---------- clients ----------
export async function createClient(form: FormData) {
  const name = String(form.get('name') || '').trim();
  if (!name) return;
  const id = newId();
  await q('insert into clients (id, name, domain, snippet_key) values ($1, $2, $3, $4)', [id, name, String(form.get('domain') || '').trim(), newId(16)]);
  redirect(`/clients/${id}`);
}

export async function deleteClient(form: FormData) {
  const id = String(form.get('id'));
  await q('delete from events where experiment_id in (select id from experiments where client_id = $1)', [id]);
  await q('delete from clients where id = $1', [id]);
  redirect('/');
}

// ---------- experiments ----------
export async function saveExperiment(_: unknown, form: FormData) {
  const input = {
    name: String(form.get('name') || ''),
    type: String(form.get('type') || 'ab') as any,
    url_pattern: String(form.get('url_pattern') || ''),
    url_match: String(form.get('url_match') || 'contains') as any,
    device: String(form.get('device') || 'all') as any,
    traffic: Number(form.get('traffic') || 100),
    hypothesis: String(form.get('hypothesis') || ''),
    ticket: String(form.get('ticket') || ''),
    variations: JSON.parse(String(form.get('variations') || '[]')),
    goals: JSON.parse(String(form.get('goals') || '[]')),
  };
  const id = String(form.get('id') || '');
  let newExpId = '';
  try {
    if (id) await patchExperiment(id, input);
    else newExpId = await insertExperiment(String(form.get('client_id')), input);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (newExpId) redirect(`/experiments/${newExpId}`);
  revalidatePath(`/experiments/${id}`);
  return { ok: true, id };
}

export async function setStatus(form: FormData) {
  const id = String(form.get('id'));
  await changeStatus(id, String(form.get('status')));
  revalidatePath(`/experiments/${id}`);
}

export async function resetData(form: FormData) {
  const id = String(form.get('id'));
  await q('delete from events where experiment_id=$1', [id]);
  await q("update experiments set started_at = case when status='running' then now() else null end, ended_at=null where id=$1", [id]);
  revalidatePath(`/experiments/${id}`);
}

export async function duplicateExperiment(form: FormData) {
  const id = String(form.get('id'));
  const copy = newId();
  await q(
    `insert into experiments (id, client_id, name, type, url_pattern, url_match, device, traffic, hypothesis, variations, goals, ticket)
     select $2, client_id, name || ' (copy)', type, url_pattern, url_match, device, traffic, hypothesis, variations, goals, ticket from experiments where id=$1`,
    [id, copy],
  );
  redirect(`/experiments/${copy}`);
}

export async function deleteExperiment(form: FormData) {
  const id = String(form.get('id'));
  const rows = await q<{ client_id: string }>('select client_id from experiments where id=$1', [id]);
  await q('delete from events where experiment_id=$1', [id]);
  await q('delete from experiments where id=$1', [id]);
  redirect(rows[0] ? `/clients/${rows[0].client_id}` : '/');
}
