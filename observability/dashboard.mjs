#!/usr/bin/env node
// Creates the Langfuse dashboard once: quality, missed handoffs, latency, volume. Safe to run again.
// The dashboard API is marked unstable by Langfuse, so a refusal is printed & never blocks a run.
import { readFileSync } from 'node:fs';

const { agent } = JSON.parse(readFileSync(new URL('criteria.json', import.meta.url), 'utf8'));
const base = process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com';
const { LANGFUSE_PUBLIC_KEY: pk, LANGFUSE_SECRET_KEY: sk } = process.env;
if (!pk || !sk) { console.log('No Langfuse keys: no dashboard created.'); process.exit(0); }

async function call(method, path, body) {
  const res = await fetch(`${base}/api/public/unstable/${path}`, {
    method, signal: AbortSignal.timeout(20000),
    headers: { authorization: `Basic ${Buffer.from(`${pk}:${sk}`).toString('base64')}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

const mine = { column: 'traceName', operator: '=', type: 'string', value: agent };
const score = (name) => ({ column: 'name', operator: '=', type: 'string', value: name });
export const widgets = [
  { name: `${agent} · runs correct`, description: 'Share of runs that pass every code check', view: 'scores-boolean', metrics: [{ measure: 'value', agg: 'avg' }], filters: [mine, score('correct')], chartType: 'LINE_TIME_SERIES' },
  { name: `${agent} · handoffs missed`, description: 'Share of runs where a person was needed & not called. Target: 0', view: 'scores-boolean', metrics: [{ measure: 'value', agg: 'avg' }], filters: [mine, score('handoff_missed')], chartType: 'LINE_TIME_SERIES' },
  { name: `${agent} · fallback`, description: 'Share of runs without a usable model answer', view: 'scores-boolean', metrics: [{ measure: 'value', agg: 'avg' }], filters: [mine, score('fallback')], chartType: 'LINE_TIME_SERIES' },
  { name: `${agent} · model latency p95`, description: 'Slowest 5% of model calls', view: 'observations', metrics: [{ measure: 'latency', agg: 'p95' }], filters: [mine, { column: 'type', operator: '=', type: 'string', value: 'GENERATION' }], chartType: 'LINE_TIME_SERIES' },
].map((w) => ({ ...w, dimensions: [] }));

try {
  const name = `${agent} · reliability`;
  const { data = [] } = await call('GET', 'dashboards?limit=100');
  if (data.some((d) => d.name === name)) { console.log(`Dashboard "${name}" is already there.`); process.exit(0); }
  const made = [];
  for (const w of widgets) made.push(await call('POST', 'dashboard-widgets', w)); // widgets first: no empty dashboard if one is refused
  const d = await call('POST', 'dashboards', { name, description: 'Created from the repo: observability/dashboard.mjs' });
  for (const [i, w] of made.entries()) await call('POST', `dashboards/${d.id}/placements`, { type: 'widget', widgetId: w.id, x: (i % 2) * 6, y: Math.floor(i / 2) * 6, width: 6, height: 6 });
  console.log(`Dashboard "${name}" created with ${made.length} charts.`);
} catch (e) { console.log(`::warning::Langfuse dashboard not created. ${e.message}`); }
