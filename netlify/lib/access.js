// Checks the visitor's access code. Shared by every function.
// ACCESS_CODES = "name:code,name:code" (one code per visitor). ";" or new lines also work as separators.
// ACCESS_CODE (one shared code) still works. No code configured at all: open prototype, visitor "anonymous".

// Removes what a copy-paste can hide: BOM, zero-width characters, non-breaking spaces, line breaks, tabs,
// and quotes around the whole value. Then trims.
function clean(s) {
  return String(s || "")
    .replace(/[\uFEFF\u200B-\u200D\u2060\u00AD]/g, "") // BOM and zero-width characters
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000\t\r\n]/g, " ") // odd spaces and line breaks become spaces
    .trim()
    .replace(/^["'\u201C\u201D\u2018\u2019]+|["'\u201C\u201D\u2018\u2019]+$/g, "") // quotes around
    .trim();
}

function parseCodes(raw) {
  return String(raw || "")
    .split(/[,;\r\n]+/)
    .map(clean)
    .filter(Boolean)
    .map((pair) => {
      const i = pair.lastIndexOf(":");
      return i > 0
        ? { name: clean(pair.slice(0, i)) || "guest", code: clean(pair.slice(i + 1)) }
        : { name: "guest", code: pair };
    })
    .filter((v) => v.code);
}

function checkAccess(event) {
  const given = clean((event.headers || {})["x-access-code"]);
  const list = parseCodes(process.env.ACCESS_CODES);
  const single = clean(process.env.ACCESS_CODE);
  if (single) list.push({ name: "guest", code: single });

  if (!list.length) return { ok: true, visitor: "anonymous" };
  const match = given && list.find((v) => v.code === given);
  return match ? { ok: true, visitor: match.name } : { ok: false, visitor: null };
}

module.exports = { checkAccess, parseCodes, clean };
