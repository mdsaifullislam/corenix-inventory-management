#!/usr/bin/env node
/**
 * Set the Admin -> Database Tables password without putting it (or a
 * crackable hash of it) in git.
 *
 * Run:  node scripts/set-db-tables-password.mjs
 * It asks for the new password twice (input hidden), then prints one line
 * to paste into .env.local. The password itself is never printed, logged,
 * or written to a file by this script.
 */
import crypto from 'crypto';

function askHidden(prompt) {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    const stdin = process.stdin;
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n') {
        stdin.setRawMode?.(false);
        stdin.pause();
        stdin.off('data', onData);
        process.stdout.write('\n');
        resolve(value);
      } else if (ch === '\u0003') {
        process.exit(1);
      } else if (ch === '\u007f' || ch === '\b') {
        value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const password = await askHidden('New Database Tables password (12+ characters): ');
if (password.length < 12) {
  console.error('Too short — use at least 12 characters. Nothing changed.');
  process.exit(1);
}
const again = await askHidden('Type it again: ');
if (password !== again) {
  console.error('Passwords do not match. Nothing changed.');
  process.exit(1);
}

const N = 131072, r = 8, p = 1;
const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(password, salt, 64, { N, r, p, maxmem: 256 * 1024 * 1024 });
console.log('\nAdd this line to .env.local (replace any old one), then restart the dev server:\n');
// Colon separators, NOT $: Next.js expands $VAR in .env files, which would corrupt the hash.
console.log(`DB_TABLES_PASSWORD_HASH=scrypt:${N}:${r}:${p}:${salt.toString('hex')}:${hash.toString('hex')}`);
