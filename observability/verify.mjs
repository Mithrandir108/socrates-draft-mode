#!/usr/bin/env node
// Reads 1 trace back from Langfuse & checks what an auditor needs is really there. Usage: verify.mjs report.json
import { readFileSync } from 'node:fs';

const { audit } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const { LANGFUSE_PUBLIC_KEY: pk, LANGFUSE_SECRET_KEY: sk } = process.env;
const base = process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com';
if (!pk || !sk) { console.log('::warning::Langfuse check skipped: LANGFUSE_PUBLIC_KEY & LANGFUSE_SECRET_KEY are not set in this repo.'); process.exit(0); }
const id = audit.rows.flatMap((r) => r.runs).find((x) => x.trace_id)?.trace_id;
if (!id) { console.error('No run was traced. See the [langfuse] lines above.'); process.exit(1); }

const url = `${base}/api/public/v2/observations?traceId=${id}&fields=core,basic,io,model,usage,trace_context&limit=100`;
let rows = [];
for (let i = 0; i < 12 && !rows.length; i++) { // Langfuse needs a few seconds to index
  await new Promise((r) => setTimeout(r, 5000));
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { authorization: `Basic ${Buffer.from(`${pk}:${sk}`).toString('base64')}` } });
  if (!res.ok) { console.error(`Langfuse answered ${res.status}: ${(await res.text()).slice(0, 300)}`); process.exit(1); }
  rows = (await res.json()).data ?? [];
}
for (const o of rows) console.log(`${o.type} · ${o.name} · input ${o.input == null ? 'missing' : 'ok'} · output ${o.output == null ? 'missing' : 'ok'}`);
const has = (t) => rows.some((o) => o.type === t);
const checks = { 'trace found': rows.length > 0, 'model step typed as generation': has('GENERATION'), 'model name on it': rows.some((o) => o.type === 'GENERATION' && (o.providedModelName || o.model)), 'steps nested': rows.some((o) => o.parentObservationId) };
for (const [k, v] of Object.entries(checks)) console.log(`${v ? 'OK ' : 'KO '} ${k}`);
console.log(`Trace ${id}`);
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
