#!/usr/bin/env node
/**
 * Safe replacement for the old MySQL-era seed script.
 *
 * The previous version of this file created staff/customer accounts
 * with weak, published default passwords and demo catalogue data.
 * It has been removed entirely: never ship or restore it, and rotate
 * any credential that was ever created by it.
 *
 * `npm run db:seed` now only (re-)applies the PostgreSQL schema and
 * the password-free reference data (roles, branches, expense
 * categories) via scripts/init-db.js. It creates NO user accounts.
 * The first Super Admin is created only by `npm run db:init` from
 * ADMIN_EMAIL / ADMIN_PASSWORD supplied by the operator.
 */
'use strict';

const { main } = require('./init-db');

main({ seedOnly: true }).catch((err) => {
  console.error(`db:seed failed: ${err.message}`);
  process.exit(1);
});
