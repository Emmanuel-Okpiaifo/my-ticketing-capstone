import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeDatabase, openDatabase } from '../src/db/connection.js';
import { createSQLiteRepository } from '../src/repositories/sqlite.js';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('seed assigns the demo staff account to each seed event, including an existing seed database', async () => {
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'ticketing-seed-'));
  const databasePath = path.join(temporaryDirectory, 'ticketing.db');
  const env = {
    ...process.env,
    DATABASE_PATH: databasePath,
    SEED_PASSWORD: 'valid-test-seed-password',
  };

  try {
    for (let run = 0; run < 2; run += 1) {
      const result = spawnSync(process.execPath, ['scripts/seed.js'], {
        cwd: root,
        env,
        encoding: 'utf8',
      });
      assert.equal(result.status, 0, result.stderr);

      const database = openDatabase(databasePath);
      try {
        const repository = createSQLiteRepository(database);
        assert.equal((await repository.listEventsForStaff('seed-staff')).length, 11);
        const events = await repository.listEvents();
        assert.equal(events.length, 11);
        assert.ok(events.every((event) => event.description.trim().length > 40));
      } finally {
        closeDatabase(database);
      }
    }
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});

test('an empty SEED_PASSWORD uses a generated value instead of an empty password', () => {
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'ticketing-empty-seed-password-'));
  const databasePath = path.join(temporaryDirectory, 'ticketing.db');
  try {
    const result = spawnSync(process.execPath, ['scripts/seed.js'], {
      cwd: root,
      env: {
        ...process.env,
        DATABASE_PATH: databasePath,
        SEED_PASSWORD: '',
      },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Generated seed password \(shown once\): \S+/);
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});


