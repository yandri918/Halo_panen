import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { getDatabaseUrl } from './pool.js';

const { Client } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../db/migrations');

async function ensureDatabaseExists(targetUrl: string): Promise<void> {
  const parsed = new URL(targetUrl);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName) {
    throw new Error('DATABASE_URL must include a database name.');
  }

  const adminUrl = new URL(targetUrl);
  adminUrl.pathname = '/postgres';

  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (exists.rowCount === 0) {
      // Safe identifier quoting for database creation
      const safeIdent = `"${dbName.replace(/"/g, '""')}"`;
      await admin.query(`CREATE DATABASE ${safeIdent}`);
      console.log(`Created database: ${dbName}`);
    } else {
      console.log(`Database already exists: ${dbName}`);
    }
  } finally {
    await admin.end();
  }
}

export async function runMigrations(): Promise<string[]> {
  const targetUrl = getDatabaseUrl();
  await ensureDatabaseExists(targetUrl);

  const client = new Client({ connectionString: targetUrl });
  await client.connect();
  try {
    const files = (await fs.readdir(MIGRATIONS_DIR))
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query(sql);
      console.log(`Applied migration: ${file}`);
    }

    const res = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
    );
    return res.rows.map((r) => r.tablename);
  } finally {
    await client.end();
  }
}

// Run when executed directly
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  runMigrations()
    .then((tables) => {
      console.log('Tables in public schema:', tables.join(', '));
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}
