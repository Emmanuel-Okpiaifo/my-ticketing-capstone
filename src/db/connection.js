import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_PATH = fileURLToPath(new URL('./schema.sql', import.meta.url));

export const ADDED_COLUMNS = [
  { table: 'users', column: 'password_hash', definition: 'TEXT' },
  { table: 'events', column: 'description', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'bookings', column: 'created_at', definition: 'TEXT' },
  { table: 'bookings', column: 'paid_at', definition: 'TEXT' },
  { table: 'bookings', column: 'cancelled_at', definition: 'TEXT' },
  { table: 'bookings', column: 'cancel_reason', definition: 'TEXT' },
  { table: 'bookings', column: 'refund_cents', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'bookings', column: 'checked_in_at', definition: 'TEXT' },
  { table: 'bookings', column: 'checked_in_by', definition: 'TEXT' },
];

export function openDatabase(databasePath) {
  if (typeof databasePath !== 'string' || databasePath.trim() === '') {
    throw new TypeError('Database path must be a non-empty string.');
  }
  if (databasePath !== ':memory:') {
    mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }

  const database = new DatabaseSync(databasePath);
  try {
    database.exec('PRAGMA foreign_keys = ON');
    database.exec(readFileSync(SCHEMA_PATH, 'utf8'));
    for (const { table, column, definition } of ADDED_COLUMNS) {
      const columns = database.prepare(`PRAGMA table_info(${table})`).all();
      if (!columns.some((entry) => entry.name === column)) {
        database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    }
    const migrationTime = new Date().toISOString();
    database.prepare('UPDATE bookings SET created_at = ? WHERE created_at IS NULL')
      .run(migrationTime);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

export function closeDatabase(database) {
  database.close();
}
