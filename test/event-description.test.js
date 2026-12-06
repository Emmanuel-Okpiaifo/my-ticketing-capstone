import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { closeDatabase, openDatabase } from '../src/db/connection.js';
import { createSQLiteRepository } from '../src/repositories/sqlite.js';

test('opening an existing events table adds a blank description without losing the event', async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'ticketing-event-description-'));
  const databasePath = path.join(directory, 'ticketing.db');

  try {
    const legacyDatabase = new DatabaseSync(databasePath);
    legacyDatabase.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL
      );
      CREATE TABLE events (
        id TEXT PRIMARY KEY,
        organizer_id TEXT NOT NULL,
        title TEXT NOT NULL,
        city TEXT NOT NULL,
        venue TEXT NOT NULL,
        starts_at TEXT NOT NULL,
        published INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO users (id, name, email, role)
      VALUES ('organizer-1', 'Organizer', 'organizer@example.test', 'organizer');
      INSERT INTO events (id, organizer_id, title, city, venue, starts_at, published)
      VALUES ('event-1', 'organizer-1', 'Existing Meetup', 'Lagos', 'Main Hall', '2027-01-01T10:00:00Z', 1);
    `);
    legacyDatabase.close();

    const database = openDatabase(databasePath);
    try {
      const event = await createSQLiteRepository(database).getEvent('event-1');
      assert.equal(event.title, 'Existing Meetup');
      assert.equal(event.description, '');
    } finally {
      closeDatabase(database);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
