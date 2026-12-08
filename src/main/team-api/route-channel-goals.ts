import { createHash } from "node:crypto";
import { canAdministerServer } from "@openbot/contracts/ipc";
import {
  CHANNEL_GOALS_CAPABILITY,
  CHANNEL_GOALS_ROUTES,
  isChannelGoalDraft,
} from "@openbot/contracts/team-protocol/channel-goals-v1";
import { sourceText } from "@openbot/i18n/source";
import { redactSecrets } from "@openbot/logging";
import type { ChannelService } from "../../backend/channel-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAgentTasks } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { memberSender, readJson, requireAgentLevel, requireListedAgent, stringField } from "./request-helpers";
import { requireVisibleChannel } from "./route-channels";

export async function routeChannelGoals(
  context: TeamApiRequestContext,
  channels: ChannelService | undefined,
  tasks: TeamApiAgentTasks | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, member, request, json, capabilities } = context;
  const path = url.pathname;
  if (method !== "POST" || !Object.values(CHANNEL_GOALS_ROUTES).some((route) => route === path)) return "unmatched";
  if (!channels || !tasks || !capabilities.has(CHANNEL_GOALS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.hostUpdateRequired"));
  const body = await readJson(request);
  const channelId = stringField(body, "channelId");
  const admin = canAdministerServer(member.role);
  requireVisibleChannel(channels, channelId, admin ? new Set() : hiddenAgentIds);
  if (!channels.store.exists(channelId)) throw new HttpError(404, sourceText("error.backend.channelNotFound"));
  const goals = channels.store.goals;
  if (path === CHANNEL_GOALS_ROUTES.list) return json(200, goals.list(channelId).slice(0, 120));
  const goalId = stringField(body, "goalId");
  if (path === CHANNEL_GOALS_ROUTES.save) {
    if (!admin) throw new HttpError(403, sourceText("error.team.adminRequired"));
    if (!isChannelGoalDraft(body.draft)) throw new HttpError(400, sourceText("error.backend.channelGoalInvalid"));
    const saved = goals.save(channelId, goalId, body.draft);
    if (!saved) throw new HttpError(409, sourceText("error.backend.channelGoalUnavailable"));
    return json(200, saved);
  }
  const goal = goals.get(channelId, goalId);
  if (!goal) throw new HttpError(404, sourceText("error.backend.channelGoalUnavailable"));
  const canView = (agentId: string) => !hiddenAgentIds.has(agentId) && context.agentLevel(agentId) !== "none";
  if (path === CHANNEL_GOALS_ROUTES.jobs) {
    const jobs = tasks
      .goalJobs(channelId, goalId, canView)
      .slice(0, 120)
      .map((job) => ({
        ...job,
        blocker: job.blocker === null ? null : redactSecrets(job.blocker),
        deliverable: job.deliverable === null ? null : redactSecrets(job.deliverable),
        progress: job.progress === null ? null : redactSecrets(job.progress),
      }));
    return json(200, jobs);
  }
  if (channels.store.get(channelId).archived) throw new HttpError(409, sourceText("error.backend.channelArchived"));
  const agentId = stringField(body, "agentId");
  if (!canView(agentId)) throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireListedAgent(tasks, agentId);
  requireAgentLevel(context, agentId, "chat");
  const contribution = stringField(body, "contribution", false, 2000).trim();
  const brief = stringField(body, "text", false, 12000).trim();
  if (!contribution || !brief) throw new HttpError(400, sourceText("error.backend.channelGoalJobInvalid"));
  const requestId = stringField(body, "requestId");
  const clientMessageId = createHash("sha256")
    .update(JSON.stringify([channelId, goalId, requestId]))
    .digest("hex");
  const text = `${brief}\n\nGoal: ${goal.title} (${goal.period}). Baseline: ${goal.baseline} ${goal.metric}. Target: ${goal.target} ${goal.metric}.\nContribution: ${contribution}`;
  const started = await runCauseEffect(
    tasks.startTask({ agentId, text, clientMessageId }, memberSender(member), undefined, context.fromChrome, {
      channelId,
      goalId,
      contribution,
    }),
  );
  context.sentMessage(clientMessageId);
  return json(200, { taskId: started.id });
}
