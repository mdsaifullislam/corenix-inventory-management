/**
 * Unit tests for src/lib/schema-ensure-shared.ts (DDL -> catalog check).
 * Run: node src/lib/__tests__/run-schema-ensure-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-schema-tests-'));
execSync(
  `npx tsc ${join(libDir, 'schema-ensure-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { ddlCheckForStatement, ddlAlreadySatisfied } = require(
  join(outDir, 'schema-ensure-shared.js')
);

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok -', name); };

check('create table -> relation', () =>
  assert.deepEqual(
    ddlCheckForStatement('CREATE TABLE IF NOT EXISTS cart_sessions (id SERIAL)'),
    { kind: 'relation', name: 'cart_sessions' }
  ));
check('create table public-qualified -> relation', () =>
  assert.deepEqual(
    ddlCheckForStatement('CREATE TABLE IF NOT EXISTS public.media_variants (id SERIAL)'),
    { kind: 'relation', name: 'media_variants' }
  ));
check('create index -> relation (index owned via table)', () =>
  assert.deepEqual(
    ddlCheckForStatement(
      'CREATE INDEX IF NOT EXISTS idx_cart_sessions_activity ON cart_sessions (last_activity_at DESC)'
    ),
    { kind: 'relation', name: 'idx_cart_sessions_activity' }
  ));
check('create unique index -> relation', () =>
  assert.equal(
    ddlCheckForStatement('CREATE UNIQUE INDEX IF NOT EXISTS idx_x ON t (c)').name,
    'idx_x'
  ));
check('create extension -> extension', () =>
  assert.deepEqual(ddlCheckForStatement('CREATE EXTENSION IF NOT EXISTS pg_trgm'), {
    kind: 'extension',
    name: 'pg_trgm',
  }));
check('alter add column -> columns', () =>
  assert.deepEqual(
    ddlCheckForStatement(
      'ALTER TABLE cart_sessions ADD COLUMN IF NOT EXISTS staff_user_id INTEGER'
    ),
    { kind: 'columns', table: 'cart_sessions', columns: ['staff_user_id'] }
  ));
check('alter add many columns -> all columns', () => {
  const c = ddlCheckForStatement(
    `ALTER TABLE public.media_files
       ADD COLUMN IF NOT EXISTS seo_filename VARCHAR(255),
       ADD COLUMN IF NOT EXISTS alt_text VARCHAR(500),
       ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP`
  );
  assert.equal(c.kind, 'columns');
  assert.deepEqual(c.columns, ['seo_filename', 'alt_text', 'deleted_at']);
});
check('alter column type -> columnType', () =>
  assert.deepEqual(
    ddlCheckForStatement('ALTER TABLE product_option_values ALTER COLUMN image_url TYPE TEXT'),
    {
      kind: 'columnType',
      table: 'product_option_values',
      column: 'image_url',
      dataType: 'text',
    }
  ));
check('mixed alter -> unknown (runs as written)', () =>
  assert.equal(
    ddlCheckForStatement(
      'ALTER TABLE t ADD COLUMN IF NOT EXISTS a TEXT, DROP CONSTRAINT IF EXISTS c'
    ).kind,
    'unknown'
  ));
check('non-DDL -> unknown', () =>
  assert.equal(ddlCheckForStatement('UPDATE offer_sections SET slug = NULL').kind, 'unknown'));

const catalog = {
  relations: new Set(['cart_sessions', 'idx_cart_sessions_activity']),
  extensions: new Set(['pg_trgm']),
  columns: new Map([
    ['cart_sessions.staff_user_id', 'integer'],
    ['product_option_values.image_url', 'text'],
    ['media_files.seo_filename', 'character varying'],
  ]),
};
check('existing index satisfied -> DDL skipped (no 42501)', () =>
  assert.equal(
    ddlAlreadySatisfied(
      ddlCheckForStatement(
        'CREATE INDEX IF NOT EXISTS idx_cart_sessions_activity ON cart_sessions (last_activity_at DESC)'
      ),
      catalog
    ),
    true
  ));
check('missing index not satisfied -> DDL runs', () =>
  assert.equal(
    ddlAlreadySatisfied(
      ddlCheckForStatement('CREATE INDEX IF NOT EXISTS idx_new ON cart_sessions (id)'),
      catalog
    ),
    false
  ));
check('existing column satisfied', () =>
  assert.equal(
    ddlAlreadySatisfied(
      ddlCheckForStatement(
        'ALTER TABLE cart_sessions ADD COLUMN IF NOT EXISTS staff_user_id INTEGER'
      ),
      catalog
    ),
    true
  ));
check('partially-added columns not satisfied', () =>
  assert.equal(
    ddlAlreadySatisfied(
      ddlCheckForStatement(
        'ALTER TABLE media_files ADD COLUMN IF NOT EXISTS seo_filename VARCHAR(255), ADD COLUMN IF NOT EXISTS alt_text VARCHAR(500)'
      ),
      catalog
    ),
    false
  ));
check('column already TEXT satisfied', () =>
  assert.equal(
    ddlAlreadySatisfied(
      ddlCheckForStatement(
        'ALTER TABLE product_option_values ALTER COLUMN image_url TYPE TEXT'
      ),
      catalog
    ),
    true
  ));
check('extension present satisfied', () =>
  assert.equal(
    ddlAlreadySatisfied(ddlCheckForStatement('CREATE EXTENSION IF NOT EXISTS pg_trgm'), catalog),
    true
  ));
check('unknown never satisfied', () =>
  assert.equal(ddlAlreadySatisfied({ kind: 'unknown' }, catalog), false));

console.log(`\n${passed} schema-ensure tests passed`);
