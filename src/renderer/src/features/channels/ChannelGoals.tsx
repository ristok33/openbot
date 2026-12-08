import type { AgentSummary, ChannelGoal, ChannelGoalDraft, ChannelGoalJob } from "@openbot/contracts/ipc";
import { markdownPlainText } from "@openbot/contracts/markdown-preview-text";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";

export interface GoalJobInput {
  agentId: string;
  requestId: string;
  text: string;
  contribution: string;
}

export interface ChannelGoalsPort {
  list(): Promise<ChannelGoal[]>;
  save(goalId: string, draft: ChannelGoalDraft): Promise<unknown>;
  jobs(goalId: string): Promise<ChannelGoalJob[]>;
  start(goalId: string, input: GoalJobInput): Promise<unknown>;
}

type GoalForm = { [K in keyof ChannelGoalDraft]: string };

const goalFields = [
  ["title", "channel.goals.name"],
  ["period", "channel.goals.period"],
  ["metric", "channel.goals.metric"],
  ["baseline", "channel.goals.baseline"],
  ["target", "channel.goals.target"],
  ["actual", "channel.goals.actual"],
] as const;

function goalFormDraft(form: GoalForm): ChannelGoalDraft {
  const { baseline, target, actual, ...draft } = form;
  return {
    ...draft,
    baseline: baseline.trim() ? Number(baseline) : Number.NaN,
    target: target.trim() ? Number(target) : Number.NaN,
    actual: actual.trim() ? Number(actual) : null,
  };
}

function ChannelGoalFields(props: { draft: GoalForm; update(field: keyof GoalForm, value: string): void }) {
  const { t } = useText();
  return (
    <For each={goalFields}>
      {([field, label]) => (
        <Field label={t(label)}>
          <Input
            value={props.draft[field]}
            required={field !== "actual"}
            onValueChange={(value) => props.update(field, value)}
          />
        </Field>
      )}
    </For>
  );
}

interface ChannelGoalsProps {
  api: ChannelGoalsPort;
  agents: readonly Pick<AgentSummary, "id" | "name">[];
  mayEdit: boolean;
  archived: boolean;
  onCreateGoal?(): void;
  requestedGoalId?: string | undefined;
  onRequestedGoalOpened?(): void;
  openJob(agentId: string, taskId: string): void;
}

function jobStatus(job: ChannelGoalJob) {
  if (job.needsHuman) return "channel.goals.needsYou";
  if (job.state === "closed") return "channel.goals.archived";
  if (job.state === "running") return "channel.goals.working";
  if (job.state === "queued") return "channel.goals.queued";
  if (job.outcome === "completed") return "channel.goals.done";
  if (job.outcome === "failed") return "channel.goals.failed";
  if (job.outcome === "interrupted") return "channel.goals.interrupted";
  return "channel.goals.waiting";
}

export function ChannelGoals(props: ChannelGoalsProps) {
  const { t, errorMessage } = useText();
  const [open, setOpen] = createSignal(false);
  const [dialogContent, setDialogContent] = createSignal<HTMLDivElement>();
  const [goals, setGoals] = createSignal<ChannelGoal[]>([]);
  const [jobs, setJobs] = createSignal<ChannelGoalJob[]>([]);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [edit, setEdit] = createSignal<{ id: string; draft: GoalForm } | null>(null);
  const [jobForm, setJobForm] = createSignal<GoalJobInput | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [refreshError, setRefreshError] = createSignal<string | null>(null);
  const current = () => goals().find((goal) => goal.id === selected());
  const options = () => props.agents.map((agent) => agent.id);
  const agentName = (id: string) => props.agents.find((agent) => agent.id === id)?.name ?? id;
  let reading = false;

  async function refresh() {
    if (reading || !open()) return;
    reading = true;
    try {
      setGoals(await props.api.list());
      const id = selected();
      if (id) {
        const next = await props.api.jobs(id);
        if (selected() === id) setJobs(next);
      }
      setRefreshError(null);
    } catch (failure) {
      setRefreshError(errorMessage(failure, t("channel.error.load")));
    } finally {
      reading = false;
    }
  }

  const timer = window.setInterval(() => {
    void refresh();
  }, 4000);
  onCleanup(() => window.clearInterval(timer));

  function show(next: boolean) {
    setOpen(next);
    setError(null);
    setRefreshError(null);
    if (next) void refresh();
  }

  async function mutate(operation: () => Promise<void>) {
    if (busy()) return;
    setBusy(true);
    setError(null);
    try {
      await operation();
      await refresh();
    } catch (failure) {
      setError(errorMessage(failure, t("channel.error.action")));
    } finally {
      setBusy(false);
    }
  }

  function pick(id: string | null) {
    setSelected(id);
    setJobs([]);
    setEdit(null);
    setJobForm(null);
    void refresh();
  }

  createEffect(
    () => props.requestedGoalId,
    (id) => {
      if (!id) return;
      pick(id);
      show(true);
      props.onRequestedGoalOpened?.();
    },
  );

  function editGoal(goal: ChannelGoal) {
    setEdit({
      id: goal.id,
      draft: {
        title: goal.title,
        period: goal.period,
        metric: goal.metric,
        baseline: String(goal.baseline),
        target: String(goal.target),
        actual: goal.actual === null ? "" : String(goal.actual),
      },
    });
  }

  function save() {
    const form = edit();
    if (!form) return;
    void mutate(async () => {
      await props.api.save(form.id, goalFormDraft(form.draft));
      setSelected(form.id);
      setEdit(null);
    });
  }

  function start() {
    const id = selected();
    const input = jobForm();
    if (!id || !input?.agentId) return;
    void mutate(async () => {
      await props.api.start(id, input);
      setJobForm(null);
    });
  }

  return (
    <div class="channel-goals-entry">
      <Button variant="ghost" onClick={() => show(true)}>
        {t("channel.goals.title")}
      </Button>
      <Dialog.Root open={open()} onOpenChange={show}>
        <Dialog.Portal>
          <Dialog.Overlay class="channel-dialog-backdrop">
            <Dialog.Content
              class="channel-create-dialog channel-goals-dialog"
              ref={(element) => {
                setDialogContent(element);
              }}
            >
              <header class="channel-dialog-header">
                <Dialog.Title>{t("channel.goals.title")}</Dialog.Title>
                <Button variant="ghost" onClick={() => show(false)}>
                  {t("common.close")}
                </Button>
              </header>
              <div class="channel-goals-body">
                <Show when={error() ?? refreshError()}>
                  {(message) => (
                    <Alert tone="danger">
                      <AlertDescription>{message()}</AlertDescription>
                    </Alert>
                  )}
                </Show>
                <Show when={edit()}>
                  {(form) => (
                    <form
                      class="channel-goals-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        save();
                      }}
                    >
                      <ChannelGoalFields
                        draft={form().draft}
                        update={(field, value) => {
                          setEdit((active) => active && { ...active, draft: { ...active.draft, [field]: value } });
                        }}
                      />
                      <div class="channel-goals-actions">
                        <Button type="submit" disabled={busy()}>
                          {t("common.save")}
                        </Button>
                        <Button type="button" variant="ghost" onClick={() => setEdit(null)}>
                          {t("common.cancel")}
                        </Button>
                      </div>
                    </form>
                  )}
                </Show>
                <Show when={!edit() && !selected()}>
                  <For each={goals()} fallback={<p>{t("channel.goals.empty")}</p>}>
                    {(goal) => (
                      <Button variant="ghost" onClick={() => pick(goal.id)}>
                        {goal.period} · {goal.title}
                      </Button>
                    )}
                  </For>
                  <Show when={props.onCreateGoal && props.mayEdit && !props.archived}>
                    <Button
                      onClick={() => {
                        show(false);
                        props.onCreateGoal?.();
                      }}
                    >
                      {t("channel.goals.new")}
                    </Button>
                  </Show>
                </Show>
                <Show when={!edit() && current() ? current() : undefined}>
                  {(goal) => (
                    <div class="channel-goals-form">
                      <div class="channel-goals-actions">
                        <Button variant="ghost" onClick={() => pick(null)}>
                          {t("channel.goals.title")}
                        </Button>
                        <Show when={props.mayEdit && !props.archived}>
                          <Button variant="ghost" onClick={() => editGoal(goal())}>
                            {t("common.edit")}
                          </Button>
                        </Show>
                      </div>
                      <h3>
                        {goal().title} · {goal().period}
                      </h3>
                      <dl class="channel-goals-metrics">
                        <div>
                          <dt>{t("channel.goals.baseline")}</dt>
                          <dd>
                            {goal().baseline.toLocaleString()} {goal().metric}
                          </dd>
                        </div>
                        <div>
                          <dt>{t("channel.goals.target")}</dt>
                          <dd>
                            {goal().target.toLocaleString()} {goal().metric}
                          </dd>
                        </div>
                        <div>
                          <dt>{t("channel.goals.actual")}</dt>
                          <dd>{goal().actual?.toLocaleString() ?? t("channel.goals.unreported")}</dd>
                        </div>
                        <Show when={goal().actual !== null}>
                          <div>
                            <dt>{t("channel.goals.gap")}</dt>
                            <dd>
                              {goalGap(goal()).toLocaleString()} {goal().metric}
                            </dd>
                          </div>
                        </Show>
                      </dl>
                      <h3>{t("channel.goals.jobs")}</h3>
                      <For each={jobs()} fallback={<p>{t("channel.goals.emptyJobs")}</p>}>
                        {(job) => (
                          <article class="channel-goals-job">
                            <strong class="channel-goals-job-title">{job.title}</strong>
                            <p class="channel-goals-job-status">
                              {agentName(job.agentId)} · {t(jobStatus(job))}
                            </p>
                            <p>{job.contribution}</p>
                            <Show when={job.progress}>{(message) => <p>{message()}</p>}</Show>
                            <Show when={job.blocker}>{(message) => <p>{message()}</p>}</Show>
                            <Show when={job.deliverable}>
                              {(message) => (
                                <div>
                                  <strong>{t("channel.goals.deliverable")}</strong>
                                  <p class="channel-goals-job-preview">{markdownPlainText(message())}</p>
                                </div>
                              )}
                            </Show>
                            <Button
                              variant="ghost"
                              onClick={() => {
                                show(false);
                                props.openJob(job.agentId, job.taskId);
                              }}
                            >
                              {t(job.needsHuman ? "channel.goals.answerJob" : "channel.goals.openJob")}
                            </Button>
                          </article>
                        )}
                      </For>
                      <Show when={!jobForm() && !props.archived && options().length > 0}>
                        <Button
                          onClick={() =>
                            setJobForm({
                              agentId: options()[0] ?? "",
                              requestId: crypto.randomUUID(),
                              text: "",
                              contribution: "",
                            })
                          }
                        >
                          {t("channel.goals.newJob")}
                        </Button>
                      </Show>
                      <Show when={jobForm()}>
                        {(form) => (
                          <form
                            class="channel-goals-form"
                            onSubmit={(event) => {
                              event.preventDefault();
                              start();
                            }}
                          >
                            <Select<string>
                              options={options()}
                              value={form().agentId}
                              onChange={(id) => {
                                if (id) setJobForm((draft) => draft && { ...draft, agentId: id });
                              }}
                              itemComponent={(item) => (
                                <SelectItem item={item.item}>{agentName(item.item.rawValue)}</SelectItem>
                              )}
                            >
                              <SelectTrigger aria-label={t("channel.goals.agent")}>
                                <SelectValue<string>>{(state) => agentName(state.selectedOption() ?? "")}</SelectValue>
                              </SelectTrigger>
                              <SelectContent mount={dialogContent()} />
                            </Select>
                            <Field label={t("channel.goals.brief")}>
                              <Input
                                required
                                value={form().text}
                                onValueChange={(text) => setJobForm((draft) => draft && { ...draft, text })}
                              />
                            </Field>
                            <Field label={t("channel.goals.contribution")}>
                              <Input
                                required
                                value={form().contribution}
                                onValueChange={(contribution) =>
                                  setJobForm((draft) => draft && { ...draft, contribution })
                                }
                              />
                            </Field>
                            <div class="channel-goals-actions">
                              <Button type="submit" disabled={busy()}>
                                {t("channel.goals.startJob")}
                              </Button>
                              <Button type="button" variant="ghost" onClick={() => setJobForm(null)}>
                                {t("common.cancel")}
                              </Button>
                            </div>
                          </form>
                        )}
                      </Show>
                    </div>
                  )}
                </Show>
              </div>
            </Dialog.Content>
          </Dialog.Overlay>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function goalGap(goal: ChannelGoal): number {
  const direction = Math.sign(goal.target - goal.baseline);
  return Math.max(0, (goal.target - (goal.actual ?? goal.baseline)) * direction);
}
