// Sends eval runs to Langfuse: 1 trace per run, 1 dataset, 1 experiment per trial, code scores on each trace.
// Without the 2 keys, everything runs locally and nothing is sent. If Langfuse fails, the evals still finish.
// Docs: https://langfuse.com/docs/evaluation/experiments/experiments-via-sdk
//       https://langfuse.com/docs/observability/sdk/instrumentation
const BASE_URL = process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com'; // EU region
const warn = (m) => console.error(`[langfuse] ${m}`);

/** Applies a text mask to every string inside a value. */
export function deepMask(v, mask) {
  if (typeof v === 'string') return mask(v);
  if (Array.isArray(v)) return v.map((x) => deepMask(x, mask));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepMask(x, mask)]));
  return v;
}

async function runLocal(jobs, concurrency, work) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) await work(jobs[next++]);
  }));
}

/**
 * agent: trace name & dataset name. mask: text -> text, applied to everything before it leaves the machine.
 * Returns { enabled, traceId(), observe(), runTrials(), finish() }. Same shape with or without keys.
 */
export async function connect({ agent, model, version, tags = [], mask = (s) => s, env = process.env } = {}) {
  const off = {
    enabled: false, urls: [], traceId: () => null,
    observe: (_meta, fn) => fn(),
    async runTrials(o) { return fill(o, emptyRows(o)); },
    async finish() {},
  };
  if (!env.LANGFUSE_PUBLIC_KEY || !env.LANGFUSE_SECRET_KEY) { warn('no keys: nothing is sent, the evals run locally.'); return off; }

  let sdk;
  try {
    const [client, otel, tracing, node] = await Promise.all([
      import('@langfuse/client'), import('@langfuse/otel'), import('@langfuse/tracing'), import('@opentelemetry/sdk-trace-node')]);
    sdk = { ...client, ...otel, ...tracing, ...node };
  } catch (e) { warn(`SDK not installed (npm ci --prefix observability): ${e.message}`); return off; }

  const keys = { publicKey: env.LANGFUSE_PUBLIC_KEY, secretKey: env.LANGFUSE_SECRET_KEY, baseUrl: BASE_URL };
  const processor = new sdk.LangfuseSpanProcessor({ ...keys, release: version, mask: ({ data }) => deepMask(data, mask) });
  const provider = new sdk.NodeTracerProvider({ spanProcessors: [processor] });
  provider.register();
  const client = new sdk.LangfuseClient(keys);

  const api = {
    enabled: true, urls: [], client,
    traceId: () => sdk.getActiveTraceId() ?? null,

    /** 1 step of the agent. meta: { name, type, input, model }. describe(result) -> { output, usageDetails, costDetails, level }. */
    observe({ name, type = 'span', input, model: m }, fn, describe = (r) => ({ output: r })) {
      return sdk.startActiveObservation(name, (o) => {
        o.update({ input, ...(m ? { model: m } : {}) });
        // A step stays sync or async, as the agent wrote it. A monitoring problem never breaks the agent.
        const keep = (r) => { try { o.update(describe(r) ?? {}); } catch (e) { warn(`${name}: ${e.message}`); } return r; };
        const broke = (e) => { o.update({ level: 'ERROR', statusMessage: e.message }); throw e; };
        let r;
        try { r = fn(); } catch (e) { broke(e); }
        return typeof r?.then === 'function' ? r.then(keep, broke) : keep(r);
      }, { asType: type });
    },

    async runTrials(o) {
      const rows = emptyRows(o);
      try {
        const dataset = await syncDataset(client, o);
        const wanted = new Set(o.cases.map((c) => itemId(o.dataset, c.id)));
        const items = dataset.items.filter((i) => wanted.has(i.id));
        const byItem = new Map(o.cases.map((c) => [itemId(o.dataset, c.id), c]));
        for (let t = 0; t < o.trials; t++) {
          const result = await client.experiment.run({
            name: o.dataset, runName: `${o.runName} · trial ${t + 1}`, data: items, maxConcurrency: o.concurrency ?? 1,
            metadata: { agent, model, version, trial: t + 1 },
            task: (item) => sdk.propagateAttributes({ traceName: agent, tags: [agent, ...tags], version }, async () => {
              const c = byItem.get(item.id);
              const r = await o.runOne(c, t);
              rows.get(c.id)[t] = { ...r, trace_id: api.traceId() };
              return o.toOutput(r);
            }),
            evaluators: [async ({ metadata }) => {
              const r = rows.get(metadata.case_id)[t];
              return o.toScores(byItem.get(itemId(o.dataset, metadata.case_id)), r);
            }],
          });
          if (result.experimentUrl) api.urls.push(result.experimentUrl);
        }
      } catch (e) { warn(`${e.message}. The missing runs are done locally.`); }
      return fill(o, rows);
    },

    async finish() {
      try { await client.score.flush(); await provider.forceFlush(); await client.shutdown?.(); await provider.shutdown(); }
      catch (e) { warn(`last send failed: ${e.message}`); }
    },
  };
  return api;
}

const emptyRows = (o) => new Map(o.cases.map((c) => [c.id, Array(o.trials).fill(null)]));

// Every case gets its N runs, whatever happened to Langfuse. A run that was already done is never done twice.
async function fill(o, rows) {
  const jobs = o.cases.flatMap((c) => rows.get(c.id).flatMap((r, t) => (r ? [] : [{ c, t }])));
  await runLocal(jobs, o.concurrency ?? 1, async ({ c, t }) => { rows.get(c.id)[t] = { trace_id: null, ...(await o.runOne(c, t)) }; });
  return rows;
}

/** Item ids are unique per Langfuse project, so they carry the dataset name. Same id = update, never a duplicate. */
export const itemId = (dataset, caseId) => `${dataset}:${caseId}`;

async function syncDataset(client, o) {
  await client.api.datasets.create({ name: o.dataset, description: o.description, metadata: { source: 'git', owner: 'Céos Advisory' } });
  for (const c of o.cases) {
    const { input, expectedOutput, metadata } = o.toItem(c);
    await client.dataset.createItem({ datasetName: o.dataset, id: itemId(o.dataset, c.id), input, expectedOutput, metadata: { case_id: c.id, ...metadata } });
  }
  return client.dataset.get(o.dataset);
}

export const yes = (name, value, comment) => ({ name, value: value ? 1 : 0, dataType: 'BOOLEAN', ...(comment ? { comment } : {}) });
export const num = (name, value) => (value == null ? [] : [{ name, value, dataType: 'NUMERIC' }]);
