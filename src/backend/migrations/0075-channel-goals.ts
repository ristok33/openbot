import type { OpenBotMigration } from "./migration";

export const migration: OpenBotMigration = {
  version: 75,
  name: "channel-goals",
  up: (db) =>
    db.exec(`
      CREATE TABLE IF NOT EXISTS channel_goals (
        goal_id TEXT PRIMARY KEY NOT NULL,
        channel_id TEXT NOT NULL REFERENCES projection_channels(channel_id) DEFERRABLE INITIALLY DEFERRED,
        period TEXT NOT NULL,
        title TEXT NOT NULL,
        metric TEXT NOT NULL,
        baseline REAL NOT NULL,
        target REAL NOT NULL,
        actual REAL
      );
      CREATE INDEX IF NOT EXISTS channel_goals_period ON channel_goals(channel_id, period DESC, goal_id);
      CREATE TABLE IF NOT EXISTS channel_goal_jobs (
        thread_id TEXT PRIMARY KEY NOT NULL REFERENCES projection_threads(thread_id) ON DELETE CASCADE,
        goal_id TEXT NOT NULL REFERENCES channel_goals(goal_id) ON DELETE CASCADE,
        contribution TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS channel_goal_jobs_goal ON channel_goal_jobs(goal_id, thread_id);
    `),
};
