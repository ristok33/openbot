import type { ChannelGoal, ChannelGoalDraft, ChannelGoalJobLink } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  databaseRow,
  databaseRows,
  optionalNumberColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "./database/database-rows";
import type { OpenBotDatabase } from "./openbot-database";

export class ChannelGoalStore {
  constructor(private readonly database: OpenBotDatabase) {}

  list(channelId: string): ChannelGoal[] {
    return databaseRows(
      this.database.connection
        .prepare("SELECT * FROM channel_goals WHERE channel_id = ? ORDER BY period DESC, goal_id")
        .all(channelId),
    ).map(decodeGoal);
  }

  get(channelId: string, goalId: string): ChannelGoal | null {
    const row = databaseRow(
      this.database.connection
        .prepare("SELECT * FROM channel_goals WHERE channel_id = ? AND goal_id = ?")
        .get(channelId, goalId),
    );
    return row && decodeGoal(row);
  }

  save(channelId: string, goalId: string, draft: ChannelGoalDraft): ChannelGoal | null {
    const row = databaseRow(
      this.database.connection
        .prepare(`
          INSERT INTO channel_goals (goal_id, channel_id, period, title, metric, baseline, target, actual)
          SELECT ?, channel_id, ?, ?, ?, ?, ?, ? FROM projection_channels
          WHERE channel_id = ? AND json_extract(channel_json, '$.archived') IS NOT 1
          ON CONFLICT(goal_id) DO UPDATE SET
            period = excluded.period, title = excluded.title, metric = excluded.metric,
            baseline = excluded.baseline, target = excluded.target, actual = excluded.actual
          WHERE channel_goals.channel_id = excluded.channel_id
          RETURNING *
        `)
        .get(goalId, draft.period, draft.title, draft.metric, draft.baseline, draft.target, draft.actual, channelId),
    );
    return row && decodeGoal(row);
  }

  jobs(channelId: string, goalId: string): { agentId: string; taskId: string; contribution: string }[] {
    return databaseRows(
      this.database.connection
        .prepare(`
          SELECT threads.agent_id, COALESCE(threads.legacy_task_id, threads.thread_id) AS task_id, jobs.contribution
          FROM channel_goals AS goals
          JOIN channel_goal_jobs AS jobs ON jobs.goal_id = goals.goal_id
          JOIN projection_agent_threads AS threads ON threads.thread_id = jobs.thread_id
          WHERE goals.channel_id = ? AND goals.goal_id = ? ORDER BY threads.created_at, threads.thread_id
        `)
        .all(channelId, goalId),
    ).map((row) => ({
      agentId: requiredStringColumn(row, "agent_id"),
      taskId: requiredStringColumn(row, "task_id"),
      contribution: requiredStringColumn(row, "contribution"),
    }));
  }

  forThread(threadId: string): ChannelGoalJobLink | null {
    const row = databaseRow(
      this.database.connection
        .prepare(`
          SELECT goals.channel_id, goals.goal_id, jobs.contribution FROM channel_goal_jobs AS jobs
          JOIN channel_goals AS goals ON goals.goal_id = jobs.goal_id WHERE jobs.thread_id = ?
        `)
        .get(threadId),
    );
    return (
      row && {
        channelId: requiredStringColumn(row, "channel_id"),
        goalId: requiredStringColumn(row, "goal_id"),
        contribution: requiredStringColumn(row, "contribution"),
      }
    );
  }
}

function decodeGoal(row: DynamicRecord): ChannelGoal {
  return {
    id: requiredStringColumn(row, "goal_id"),
    channelId: requiredStringColumn(row, "channel_id"),
    period: requiredStringColumn(row, "period"),
    title: requiredStringColumn(row, "title"),
    metric: requiredStringColumn(row, "metric"),
    baseline: requiredNumberColumn(row, "baseline"),
    target: requiredNumberColumn(row, "target"),
    actual: optionalNumberColumn(row, "actual"),
  };
}
