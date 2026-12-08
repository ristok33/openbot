import { type AgentApproval, LOCAL_SERVER_ID } from "@openbot/contracts/ipc";
import { currentText } from "@openbot/ui/text";
import { actionToast } from "../../action-toast";
import { appPort } from "../../app-port";
import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { deviceSendShortcut } from "../../send-shortcut-preference";
import { useTurns } from "../../turns";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { useAgentThreads } from "../agent-threads/agent-threads-context";
import { remoteAgentError } from "../agents/agent-error-text";
import { attentionKey } from "../agents/agent-runtime-snapshot";
import { useAgents } from "../agents/agents-context";
import { createAttachmentDownloads } from "../conversation/attachment-downloads";
import { useDesktopMediaApproval } from "../conversation/desktop-media-approval";
import { nearWalletApi, useNearPaymentApproval } from "../conversation/near-payment-approval";
import { createServerResponseStyle } from "../servers/server-personality";
import { useServers } from "../servers/servers-context";
import { TasksView } from "./TasksView";
import { desktopTasksSource } from "./tasks-port";
import { createTasksVoice } from "./tasks-voice";

interface TasksPanelProps {
  serverId: string;
  hostName: string;
  onBack?: (() => void) | undefined;
}

export function TasksPanel(props: TasksPanelProps) {
  const { agentList } = useAgents();
  const { approvals, pendingPrompts, respondToApprovalRequest } = useTurns();
  const threads = useAgentTasks();
  const mediaApproval = useDesktopMediaApproval();
  const { servers } = useServers();
  const { card: nearPaymentCard } = useNearPaymentApproval(() =>
    nearWalletApi(
      servers().find((server) => server.id === props.serverId),
      undefined,
    ),
  );
  const tabs = useAgentThreads();
  const { selectAgent } = useNavigation();
  const platform = usePlatform();
  const responseStyle = createServerResponseStyle(
    () => servers().find((server) => server.id === props.serverId),
    window.openbot.hostAdmin,
  );

  const attachmentFiles = createAttachmentDownloads({
    serverId: () => props.serverId,
    calls: () => ({
      open: (input) => window.openbot.agent.openAttachment(input, props.serverId),
      stop: (attachmentId) => window.openbot.agent.stopAttachmentDownload(attachmentId, props.serverId),
      subscribe: window.openbot.agent.onAttachmentDownload,
    }),
    target: () => undefined,
    onError: (error) => {
      const { t, errorMessage } = currentText();
      actionToast.error(errorMessage(error, t("attachment.error.open")));
    },
  });

  const respondApproval = (approval: AgentApproval, decision: "accept" | "decline") =>
    respondToApprovalRequest(approval.agentId, approval.requestId, decision, {
      onError: (error) => {
        const { t, errorMessage } = currentText();
        actionToast.error(errorMessage(error, t("app.errorStatus.approval")));
      },
    });

  return (
    <TasksView
      {...props}
      source={desktopTasksSource()}
      failureText={props.serverId === LOCAL_SERVER_ID ? undefined : remoteAgentError}
      agents={agentList()}
      mediaApproval={mediaApproval}
      voice={createTasksVoice}
      onOpenLink={(url) => void appPort().openUrl(url)}
      onAttachmentAction={attachmentFiles.open}
      downloads={attachmentFiles.downloads}
      files={{
        accepted: threads.filesAccepted,
        import: (data, serverId) => window.openbot.agent.importAttachmentData(data, serverId),
        discard: (id, serverId) => window.openbot.agent.discardDraftAttachment(id, serverId),
      }}
      approvals={approvals()}
      waitsForAnswer={(task) => pendingPrompts()[attentionKey(task.agentId, task.threadId)] !== undefined}
      onOpenInChat={(task) => {
        tabs.open(task.agentId, task.id);
        selectAgent(task.agentId);
      }}
      sendShortcut={deviceSendShortcut(platform.appInfo()?.platform)}
      responseStyle={responseStyle()}
      onRead={(input, messageId) => threads.markTaskRead(input.agentId, input.taskId, messageId)}
      onRespondApproval={respondApproval}
      approvalCard={(approval) =>
        nearPaymentCard(
          approval,
          () => respondApproval(approval, "accept"),
          () => respondApproval(approval, "decline"),
        )
      }
    />
  );
}
