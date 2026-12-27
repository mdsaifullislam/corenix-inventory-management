#!/usr/bin/env node
/**
 * Fresh-install bootstrap for PostgreSQL.
 *
 *   npm run db:init
 *
 * What it does (all idempotent — safe to re-run):
 *   1. Connects using DATABASE_URL, or the PG* variables the app
 *      itself accepts (see src/lib/db.ts). Values are read from the
 *      environment, falling back to .env.local / .env in the repo
 *      root (Next.js loads those for the app; plain node does not).
 *      Secret values are never printed.
 *   2. Best-effort `CREATE EXTENSION pg_trgm` (search indexes).
 *      Failure is a warning, not fatal: search still works.
 *   3. Applies scripts/schema.pg.sql (CREATE ... IF NOT EXISTS only;
 *      never drops or alters existing data).
 *   4. Seeds the minimum reference data the app assumes:
 *      staff roles, branches (ids 1-4, because POS/notifications
 *      default to branch 2 = Shop 1), and expense categories.
 *      No products, customers, orders or demo data.
 *   5. Creates the first Super Admin from ADMIN_EMAIL /
 *      ADMIN_PASSWORD (optional ADMIN_NAME, ADMIN_PHONE).
 *      There is NO default password anywhere: if no Super Admin
 *      exists yet and ADMIN_EMAIL/ADMIN_PASSWORD are missing, or
 *      the password is shorter than 12 characters, this script
 *      fails without creating any user. If the admin already
 *      exists, the password is left untouched (re-running never
 *      resets credentials).
 *
 * Exit code is non-zero on any failure.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const ROOT = path.join(__dirname, '..');
const MIN_ADMIN_PASSWORD_LENGTH = 12;

/** Load KEY=VALUE pairs from .env.local / .env for vars not already set. */
function loadDotEnv() {
  for (const file of ['.env.local', '.env']) {
    let text;
    try {
      text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m || process.env[m[1]] !== undefined) continue;
      let value = m[2];
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[m[1]] = value;
    }
  }
}

function clientConfig() {
  if (process.env.DATABASE_URL) {
    return { connectionString: process.env.DATABASE_URL };
  }
  if (process.env.PGHOST || process.env.PGDATABASE || process.env.PGUSER) {
    return {
      host: process.env.PGHOST || '127.0.0.1',
      port: parseInt(process.env.PGPORT || '5432', 10),
      user: process.env.PGUSER || 'postgres',
      password: process.env.PGPASSWORD,
      database: process.env.PGDATABASE || 'corenix_db',
      ...(process.env.PGSSL === 'true'
        ? { ssl: { rejectUnauthorized: false } }
        : {}),
    };
  }
  throw new Error(
    'DATABASE_URL is not set (and no PG* variables either). ' +
      'Copy .env.example to .env.local, fill it in, then re-run. See INSTALL.md.'
  );
}

// Roles the code checks by slug (src/lib/permissions.ts, admin UI).
const ROLES = [
  ['Super Admin', 'super-admin', 'Full platform control over all locations, catalogues, finance, and settings'],
  ['Admin', 'admin', 'High-level business administration, approvals, and reports'],
  ['Shop Manager', 'shop-manager', 'Manages a specific shop branch operations, POS, and daily stock'],
  ['Shop Staff', 'shop-staff', 'Branch-specific sales operator and order processing'],
  ['Purchase Manager', 'purchase-manager', 'Procurement, supplier orders, and goods receiving'],
  ['Inventory Manager', 'inventory-manager', 'Warehouse management and stock transfers'],
  ['RMA Manager', 'rma-manager', 'Warranty handling, repair management, and RMA costs'],
  ['Technician', 'technician', 'Diagnosis, repair execution, and RMA testing'],
  ['SEO Manager', 'seo-manager', 'SEO landing pages, metadata, sitemaps, and search optimization'],
  ['Operator', 'operator', 'Data entry with change-request approval workflow'],
  ['HR Manager', 'hr-manager', 'Human Resources & Personnel Operations'],
];

// Branch ids are load-bearing: POS and notifications default to
// branch 2 (Shop 1) and branch 3 is Shop 2. Names/codes are generic
// placeholders — rename them in Admin -> Branches after install.
const BRANCHES = [
  [1, 'Main Warehouse', 'WH-MAIN', 'warehouse'],
  [2, 'Shop 1', 'SHOP-1', 'shop'],
  [3, 'Shop 2', 'SHOP-2', 'shop'],
  [4, 'RMA & Service Hub', 'RMA-HUB', 'rma_center'],
];

const EXPENSE_CATEGORIES = [
  ['Shop Rent & Utilities', 'RENT_UTIL'],
  ['Electricity & Power', 'ELECTRICITY'],
  ['Staff Salaries & Benefits', 'SALARY'],
  ['Packaging & Couriers', 'SHIPPING_PACK'],
  ['RMA Transport & Parts', 'RMA_EXP'],
  ['Digital Marketing & Ads', 'MARKETING'],
];

async function seedReferenceData(client) {
  for (const [name, slug, description] of ROLES) {
    await client.query(
      `INSERT INTO roles (name, slug, description, is_system)
       VALUES ($1, $2, $3, 1) ON CONFLICT DO NOTHING`,
      [name, slug, description]
    );
  }
  for (const [id, name, code, type] of BRANCHES) {
    await client.query(
      `INSERT INTO branches (id, name, code, type, address, phone)
       VALUES ($1, $2, $3, $4, '', '') ON CONFLICT DO NOTHING`,
      [id, name, code, type]
    );
  }
  // Explicit branch ids must not collide with the identity sequence.
  await client.query(
    `SELECT setval(pg_get_serial_sequence('branches', 'id'),
                   GREATEST((SELECT COALESCE(MAX(id), 1) FROM branches), 1))`
  );
  for (const [name, code] of EXPENSE_CATEGORIES) {
    await client.query(
      `INSERT INTO expense_categories (name, code)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [name, code]
    );
  }
}

async function ensureFirstAdmin(client) {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';

  const existing = await client.query(
    `SELECT u.id, u.email FROM users u
       JOIN roles r ON r.id = u.role_id
      WHERE r.slug = 'super-admin' AND u.status = 'active'
      ORDER BY u.id ASC LIMIT 1`
  );

  if (existing.rows.length > 0) {
    if (email && existing.rows[0].email.toLowerCase() !== email) {
      // A different ADMIN_EMAIL on re-run must not silently create a
      // second super admin or reset anything.
      console.log(
        'A Super Admin already exists; ADMIN_EMAIL differs, so nothing ' +
          'was changed. Create additional admins from Admin -> Users.'
      );
    } else {
      console.log('Super Admin already exists; leaving credentials untouched.');
    }
    return;
  }

  if (!email || !password) {
    throw new Error(
      'No Super Admin exists yet and ADMIN_EMAIL / ADMIN_PASSWORD are not set. ' +
        'There is no default password. Set both (password: at least ' +
        `${MIN_ADMIN_PASSWORD_LENGTH} characters) in the environment or ` +
        '.env.local, then re-run `npm run db:init`. See INSTALL.md.'
    );
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('ADMIN_EMAIL does not look like an email address.');
  }
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Error(
      `ADMIN_PASSWORD is too short (minimum ${MIN_ADMIN_PASSWORD_LENGTH} characters).`
    );
  }

  const role = await client.query(
    `SELECT id FROM roles WHERE slug = 'super-admin'`
  );
  if (role.rows.length === 0) {
    throw new Error('super-admin role missing after seeding; aborting.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const name = (process.env.ADMIN_NAME || 'Super Admin').trim() || 'Super Admin';
  const phone = (process.env.ADMIN_PHONE || '').trim() || null;

  const inserted = await client.query(
    `INSERT INTO users (name, email, phone, password_hash, role_id, branch_id, status)
     VALUES ($1, $2, $3, $4, $5, NULL, 'active')
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [name, email, phone, passwordHash, role.rows[0].id]
  );
  if (inserted.rows.length === 0) {
    throw new Error(
      'A user with ADMIN_EMAIL already exists but is not an active Super ' +
        'Admin. Resolve that account manually; no credentials were changed.'
    );
  }
  console.log(`Created first Super Admin: ${email}`);
  console.log(
    'Remove ADMIN_PASSWORD from .env.local / your shell now that the ' +
      'account exists; it is not needed to run the app.'
  );
}

async function main({ seedOnly = false } = {}) {
  loadDotEnv();
  const client = new Client(clientConfig());
  await client.connect();
  try {
    try {
      await client.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
    } catch (err) {
      console.warn(
        `Warning: could not create pg_trgm extension (${err.message}). ` +
          'Continuing; search will work without trigram indexes. ' +
          'Ask your DB provider / superuser to enable pg_trgm for best search.'
      );
    }

    const schemaPath = path.join(__dirname, 'schema.pg.sql');
    const schema = fs.readFileSync(schemaPath, 'utf8');
    // One multi-statement query = one implicit transaction in
    // PostgreSQL: a fresh install either gets the whole schema or
    // none of it.
    await client.query(schema);
    console.log('Schema applied (scripts/schema.pg.sql).');

    await seedReferenceData(client);
    console.log('Reference data seeded (roles, branches, expense categories).');

    if (seedOnly) {
      console.log('Seed-only mode: no user accounts created or changed.');
      return;
    }
    await ensureFirstAdmin(client);
    console.log('Database initialised. Next: npm run build && npm run start');
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`db:init failed: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { main };
