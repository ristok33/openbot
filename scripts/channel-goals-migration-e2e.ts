import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withTransaction } from "../src/backend/database/sqlite-transaction";
import { migration } from "../src/backend/migrations/0075-channel-goals";

const database = new DatabaseSync(":memory:");
const output = resolve(import.meta.dirname, "../.openbot-build/channel-goals-migration-e2e");

try {
  database.exec(`
    CREATE TABLE projection_channels (channel_id TEXT PRIMARY KEY, channel_json TEXT NOT NULL);
    CREATE TABLE projection_threads (thread_id TEXT PRIMARY KEY, title TEXT NOT NULL);
    INSERT INTO projection_channels VALUES ('tpv-growth', '{}');
    INSERT INTO projection_threads VALUES ('job-1', 'Size failed rent payment recovery');
  `);

  assert.throws(
    () =>
      withTransaction(database, () => {
        migration.up(database, "2026-12-08T00:00:00.000Z");
        throw new Error("Stop the migration");
      }),
    /Stop the migration/,
  );
  assert.equal(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'channel_goals'").get(), undefined);

  withTransaction(database, () => migration.up(database, "2026-12-08T00:00:00.000Z"));
  assert.equal(
    database.prepare("SELECT title FROM projection_threads WHERE thread_id = 'job-1'").get()?.title,
    "Size failed rent payment recovery",
  );
  assert.equal(
    database.prepare("SELECT channel_json FROM projection_channels WHERE channel_id = 'tpv-growth'").get()
      ?.channel_json,
    "{}",
  );
  assert.throws(() => database.exec("INSERT INTO channel_goal_jobs VALUES ('job-1', 'missing', 'Recover payments')"));
  database.exec(`
    INSERT INTO channel_goals VALUES ('december-tpv', 'tpv-growth', '2026-12', 'December TPV', 'USD', 930000, 1300000, NULL);
    INSERT INTO channel_goal_jobs VALUES ('job-1', 'december-tpv', 'Size the payment recovery opportunity');
  `);
  withTransaction(database, () =>
    database.exec(`
    DELETE FROM projection_channels WHERE channel_id = 'tpv-growth';
    INSERT INTO projection_channels VALUES ('tpv-growth', '{}');
  `),
  );
  assert.equal(
    database.prepare("SELECT goal_id FROM channel_goal_jobs WHERE thread_id = 'job-1'").get()?.goal_id,
    "december-tpv",
  );
  assert.equal(database.prepare("SELECT target - baseline AS gap FROM channel_goals").get()?.gap, 370000);
  withTransaction(database, () =>
    database.exec(`
    DELETE FROM channel_goals WHERE channel_id = 'tpv-growth';
    DELETE FROM projection_channels WHERE channel_id = 'tpv-growth';
  `),
  );
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM channel_goal_jobs").get()?.count, 0);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM projection_threads").get()?.count, 1);
  assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(database.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, "report.json"), `${JSON.stringify({ passed: true, migration: migration.version })}\n`);
} finally {
  database.close();
}
