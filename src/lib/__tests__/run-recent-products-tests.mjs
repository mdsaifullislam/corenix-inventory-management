/**
 * Unit tests for src/lib/recent-products.ts (recently viewed list).
 * Run: node src/lib/__tests__/run-recent-products-tests.mjs
 */
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const libDir = join(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'bytex-recent-tests-'));
execSync(
  `npx tsc ${join(libDir, 'recent-products.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { mergeRecentProduct, parseRecentProducts } = require(join(outDir, 'recent-products.js'));

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };

const a = { id: 1, name: 'A', slug: 'a' };
const b = { id: 2, name: 'B', slug: 'b' };
ok(mergeRecentProduct([], a)[0].id === 1, 'first saved');
ok(mergeRecentProduct([a], b).map((x) => x.id).join() === '2,1', 'latest first');
ok(mergeRecentProduct([b, a], a).map((x) => x.id).join() === '1,2', 're-press moves to top, deduped');
let list = [];
for (let i = 1; i <= 10; i++) list = mergeRecentProduct(list, { id: i, name: `P${i}`, slug: `p${i}` });
ok(list.length === 8 && list[0].id === 10 && list[7].id === 3, 'capped at 8');
ok(mergeRecentProduct([a], { id: 0, name: 'X', slug: 'x' }).length === 1, 'invalid id ignored');
ok(parseRecentProducts('not json').length === 0, 'bad json empty');
ok(parseRecentProducts(JSON.stringify([a, { id: 'x' }, null])).length === 1, 'invalid rows dropped');

console.log(`recent-products tests: ${n}/${n} pass`);
