import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { AgentSummary, ChannelGoalDraft, ChannelSummary } from "@openbot/contracts/ipc";
import { isChannelGoalDraft } from "@openbot/contracts/team-protocol/channel-goals-v1";
import { Alert, AlertDescription, Button, Dialog, Input } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createEffect, createSignal, For, Show } from "solid-js";

type Step =
  | "type"
  | "name"
  | "metric"
  | "month"
  | "otherMonth"
  | "numbers"
  | "channel"
  | "channelName"
  | "agent"
  | "review";
type Answer = { prompt: string; value: string };

const promptKey = {
  type: "channel.goals.chatType",
  name: "channel.goals.chatName",
  metric: "channel.goals.chatMetric",
  month: "channel.goals.chatMonth",
  otherMonth: "channel.goals.chatOtherMonth",
  numbers: "channel.goals.chatNumbers",
  channel: "channel.goals.chatChannel",
  channelName: "channel.goals.chatChannelName",
  agent: "channel.goals.chatAgent",
  review: "channel.goals.chatReview",
} as const satisfies Record<Step, string>;

function month(offset: number): string {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function targetRange(value: string): { baseline: number; target: number } | null {
  const pair = value.split(/\s*(?:\bto\b|→)\s*/iu);
  if (pair.length !== 2) return null;
  const [baseline, target] = pair.map((part) => {
    const match = /^\s*[$€£]?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([kmb])?\s*%?\s*$/iu.exec(part);
    if (!match?.[1]) return Number.NaN;
    const suffix = match[2]?.toLowerCase();
    const scale = suffix ? 1000 ** ("kmb".indexOf(suffix) + 1) : 1;
    return Number(match[1].replaceAll(",", "")) * scale;
  });
  if (
    baseline === undefined ||
    target === undefined ||
    !Number.isFinite(baseline) ||
    !Number.isFinite(target) ||
    baseline === target
  )
    return null;
  return { baseline, target };
}

interface GoalCreationChatProps {
  channels: readonly Pick<ChannelSummary, "id" | "name">[];
  agents: readonly Pick<AgentSummary, "id" | "name">[];
  channelId?: string | undefined;
  createChannel(channelId: string, operationId: string, name: string, agentId: string): Promise<void>;
  saveGoal(channelId: string, goalId: string, draft: ChannelGoalDraft): Promise<unknown>;
  onSaved(channelId: string, goalId: string): void;
  onClose(): void;
}

export function GoalCreationChat(props: GoalCreationChatProps) {
  const { t, errorMessage } = useText();
  const [step, setStep] = createSignal<Step>("type");
  const [answers, setAnswers] = createSignal<Answer[]>([]);
  const [draft, setDraft] = createSignal<ChannelGoalDraft>({
    title: "",
    metric: "",
    period: "",
    baseline: 0,
    target: 0,
    actual: null,
  });
  const [input, setInput] = createSignal("");
  const [choice, setChoice] = createSignal<string | null>(null);
  const [channelName, setChannelName] = createSignal("");
  const [agentId, setAgentId] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [created, setCreated] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const channelId = crypto.randomUUID();
  const operationId = crypto.randomUUID();
  const goalId = crypto.randomUUID();
  let transcript: HTMLDivElement | undefined;

  createEffect(step, () => {
    if (transcript) transcript.scrollTop = transcript.scrollHeight;
  });
  const prompt = () => t(promptKey[step()]);
  const typed = () => ["name", "metric", "otherMonth", "numbers", "channelName"].includes(step());
  const suggestedChannel = () =>
    draft()
      .title.toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .slice(0, INPUT_LIMITS.agentName)
      .replace(/^-|-$/gu, "");
  const inputLimit = () => (step() === "metric" ? 40 : step() === "channelName" ? INPUT_LIMITS.agentName : 120);
  const channelLabel = () => channelName() || props.channels.find((item) => item.id === choice())?.name || "";

  function answer(value: string, next: Step) {
    const question = prompt();
    setAnswers((current) => [...current, { prompt: question, value }]);
    setError(null);
    setInput("");
    setStep(next);
  }

  function template(title: string, metric: string) {
    setDraft((current) => ({ ...current, title, metric }));
    answer(title, "month");
  }

  function useMonth(period: string) {
    setDraft((current) => ({ ...current, period }));
    answer(period, "numbers");
  }

  function existingChannel(id: string, name: string) {
    setChoice(id);
    answer(`#${name}`, "review");
  }

  function newChannel(name: string) {
    if (!name) {
      setError(t("channel.goals.chatChannelError"));
      return;
    }
    setChannelName(name);
    const sole = props.agents.length === 1 ? props.agents[0] : undefined;
    if (sole) setAgentId(sole.id);
    answer(`#${name}`, sole ? "review" : "agent");
  }

  function acceptText() {
    const value = input().trim();
    if (!value) return;
    switch (step()) {
      case "name":
        setDraft((current) => ({ ...current, title: value }));
        answer(value, "metric");
        break;
      case "metric":
        setDraft((current) => ({ ...current, metric: value }));
        answer(value, "month");
        break;
      case "otherMonth":
        if (/^\d{4}-(0[1-9]|1[0-2])$/u.test(value)) useMonth(value);
        else setError(t("channel.goals.chatMonthError"));
        break;
      case "numbers": {
        const range = targetRange(value);
        if (!range) {
          setError(t("channel.goals.chatNumbersError"));
          return;
        }
        setDraft((current) => ({ ...current, ...range }));
        const fixed = props.channels.find((item) => item.id === props.channelId);
        if (fixed) setChoice(fixed.id);
        answer(value, fixed ? "review" : "channel");
        break;
      }
      case "channelName":
        newChannel(value.replace(/^#/u, "").trim());
        break;
    }
  }

  function restart() {
    setAnswers([]);
    setStep("type");
    setInput("");
    setChoice(null);
    setChannelName("");
    setAgentId(null);
    setError(null);
  }

  async function save() {
    const goal = draft();
    const owner = agentId();
    const existing = choice();
    if (busy() || (!existing && (!owner || !channelName()))) return;
    if (!isChannelGoalDraft(goal)) {
      setError(t("channel.goals.invalid"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (!existing && !created() && owner) {
        await props.createChannel(channelId, operationId, channelName(), owner);
        setCreated(true);
      }
      const destination = existing ?? channelId;
      await props.saveGoal(destination, goalId, goal);
      props.onSaved(destination, goalId);
    } catch (failure) {
      setError(errorMessage(failure, t("channel.error.action")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy()) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="channel-dialog-backdrop">
          <Dialog.Content class="channel-create-dialog channel-goals-dialog">
            <header class="channel-dialog-header">
              <Dialog.Title>{t("channel.goals.new")}</Dialog.Title>
              <Button variant="ghost" disabled={busy()} onClick={props.onClose}>
                {t("common.close")}
              </Button>
            </header>
            <div class="channel-goals-body">
              <div
                class="channel-goal-chat-log"
                ref={(element) => {
                  transcript = element;
                }}
                aria-live="polite"
              >
                <For each={answers()}>
                  {(entry) => (
                    <>
                      <p class="channel-goal-chat-prompt">{entry.prompt}</p>
                      <p class="channel-goal-chat-answer">{entry.value}</p>
                    </>
                  )}
                </For>
                <p class="channel-goal-chat-prompt">{prompt()}</p>
              </div>
              <Show when={error()}>
                {(message) => (
                  <Alert tone="danger">
                    <AlertDescription>{message()}</AlertDescription>
                  </Alert>
                )}
              </Show>
              <Show when={step() === "type"}>
                <div class="channel-goals-actions">
                  <Button variant="secondary" onClick={() => template(t("channel.goals.chatTpv"), "USD")}>
                    {t("channel.goals.chatTpv")}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => template(t("channel.goals.chatPayments"), t("channel.goals.chatCount"))}
                  >
                    {t("channel.goals.chatPayments")}
                  </Button>
                  <Button variant="secondary" onClick={() => answer(t("channel.goals.chatCustom"), "name")}>
                    {t("channel.goals.chatCustom")}
                  </Button>
                </div>
              </Show>
              <Show when={step() === "month"}>
                <div class="channel-goals-actions">
                  <Button variant="secondary" onClick={() => useMonth(month(0))}>
                    {t("channel.goals.chatThisMonth")}
                  </Button>
                  <Button variant="secondary" onClick={() => useMonth(month(1))}>
                    {t("channel.goals.chatNextMonth")}
                  </Button>
                  <Button variant="secondary" onClick={() => answer(t("channel.goals.chatAnotherMonth"), "otherMonth")}>
                    {t("channel.goals.chatAnotherMonth")}
                  </Button>
                </div>
              </Show>
              <Show when={step() === "channel"}>
                <div class="channel-goals-actions">
                  <For each={props.channels}>
                    {(item) => (
                      <Button variant="secondary" onClick={() => existingChannel(item.id, item.name)}>
                        #{item.name}
                      </Button>
                    )}
                  </For>
                  <Show when={props.agents.length}>
                    <Button variant="secondary" onClick={() => answer(t("channel.goals.createChannel"), "channelName")}>
                      {t("channel.goals.createChannel")}
                    </Button>
                  </Show>
                </div>
              </Show>
              <Show when={step() === "channelName" && suggestedChannel()}>
                <div class="channel-goals-actions">
                  <Button variant="secondary" onClick={() => newChannel(suggestedChannel())}>
                    #{suggestedChannel()}
                  </Button>
                </div>
              </Show>
              <Show when={step() === "agent"}>
                <div class="channel-goals-actions">
                  <For each={props.agents}>
                    {(agent) => (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setAgentId(agent.id);
                          answer(agent.name, "review");
                        }}
                      >
                        {agent.name}
                      </Button>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={typed()}>
                <form
                  class="channel-goal-chat-compose"
                  onSubmit={(event) => {
                    event.preventDefault();
                    acceptText();
                  }}
                >
                  <Input
                    aria-label={prompt()}
                    placeholder={step() === "numbers" ? t("channel.goals.chatNumbersHint") : undefined}
                    value={input()}
                    maxlength={inputLimit()}
                    onValueChange={setInput}
                  />
                  <Button type="submit" disabled={!input().trim()}>
                    {t("common.continue")}
                  </Button>
                </form>
              </Show>
              <Show when={step() === "review"}>
                <div class="channel-goals-form">
                  <strong>
                    {draft().title} · {draft().period} · #{channelLabel()}
                  </strong>
                  <p>
                    {draft().baseline.toLocaleString()} → {draft().target.toLocaleString()} {draft().metric}
                  </p>
                  <div class="channel-goals-actions">
                    <Button disabled={busy()} onClick={() => void save()}>
                      {t("channel.goals.chatCreate")}
                    </Button>
                    <Show when={!created()}>
                      <Button variant="ghost" disabled={busy()} onClick={restart}>
                        {t("channel.goals.chatRestart")}
                      </Button>
                    </Show>
                  </div>
                </div>
              </Show>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
