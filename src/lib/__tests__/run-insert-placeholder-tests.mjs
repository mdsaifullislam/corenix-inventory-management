// Static check: every `INSERT INTO t (cols...) VALUES (vals...)` in src
// must have the same number of target columns and value expressions.
// Catches "INSERT has more target columns than expressions" at test time
// instead of in front of the user. Run: node src/lib/__tests__/run-insert-placeholder-tests.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../', import.meta.url).pathname;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

// Split on commas that are not inside parens or single-quoted strings.
function splitTop(s) {
  const out = [];
  let depth = 0, quoted = false, cur = '';
  for (const ch of s) {
    if (ch === "'") quoted = !quoted;
    if (!quoted) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

let checked = 0;
const failures = [];
for (const file of walk(root)) {
  const txt = readFileSync(file, 'utf8');
  const re = /INSERT INTO (\w+)\s*\(([\s\S]*?)\)\s*VALUES\s*\(/g;
  let m;
  while ((m = re.exec(txt))) {
    // Dynamic multi-row inserts (VALUES ${values}) and INSERT ... SELECT
    // have no literal VALUES (...) list; the regex then spans into a
    // later statement. A real column list never contains a backtick or
    // semicolon, so skip those false matches.
    if (m[2].includes('`') || m[2].includes(';') || /\b(SELECT|VALUES|INSERT)\b/.test(m[2])) continue;
    // Find the matching close paren of the VALUES list.
    let i = re.lastIndex, depth = 1, j = i;
    while (j < txt.length && depth > 0) {
      if (txt[j] === '(') depth++;
      else if (txt[j] === ')') depth--;
      j++;
    }
    const cols = splitTop(m[2]);
    const vals = splitTop(txt.slice(i, j - 1));
    checked++;
    if (cols.length !== vals.length) {
      failures.push(`${file.replace(root, 'src/')} INSERT INTO ${m[1]}: ${cols.length} columns vs ${vals.length} values`);
    }
  }
}

if (failures.length) {
  console.error(`FAIL ${failures.length}/${checked} inserts mismatched:`);
  for (const f of failures) console.error(' -', f);
  process.exit(1);
}
console.log(`insert-placeholder tests: ${checked}/${checked} inserts balanced`);
