import { AGENT_TASK_HOLDS, AGENT_TASK_OUTCOMES, AGENT_TASK_STATES } from "../ipc-agent-tasks";
import type { ChannelGoal, ChannelGoalDraft, ChannelGoalJob } from "../ipc-chat-channels";
import { isDynamicRecord, isOneOf, isString } from "../runtime-values";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const CHANNEL_GOALS_CAPABILITY = "channel-goals-v1";
export const CHANNEL_GOALS_ROUTES = {
  list: "/v1/channel-goals/list",
  save: "/v1/channel-goals/save",
  jobs: "/v1/channel-goals/jobs",
  start: "/v1/channel-goals/start-job",
} as const;

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isChannelGoalDraft(value: unknown): value is ChannelGoalDraft {
  return (
    isDynamicRecord(value) &&
    isString(value.period) &&
    /^\d{4}-(0[1-9]|1[0-2])$/u.test(value.period) &&
    isString(value.title) &&
    value.title.trim().length > 0 &&
    value.title.length <= 120 &&
    isString(value.metric) &&
    value.metric.trim().length > 0 &&
    value.metric.length <= 40 &&
    finite(value.baseline) &&
    finite(value.target) &&
    value.baseline !== value.target &&
    (value.actual === null || finite(value.actual))
  );
}

function isChannelGoal(value: unknown): value is ChannelGoal {
  return isDynamicRecord(value) && isString(value.id) && isString(value.channelId) && isChannelGoalDraft(value);
}

function isChannelGoalJob(value: unknown): value is ChannelGoalJob {
  return (
    isDynamicRecord(value) &&
    isString(value.agentId) &&
    isString(value.taskId) &&
    isString(value.title) &&
    isOneOf(AGENT_TASK_STATES, value.state) &&
    (value.outcome === null || isOneOf(AGENT_TASK_OUTCOMES, value.outcome)) &&
    (value.hold === null || isOneOf(AGENT_TASK_HOLDS, value.hold)) &&
    isString(value.contribution) &&
    (value.progress === null || isString(value.progress)) &&
    (value.blocker === null || isString(value.blocker)) &&
    typeof value.needsHuman === "boolean" &&
    (value.deliverable === null || isString(value.deliverable))
  );
}

export function decodeChannelGoals(value: unknown): ChannelGoal[] {
  if (!Array.isArray(value) || !value.every(isChannelGoal)) throw new Error("Invalid channel goals.");
  return value;
}

export function decodeChannelGoalJobs(value: unknown): ChannelGoalJob[] {
  if (!Array.isArray(value) || !value.every(isChannelGoalJob)) throw new Error("Invalid channel goal jobs.");
  return value;
}

const numeric: AdminDecoder = (value) => {
  if (!finite(value)) throw new Error("Invalid goal value.");
  return value;
};
const draft = {
  period: string(7),
  title: string(120),
  metric: string(40),
  baseline: numeric,
  target: numeric,
  actual: nullable(numeric),
};
const scope = { channelId: identifier, goalId: identifier };
const job = fields({
  agentId: identifier,
  taskId: identifier,
  title: string(120),
  state: oneOf(...AGENT_TASK_STATES),
  outcome: nullable(oneOf(...AGENT_TASK_OUTCOMES)),
  hold: nullable(oneOf(...AGENT_TASK_HOLDS)),
  contribution: string(2000),
  progress: nullable(string(500)),
  blocker: nullable(string(2000)),
  needsHuman: boolean,
  deliverable: nullable(string(500)),
});

export const CHANNEL_GOALS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    CHANNEL_GOALS_ROUTES.list,
    adminRoute(
      fields({ channelId: identifier }),
      list(fields({ id: identifier, channelId: identifier, ...draft }), 120),
    ),
  ],
  [
    CHANNEL_GOALS_ROUTES.save,
    adminRoute(fields({ ...scope, draft: fields(draft) }), fields({ id: identifier, channelId: identifier, ...draft })),
  ],
  [CHANNEL_GOALS_ROUTES.jobs, adminRoute(fields(scope), list(job, 120))],
  [
    CHANNEL_GOALS_ROUTES.start,
    adminRoute(
      fields({ ...scope, agentId: identifier, requestId: identifier, contribution: string(2000), text: string(12000) }),
      fields({ taskId: identifier }),
    ),
  ],
]);
