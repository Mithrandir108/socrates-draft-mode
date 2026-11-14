// Control route, no secret: GET /.netlify/functions/access?check=1
// Says how many access codes this deploy reads and for whom, and whether the Claude key is present.
// NEVER returns a code or the key itself.
const { parseCodes, clean } = require("../lib/access");

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  if (event.httpMethod !== "GET" || q.check !== "1") return { statusCode: 404, body: "" };

  const codes = parseCodes(process.env.ACCESS_CODES);
  if (clean(process.env.ACCESS_CODE)) codes.push({ name: "guest (ACCESS_CODE)", code: "" });

  return {
    statusCode: 200,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify({
      count: codes.length,
      names: codes.map((c) => c.name),
      hasKey: !!process.env.ANTHROPIC_API_KEY,
    }),
  };
};
