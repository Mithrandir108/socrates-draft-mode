// A place for a monitoring tool to plug in. By default nothing is plugged: the step runs, nothing is sent.
// The eval harness plugs Langfuse here (observability/langfuse.mjs). The live site plugs nothing.
const { randomUUID } = require("node:crypto");

let hook = null;
exports.plug = (h) => { hook = h; };
// 1 step of the agent. meta: { name, type, input, model }. describe(result) says what to keep of the result.
exports.observe = (meta, fn, describe) => (hook ? hook.observe(meta, fn, describe) : fn());
// 1 id per request: the monitoring tool's own id when there is one, a new one otherwise.
exports.traceId = () => (hook && hook.traceId()) || randomUUID().replace(/-/g, "");
