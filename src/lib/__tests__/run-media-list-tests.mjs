// Static guards for the Image Manager list performance fix: the list
// query must stay metadata-only with no per-row usage subqueries.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const shared = readFileSync(new URL('../../app/api/admin/media/_shared.ts', import.meta.url), 'utf8');
const serve = readFileSync(new URL('../../app/api/media/[id]/route.ts', import.meta.url), 'utf8');
let n = 0;
const ok = (name, fn) => { fn(); console.log(`ok ${++n} - ${name}`); };
ok('no per-row usageExpr subqueries remain', () => assert.ok(!shared.includes('usageExpr')));
ok('fileSelect never selects data_base64', () => {
  const body = shared.slice(shared.indexOf('export function fileSelect'), shared.indexOf('interface AssocInfo'));
  assert.ok(!body.includes('data_base64'));
});
ok('referenced counts use one regexp pass per column, cached', () => {
  assert.ok(shared.includes("regexp_matches(CAST(${c.column} AS TEXT), '/api/media/([0-9]+)', 'g')"));
  assert.ok(shared.includes('REF_CACHE_TTL_MS'));
});
ok('list defaults to 48 per page', () => assert.ok(shared.includes('defaults.perPage || 48')));
ok('thumb urls request webp variant', () => assert.ok(shared.includes('variant=thumb&format=webp')));
ok('serving route loads original data only after variant/ETag check', () => {
  assert.ok(serve.indexOf('etagMatches') < serve.indexOf('SELECT data_base64 FROM media_files'));
});
ok('folder view includes descendants and category-tree aliases', () => {
  assert.ok(shared.includes('export function folderViewIds'));
  assert.ok(shared.includes("variants.add(normalize(`products/${clean}`))"));
  assert.ok(shared.includes('mf.folder_id IN (${ids.map'));
  assert.ok(!shared.includes("where.push('mf.folder_id = ?')"));
});
ok('external/local product images import into media rows on save', () => {
  const media = readFileSync(new URL('../media.ts', import.meta.url), 'utf8');
  assert.ok(media.includes('importProductImageUrl'));
  assert.ok(media.includes('assertPublicImageUrl'));
  assert.ok(media.includes("nextValue.split(url).join(`/api/media/${mediaId}`)"));
});
console.log(`\nAll ${n} media list tests passed.`);
