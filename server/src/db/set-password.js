#!/usr/bin/env node

/**
 * Set (or reset) the password of an existing account, optionally granting ADMIN.
 *
 * Usage (on the server):
 *   docker compose exec server node src/db/set-password.js <email> [--admin]
 *
 * The password is read from the ALUMNI_NEW_PASSWORD env var, or asked for interactively,
 * so it never ends up in shell history.
 */

require('dotenv').config({ quiet: true });
const readline = require('readline');
const db = require('../db');
const { hashPassword, validatePassword } = require('../utils/password');

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // Hide typed characters.
  rl._writeToOutput = function (s) {
    if (s.includes(question)) rl.output.write(s);
  };
  return new Promise((resolve) => rl.question(question, (answer) => {
    rl.close();
    process.stdout.write('\n');
    resolve(answer);
  }));
}

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((a) => !a.startsWith('--'));
  const makeAdmin = args.includes('--admin');

  if (!email) {
    console.error('Usage: node src/db/set-password.js <email> [--admin]');
    process.exit(1);
  }

  const connected = await db.connectDb();
  if (!connected || !db.isDbConnected) {
    console.error('Could not connect to PostgreSQL. Run this inside the server container.');
    process.exit(1);
  }
  await db.initDb();

  const found = await db.query('SELECT id, name, role FROM users WHERE LOWER(email) = LOWER($1)', [email.trim()]);
  if (!found.rows.length) {
    console.error(`No account found for ${email}`);
    process.exit(1);
  }
  const user = found.rows[0];

  let password = process.env.ALUMNI_NEW_PASSWORD;
  if (!password) {
    password = await ask('New password: ');
    const again = await ask('Repeat password: ');
    if (password !== again) {
      console.error('Passwords do not match.');
      process.exit(1);
    }
  }

  const problem = validatePassword(password);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }

  const hash = await hashPassword(password);
  if (makeAdmin) {
    await db.query('UPDATE users SET password_hash = $2, role = $3, updated_at = NOW() WHERE id = $1', [user.id, hash, 'ADMIN']);
  } else {
    await db.query('UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [user.id, hash]);
  }

  console.log(`Password set for ${user.name} <${email}>${makeAdmin ? ' (role: ADMIN)' : ` (role: ${user.role})`}.`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Failed:', err.message);
  process.exit(1);
});
