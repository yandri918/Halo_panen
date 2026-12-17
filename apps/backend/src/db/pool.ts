import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

const { Pool } = pg;

export function getDatabaseUrl(): string {
  const url =
    (process.env.VITEST ? process.env.TEST_DATABASE_URL : undefined) || process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not configured in .env');
  }
  return url;
}

export const pool = new Pool({
  connectionString: getDatabaseUrl(),
});
