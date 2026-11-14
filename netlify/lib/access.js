// Checks the visitor's access code. Shared by every function.
// ACCESS_CODES = "name:code,name:code" (one code per visitor). ACCESS_CODE (one shared code) still works.
// No code configured at all: the prototype is open and the visitor is "anonymous".
function checkAccess(event) {
  const given = ((event.headers || {})["x-access-code"] || "").trim();
  const list = (process.env.ACCESS_CODES || "")
    .split(",")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const i = pair.lastIndexOf(":");
      return i > 0 ? { name: pair.slice(0, i).trim(), code: pair.slice(i + 1).trim() } : { name: "guest", code: pair };
    });
  if (process.env.ACCESS_CODE) list.push({ name: "guest", code: process.env.ACCESS_CODE.trim() });

  if (!list.length) return { ok: true, visitor: "anonymous" };
  const match = list.find((v) => v.code && v.code === given);
  return match ? { ok: true, visitor: match.name } : { ok: false, visitor: null };
}

module.exports = { checkAccess };
