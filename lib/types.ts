export type Variation = {
  id: string;
  name: string;
  weight: number;      // % of test traffic
  control: boolean;
  css: string;         // injected as a <style> tag before paint
  js: string;          // runs once the DOM is ready
  redirect: string;    // split URL tests: URL to send this variation to
};

export type Goal = {
  id: string;
  name: string;
  type: 'pageview' | 'click' | 'custom';
  value: string;       // URL pattern, CSS selector, or event name
  match: 'contains' | 'exact' | 'starts_with' | 'regex';
  primary: boolean;
};

export type Experiment = {
  id: string;
  client_id: string;
  name: string;
  type: 'ab' | 'split_url' | 'aa';
  status: 'draft' | 'running' | 'paused' | 'finished';
  url_pattern: string;
  url_match: Goal['match'];
  device: 'all' | 'desktop' | 'mobile';
  traffic: number;
  hypothesis: string;
  ticket: string;      // Airtable record URL or ticket ID
  variations: Variation[];
  goals: Goal[];
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
};

export type Client = { id: string; name: string; domain: string; snippet_key: string; created_at: string };

export function parseJson<T>(v: unknown, fallback: T): T {
  if (v == null) return fallback;
  if (typeof v === 'string') {
    try { return JSON.parse(v) as T; } catch { return fallback; }
  }
  return v as T;
}

export function normalizeExperiment(row: any): Experiment {
  return { ...row, variations: parseJson(row.variations, []), goals: parseJson(row.goals, []) };
}
