"use client";

import type { OpenUIAction, PanelFile } from "@fa-ki-agent/shared";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "@tanstack/react-router";
import { useChat } from "@ai-sdk/react";
import { useQueryClient } from "@tanstack/react-query";
import { generateId, type FileUIPart, type UIMessage } from "ai";
import {
  conversationFiles,
  documentIdOf,
  findDocumentPart,
  followLiveDocuments,
  hasScheduledTaskChange,
  hasSuccessfulMemoryMutation,
  isDocumentToolPart,
  modelSupportsChatReasoningLevel,
  modelSupportsToolCalling,
  imageOptionsFromMetadata,
  ChatReplyTransport,
  type ImageGenerationOptions,
  type ChatReasoningLevel,
  type ChatRequestAction,
} from "@fa-ki-agent/shared";
import { useSelectedModel } from "@/lib/model-config/client";
import { useChatModelConfigs } from "@/lib/feri/useChatModelConfigs";
import { useOptionalProject } from "@/lib/queries/projects";
import { ProjectSaveProvider } from "@/components/projects/ProjectSaveContext";
import { useProjectFiles } from "@/lib/queries/project-files";
import {
  activityKeys,
  chatKeys,
  libraryKeys,
  personalizationKeys,
  scheduledTaskKeys,
} from "@/lib/queries/keys";
import { usePublicCapabilities } from "@/lib/queries/capabilities";
import type { IntegrationId } from "@/lib/integrations/schema";
import { useIntegrations } from "@/lib/queries/integrations";
import {
  useChats,
  setActiveChatInCache,
  useChatUsage,
  useForkChat,
  useLoadOlderChatMessages,
  type ChatListItem,
} from "@/lib/queries/chats";
import { useChatReplyAlert } from "@/lib/notifications/useChatReplyAlert";
import { useLocalStorage } from "@/lib/useLocalStorage";
import { LIVE_VOICE_STORAGE_KEY, SKYDIVE_STORAGE_KEY } from "@/lib/feri/preferences";
import { useSpeech } from "@/lib/useSpeech";
import {
  DEFAULT_WEB_SEARCH_ENABLED,
  WEB_SEARCH_ENABLED_STORAGE_KEY,
  DEFAULT_OPENUI_ENABLED,
  OPENUI_ENABLED_STORAGE_KEY,
} from "@/lib/tool-preferences";
import { authClient } from "@/lib/auth/client";
import {
  readMessageStats,
  readStoredMessageStats,
  writeStoredMessageStats,
  type StoredMessageStats,
} from "@/lib/chat/stats";
import {
  CHAT_MESSAGE_MAX_PAGE_SIZE,
  messagesForChatRequest,
} from "@/lib/chat/history";
import { useMessageTimes } from "@/lib/chat/message-times";
import { useChatQueue } from "@/lib/chat/useChatQueue";
import { replyLifecycle } from "@/lib/chat/replyLifecycle";
import { useChatGeneration } from "@/lib/chat/useChatGeneration";
import {
  CONTEXT_METER_STORAGE_KEY,
  DEFAULT_CONTEXT_METER_ENABLED,
} from "@/lib/chat/context-meter";
import {
  DEFAULT_SESSION_COST_ENABLED,
  SESSION_COST_STORAGE_KEY,
} from "@/lib/chat/session-cost";
import { FileDropOverlay, useFileDropZone } from "@/components/chat/FileDropZone";
import {
  INFERENCE_ACTIVITY_DATA_TYPE,
  isInferenceActivity,
  type InferenceActivity,
} from "@/lib/chat/inference-activity";
import {
  CONTEXT_STATUS_DATA_TYPE,
  isContextStatus,
  type ContextStatus,
} from "@fa-ki-agent/shared";
import {
  chatComposerDraftScope,
  newChatComposerDraftScope,
} from "@/lib/chat/composer-drafts";
import { AdminOnboardingCard } from "@/components/AdminOnboardingCard";
import { useSidebar } from "@/components/sidebar-context";
import { AlertsIntro } from "@/components/AlertsIntro";
import { toast } from "@/components/ui/toast";
import { ChatFilesPanel } from "./ChatFiles";
import { ChatHeader } from "./ChatHeader";
import { ContextInspectorPanel } from "./ContextInspectorPanel";
import { ModelPicker } from "@/components/ModelPicker";
import { DocumentPanel } from "./DocumentPanel";
import { DocumentPanelProvider } from "./DocumentPanelContext";
import { FilePanel } from "./FilePanel";
import { FilePanelProvider } from "./FilePanelContext";
import { CHAT_CONNECTORS } from "./chat-connectors";
import { Composer, type ComposerHandle } from "./Composer";
import { useLiveMatrixVoice } from "@/components/feri/LiveMatrixVoice";
import { ShellApprovalBanner } from "@/components/feri/ShellApprovalBanner";
import { MessageList } from "./MessageList";
import { MiniSpeechPlayer } from "./MiniSpeechPlayer";
import { apiUrl } from "@/lib/api-url";

const MESSAGE_STATS_STORAGE_KEY = "overtchat_stats_for_nerds";
const REASONING_LEVELS_STORAGE_KEY = "overtchat_reasoning_levels";

function shouldAutofocusComposer() {
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

/** Wide enough to show a document beside the chat without covering it. */
function documentPanelDocks() {
  return window.matchMedia("(min-width: 1024px)").matches;
}

type PanelView =
  | { kind: "files" }
  | { kind: "file"; file: PanelFile }
  | { kind: "document"; toolCallId: string }
  | { kind: "context" };

interface Props {
  chatId: string;
  initialMessages?: UIMessage[];
  /** When the initial messages were saved, as the messages API reports it. */
  initialMessageTimes?: Record<string, number>;
  initialMessageCursor?: string | null;
  initialModelId?: string | null;
  isNew?: boolean;
  projectId?: string | null;
  /** The scheduled task whose run started this chat, when one did. */
  scheduledTaskName?: string;
  initialQuery?: string;
  /** Called once when a new chat is first saved, so its URL can move to `/chat/:id`. */
  onPersisted?: () => void;
  /** Replaces the new-chat greeting, for example with a project's home page. */
  renderEmptyState?: (
    composer: ReactNode,
    actions: { selectModel: (id: string) => void },
  ) => ReactNode;
}

export function ChatArea({
  chatId,
  initialMessages,
  initialMessageTimes,
  initialMessageCursor,
  initialModelId,
  isNew,
  projectId,
  scheduledTaskName,
  initialQuery,
  onPersisted,
  renderEmptyState,
}: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { openPalette } = useSidebar();
  const { data: chats } = useChats();
  const forkChat = useForkChat();
  const { data: project } = useOptionalProject(projectId);
  const { data: projectFiles } = useProjectFiles(project?.id);

  const { data: modelsData, isError: modelsError } = useChatModelConfigs();
  const models = modelsError ? [] : (modelsData ?? null);
  const [selectedId, setSelectedId] = useSelectedModel(
    models,
    initialModelId,
    projectId,
  );

  const configured = (models?.length ?? 0) > 0 && Boolean(selectedId);
  const modelLoading = models === null || (models.length > 0 && !selectedId);
  const selectedModel = models?.find((model) => model.id === selectedId);
  const reasoningControls = selectedModel?.capabilities?.reasoningControls;
  const [reasoningLevels, setReasoningLevels] = useLocalStorage<
    Record<string, ChatReasoningLevel>
  >(REASONING_LEVELS_STORAGE_KEY, {});
  const storedReasoningLevel = reasoningLevels[selectedId];
  const reasoningLevel: ChatReasoningLevel =
    storedReasoningLevel !== "default" &&
    modelSupportsChatReasoningLevel(
      selectedModel?.capabilities,
      storedReasoningLevel,
    )
      ? storedReasoningLevel
      : (reasoningControls?.defaultLevel ?? "default");
  const modelSupportsSearch = modelSupportsToolCalling(selectedModel);
  const [webSearchEnabled] = useLocalStorage<boolean>(
    WEB_SEARCH_ENABLED_STORAGE_KEY,
    DEFAULT_WEB_SEARCH_ENABLED,
  );
  const searchAvailable = webSearchEnabled && modelSupportsSearch;
  const searchUnavailableReason = !webSearchEnabled
    ? t("chat.composer.unavailable.searchDisabled")
    : t("chat.composer.unavailable.searchModel");

  const [searchRequested, setSearchRequested] = useState(false);
  const [openuiEnabled] = useLocalStorage<boolean>(
    OPENUI_ENABLED_STORAGE_KEY,
    DEFAULT_OPENUI_ENABLED,
  );
  const openuiAvailable = modelSupportsSearch;
  const openuiUnavailableReason = t("chat.composer.unavailable.openuiModel");
  const [openuiRequested, setOpenuiRequested] = useState(false);
  const { data: capabilitiesData } = usePublicCapabilities();
  const imageCapability = capabilitiesData?.capabilities.images;
  const forkingSupported = capabilitiesData?.capabilities.chatForking === true;
  const imageAvailable = Boolean(imageCapability?.available && modelSupportsSearch);
  const [imageOptions, setImageOptions] = useState<ImageGenerationOptions>();
  const [messageStatsEnabled] = useLocalStorage<boolean>(
    MESSAGE_STATS_STORAGE_KEY,
    false,
  );
  const [contextMeterEnabled] = useLocalStorage<boolean>(
    CONTEXT_METER_STORAGE_KEY,
    DEFAULT_CONTEXT_METER_ENABLED,
  );
  const [sessionCostEnabled] = useLocalStorage<boolean>(
    SESSION_COST_STORAGE_KEY,
    DEFAULT_SESSION_COST_ENABLED,
  );

  const [temporary, setTemporary] = useState(false);
  const persistedTitle = chats
    ?.find((chat) => chat.id === chatId)
    ?.title?.trim();
  const headerTitle = temporary
    ? t("chat.empty.temporaryTitle")
    : persistedTitle || (isNew ? null : t("common.states.untitled"));
  const [composerDraftScope, setComposerDraftScope] = useState<string | null>(
    () =>
      initialQuery?.trim()
        ? null
        : isNew
          ? newChatComposerDraftScope(projectId)
          : chatComposerDraftScope(chatId),
  );
  const [chatPersisted, setChatPersisted] = useState(!isNew);
  const { data: chatUsage } = useChatUsage(
    chatId,
    sessionCostEnabled && chatPersisted && !temporary,
  );
  useEffect(() => {
    if (temporary) {
      document.title = "FA KI Agent";
      return;
    }
    document.title =
      chats?.find((chat) => chat.id === chatId)?.title?.trim() || "FA KI Agent";
  }, [chatId, chats, temporary]);

  const [storedStats, setStoredStats] = useState<StoredMessageStats>(() =>
    readStoredMessageStats(),
  );
  const [inferenceActivity, setInferenceActivity] =
    useState<InferenceActivity | null>(null);
  const [contextStatus, setContextStatus] = useState<ContextStatus | null>(
    null,
  );

  const isNewRef = useRef(isNew ?? false);
  const composerRef = useRef<ComposerHandle>(null);
  // FA KI Agent: Settings → Services → Live voice.
  const [liveVoiceEnabled] = useLocalStorage<boolean>(LIVE_VOICE_STORAGE_KEY, true);
  const [skydiveEnabled, setSkydiveEnabled] = useLocalStorage<boolean>(SKYDIVE_STORAGE_KEY, false);

  useEffect(() => {
    if (!configured || !shouldAutofocusComposer()) return;
    const id = window.setTimeout(() => {
      composerRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(id);
  }, [chatId, configured]);

  const [transport] = useState(
    () =>
      new ChatReplyTransport({
        api: apiUrl("/api/chat"),
        lifecycle: replyLifecycle,
        prepareBody: ({ messages, body, trigger, messageId }) => ({
          // Saved chats send only the user intent. The server reconstructs
          // canonical context from persistence, avoiding an O(history) upload
          // and preventing the browser from becoming the history authority.
          ...body,
          messages: messagesForChatRequest(messages, body?.temporary === true),
          trigger,
          messageId,
        }),
      }),
  );

  const temporaryRef = useRef(false);
  useEffect(() => {
    temporaryRef.current = temporary;
  }, [temporary]);
  const replyAlert = useChatReplyAlert(chatId, persistedTitle);
  const replyFinishedRef = useRef(replyAlert.replyFinished);
  useEffect(() => {
    replyFinishedRef.current = replyAlert.replyFinished;
  }, [replyAlert.replyFinished]);

  const {
    messages,
    setMessages,
    sendMessage,
    regenerate,
    status,
    stop,
    error,
    resumeStream,
    clearError,
  } = useChat({
    id: temporary ? undefined : chatId,
    resume: false,
    transport,
    messages: initialMessages,
    throttle: 32,
    onData: (part) => {
      if (
        part.type === CONTEXT_STATUS_DATA_TYPE &&
        isContextStatus(part.data)
      ) {
        setContextStatus(part.data);
      }
      if (
        part.type === INFERENCE_ACTIVITY_DATA_TYPE &&
        isInferenceActivity(part.data)
      ) {
        setInferenceActivity(part.data);
      }
    },
    onError: () => {
      setMessages((current) =>
        current.filter(
          (m) =>
            (m.metadata as { contextStatus?: string } | undefined)
              ?.contextStatus !== "manual-compacting",
        ),
      );
      setInferenceActivity(null);
      setContextStatus(null);
      if (!temporaryRef.current) {
        void qc.invalidateQueries({ queryKey: chatKeys.active() });
        void qc.invalidateQueries({ queryKey: libraryKeys.all() });
      }
    },
    onFinish: ({ message, isError, isAbort }) => {
      setMessages((current) =>
        current.filter(
          (m) =>
            (m.metadata as { contextStatus?: string } | undefined)
              ?.contextStatus !== "manual-compacting",
        ),
      );
      setInferenceActivity(null);
      setContextStatus(null);
      const stats = readMessageStats(message);
      if (stats && !temporaryRef.current) {
        setStoredStats((current) => {
          const next = { ...current, [message.id]: stats };
          writeStoredMessageStats(next);
          return next;
        });
      }
      if (temporaryRef.current) return;
      void qc.invalidateQueries({ queryKey: libraryKeys.all() });
      setActiveChatInCache(qc, chatId, false);
      if (hasSuccessfulMemoryMutation(message)) {
        void qc.invalidateQueries({ queryKey: personalizationKeys.all() });
      }
      if (hasScheduledTaskChange(message)) {
        void qc.invalidateQueries({ queryKey: scheduledTaskKeys.all() });
      }
      if (isError) return;
      // Stats come with a generation that ran to its end. A reply stopped by
      // hand has none, and neither has a summary the person asked for.
      if (stats && !isAbort) replyFinishedRef.current(message.parts);
      setChatPersisted(true);
      void Promise.all([
        qc.invalidateQueries({ queryKey: chatKeys.list() }),
        qc.invalidateQueries({ queryKey: chatKeys.active() }),
        qc.invalidateQueries({ queryKey: chatKeys.usage(chatId) }),
        qc.invalidateQueries({ queryKey: activityKeys.all() }),
      ]);
    },
  });
  const handleGenerationSettled = useCallback(() => {
    setInferenceActivity(null);
    setContextStatus(null);
    setChatPersisted(true);
    setActiveChatInCache(qc, chatId, false);
    void Promise.all([
      qc.invalidateQueries({ queryKey: libraryKeys.all() }),
      qc.invalidateQueries({ queryKey: chatKeys.list() }),
      qc.invalidateQueries({ queryKey: chatKeys.active() }),
      qc.invalidateQueries({ queryKey: chatKeys.usage(chatId) }),
      qc.invalidateQueries({ queryKey: activityKeys.all() }),
      // A reply that finished out of sight may have scheduled something.
      qc.invalidateQueries({ queryKey: scheduledTaskKeys.all() }),
    ]);
  }, [chatId, qc]);
  const { generation, reconnecting, reconnect } = useChatGeneration({
    chatId,
    transport,
    temporary,
    enabled: !temporary && chatPersisted,
    status,
    resumeOnMount: !isNew,
    stopLocalStream: stop,
    resumeStream,
    clearError,
    setMessages,
    onSettled: handleGenerationSettled,
  });
  const { messageTimes, addLoadedMessages } = useMessageTimes(messages, {
    messages: initialMessages ?? [],
    messageTimes: initialMessageTimes,
  });
  const [olderMessageCursor, setOlderMessageCursor] = useState(
    initialMessageCursor ?? null,
  );
  const {
    mutateAsync: loadOlderMessages,
    isPending: loadingOlderMessages,
  } = useLoadOlderChatMessages(chatId);
  const loadingOlderMessagesRef = useRef(false);
  // Set when the whole history is wanted, including while a single page is
  // already loading, so that load carries on to the end.
  const loadAllOlderMessagesRef = useRef(false);
  const [olderMessagesFailed, setOlderMessagesFailed] = useState(false);
  const loadOlderPages = useCallback(async (all: boolean) => {
    if (all) loadAllOlderMessagesRef.current = true;
    if (!olderMessageCursor || loadingOlderMessagesRef.current) return;
    loadingOlderMessagesRef.current = true;
    setOlderMessagesFailed(false);
    let cursor: string | null = olderMessageCursor;
    try {
      do {
        const page = await loadOlderMessages({
          cursor,
          limit: loadAllOlderMessagesRef.current
            ? CHAT_MESSAGE_MAX_PAGE_SIZE
            : undefined,
        });
        addLoadedMessages(page);
        setMessages((current) => {
          const currentIds = new Set(current.map(({ id }) => id));
          return [
            ...page.messages.filter(({ id }) => !currentIds.has(id)),
            ...current,
          ];
        });
        setOlderMessageCursor(page.nextCursor);
        cursor = page.nextCursor;
      } while (loadAllOlderMessagesRef.current && cursor);
    } catch {
      setOlderMessagesFailed(true);
      toast.error({
        title: t("chat.errors.loadOlderTitle"),
        description: t("chat.errors.checkConnection"),
      });
    } finally {
      loadingOlderMessagesRef.current = false;
      loadAllOlderMessagesRef.current = false;
    }
  }, [addLoadedMessages, loadOlderMessages, olderMessageCursor, setMessages, t]);
  const handleLoadOlderMessages = useCallback(
    () => loadOlderPages(false),
    [loadOlderPages],
  );
  const handleLoadAllOlderMessages = useCallback(
    () => loadOlderPages(true),
    [loadOlderPages],
  );

  const speech = useSpeech();
  const { data: session } = authClient.useSession();
  const isAdmin = session?.user.role === "admin";
  const [onboardingDismissed, setOnboardingDismissed] =
    useLocalStorage<boolean>("overtchat_onboarding_dismissed", false);
  const showOnboarding =
    isAdmin &&
    !temporary &&
    !onboardingDismissed &&
    models?.length === 0;

  // A connector joins a chat when the user asks for it there, and then
  // stays: a conversation that has used its tools keeps them.
  const { data: integrations } = useIntegrations();
  const [connectorsRequested, setConnectorsRequested] = useState<
    readonly IntegrationId[]
  >([]);
  const connectors = useMemo(
    () =>
      CHAT_CONNECTORS.flatMap(({ descriptionKey, ...connector }) => {
        const connection = integrations?.find(
          (integration) => integration.id === connector.id,
        )?.connection;
        if (!connection) return [];
        const usedHere = connector.usedIn(messages);
        const usable = connection.status === "connected" && modelSupportsSearch;
        const requested = usable && connectorsRequested.includes(connector.id);
        return [
          {
            ...connector,
            description: t(descriptionKey),
            requested,
            active: usable && (connection.alwaysOn || usedHere || requested),
            ambient: connection.alwaysOn,
            lockedReason:
              connection.status === "needs_reconnect"
                ? t("chat.composer.unavailable.connectorReconnect", {
                    connector: connector.title,
                  })
                : !modelSupportsSearch
                  ? t("chat.composer.unavailable.connectorModel", {
                      connector: connector.title,
                    })
                  : connection.alwaysOn
                    ? t("chat.composer.unavailable.connectorAlwaysAvailable")
                    : usedHere
                      ? t("chat.composer.unavailable.connectorOnForChat")
                      : undefined,
          },
        ];
      }),
    [integrations, messages, modelSupportsSearch, connectorsRequested, t],
  );
  const connectorRequested = (id: IntegrationId) =>
    connectors.some((connector) => connector.id === id && connector.requested);

  const requestBody = (
    action: ChatRequestAction,
    forceSearch = false,
    imageRequest?: ImageGenerationOptions,
    forceOpenUI = false,
  ) => ({
    ...(imageAvailable && imageRequest ? { imageGeneration: imageRequest } : {}),
    modelConfigId: selectedId,
    webSearchEnabled,
    forceSearch: searchAvailable && forceSearch,
    openuiSupported: true,
    openuiEnabled,
    documentsSupported: true,
    codeExecutionSupported: true,
    gmailComposeSupported: true,
    scheduledTasksSupported: true,
    forceOpenUI: openuiAvailable && forceOpenUI,
    gmailEnabled: connectorRequested("gmail"),
    calendarEnabled: connectorRequested("calendar"),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    chatId,
    clientRequestId: generateId(),
    projectId: projectId ?? null,
    temporary,
    action,
    reasoningLevel,
    skydiveEnabled,
  });

  const streaming = status === "streaming" || status === "submitted";

  // What the side panel shows: the chat's files, one of them, or a
  // document version.
  const [panel, setPanel] = useState<PanelView | null>(null);
  const closePanel = useCallback(() => setPanel(null), []);
  const showFiles = useCallback(() => setPanel({ kind: "files" }), []);
  const toggleContextPanel = useCallback(
    () => setPanel((shown) => (shown?.kind === "context" ? null : { kind: "context" })),
    [],
  );
  const openDocument = useCallback(
    (toolCallId: string) => setPanel({ kind: "document", toolCallId }),
    [],
  );
  const openFile = useCallback((file: PanelFile) => setPanel({ kind: "file", file }), []);
  const documentTarget = panel?.kind === "document" ? panel.toolCallId : null;
  const fileTarget = panel?.kind === "file" ? panel.file : null;
  const files = useMemo(() => conversationFiles(messages, t), [messages, t]);
  const documentPanel = useMemo(
    () => ({ activeToolCallId: documentTarget, open: openDocument }),
    [documentTarget, openDocument],
  );
  const filePanel = useMemo(
    () => ({ activeFileId: fileTarget?.id ?? null, open: openFile }),
    [fileTarget, openFile],
  );
  // Panels offer "Save to project" for documents and files of a project chat.
  const projectSaveTarget = useMemo(
    () =>
      project && !temporary
        ? { chatId, project: { id: project.id, name: project.name } }
        : null,
    [chatId, project, temporary],
  );
  // Calls already saved when the chat opens never open the panel by themselves.
  const handledDocumentCalls = useRef<Set<string> | null>(null);
  // Message updates are throttled but status is not, so a call that arrives
  // in one chunk can first render together with the finished status. Look at
  // the reply once more when the stream ends so it is followed then rather
  // than on the next send, when the previous reply is briefly still last.
  const wasStreaming = useRef(false);
  useEffect(() => {
    const finished = wasStreaming.current && !streaming;
    wasStreaming.current = streaming;
    if (handledDocumentCalls.current === null) {
      handledDocumentCalls.current = new Set(
        messages.flatMap((message) =>
          message.parts.flatMap((part) =>
            isDocumentToolPart(part) ? [part.toolCallId] : [],
          ),
        ),
      );
      return;
    }
    if (!streaming && !finished) return;
    const openPart = documentTarget
      ? findDocumentPart(messages, documentTarget)
      : undefined;
    // With the files or a file shown, the panel is open on no document.
    const { handled, follow } = followLiveDocuments(
      messages.at(-1),
      handledDocumentCalls.current,
      panel ? (openPart ? (documentIdOf(openPart) ?? "") : "") : undefined,
      documentPanelDocks(),
    );
    for (const id of handled) handledDocumentCalls.current.add(id);
    if (follow) setPanel({ kind: "document", toolCallId: follow });
  }, [documentTarget, messages, panel, streaming]);

  const chatQueue = useChatQueue({
    chatId,
    userId: session?.user.id,
    temporary,
    status,
    sendMessage: (message, options) => {
      markGenerationStarted();
      return sendMessage(message, options);
    },
    generation,
  });

  const fileDrop = useFileDropZone({
    onFiles: (files) => composerRef.current?.addFiles(files),
  });

  function handleStop() {
    chatQueue.queue.pause();
    setInferenceActivity(null);
    setContextStatus(null);
    void generation.cancel().catch(() => {
      toast.error({
        title: t("chat.errors.stopResponseTitle"),
        description: t("chat.errors.checkConnection"),
      });
    });
  }

  const markNewChatPersisted = useCallback(() => {
    if (!isNewRef.current) return false;
    isNewRef.current = false;
    setChatPersisted(true);
    setComposerDraftScope(chatComposerDraftScope(chatId));
    onPersisted?.();
    return true;
  }, [chatId, onPersisted]);

  const markGenerationStarted = useCallback(() => {
    if (!temporaryRef.current) {
      setActiveChatInCache(qc, chatId, true);
    }
  }, [chatId, qc]);

  function handleSubmit(
    text: string,
    attachments: FileUIPart[],
    openuiAction?: OpenUIAction,
  ) {
    if (
      !openuiAction &&
      text.trim().toLowerCase() === "/compact" &&
      attachments.length === 0
    ) {
      handleCompact();
      return;
    }
    setInferenceActivity(null);
    setContextStatus(null);
    const wasNew = !temporary && markNewChatPersisted();
    if (wasNew) {
      qc.setQueryData<ChatListItem[]>(chatKeys.list(), (prev) => {
        const next: ChatListItem = {
          id: chatId,
          title: null,
          kind: "text",
          pinned: false,
          projectId: projectId ?? null,
          updatedAt: Date.now(),
        };
        if (!prev) return [next];
        if (prev.some((c) => c.id === chatId)) return prev;
        return [next, ...prev];
      });
    }
    chatQueue.queue.enqueue({
      id: generateId(),
      text,
      files: attachments,
      body: {
        ...requestBody(
          { type: "submit" },
          openuiAction ? false : searchRequested,
          openuiAction ? undefined : imageOptions,
          !openuiAction && openuiRequested,
        ),
        ...(openuiAction ? { openuiAction } : {}),
      },
    });
    if (!openuiAction) {
      setSearchRequested(false);
      setOpenuiRequested(false);
      setImageOptions(undefined);
    }
  }

  const initialQueryFiredRef = useRef(false);
  useEffect(() => {
    const query = initialQuery?.trim();
    const selectedModelReady = models?.some(
      (model) => model.id === selectedId,
    );
    if (!query || initialQueryFiredRef.current || !selectedModelReady) return;
    initialQueryFiredRef.current = true;
    handleSubmit(query, []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery, models, selectedId]);

  function handleRegenerate(messageId: string) {
    if (streaming || !configured) return;
    setInferenceActivity(null);
    setContextStatus(null);
    markGenerationStarted();
    regenerate({
      messageId,
      body: requestBody(
        {
          type: "regenerate",
          targetAssistantMessageId: messageId,
        },
        false,
        imageOptionsFromMetadata(
          messages.find((message) => message.id === messageId)?.metadata,
        ),
      ),
    });
  }

  function handleFork(messageId: string) {
    if (forkChat.isPending) return;
    forkChat.mutate(
      { id: chatId, messageId },
      {
        onSuccess: ({ id }) =>
          void navigate({ to: "/chat/$id", params: { id } }),
        onError: () =>
          toast.error({
            title: t("chat.messages.forkFailed"),
            description: t("chat.errors.tryAgain"),
          }),
      },
    );
  }

  function handleCompact() {
    if (streaming || !configured || messages.length === 0) return;
    setInferenceActivity(null);
    setContextStatus(null);
    markGenerationStarted();
    void sendMessage(undefined, { body: requestBody({ type: "compact" }) });
  }

  function handleContinue(messageId: string) {
    if (streaming || !configured || messages.at(-1)?.id !== messageId) return;
    setInferenceActivity(null);
    setContextStatus(null);
    markGenerationStarted();
    void sendMessage(undefined, {
      body: requestBody({ type: "continue", targetAssistantMessageId: messageId }),
    });
  }

  function handleReconnect() {
    if (streaming || !configured) return;
    setInferenceActivity(null);
    setContextStatus(null);
    // The reply may have gone on without this view: join it, or take what
    // it left.
    reconnect();
  }

  function handleEdit(messageId: string, text: string, files: FileUIPart[]) {
    if (streaming || !configured) return;
    setInferenceActivity(null);
    setContextStatus(null);
    markGenerationStarted();
    sendMessage(
      { text, files, messageId },
      {
        body: requestBody({
          type: "edit",
          targetUserMessageId: messageId,
        }),
      },
    );
  }

  // A per-message search request is scoped to the model that supports it, so
  // switching models drops it.
  function handleSelectModel(modelId: string) {
    setSearchRequested(false);
    setOpenuiRequested(false);
    setImageOptions(undefined);
    setSelectedId(modelId);
  }

  const modelUnload = useRef(Promise.resolve());
  const lastKeptModel = useRef<string | null>(null);

  useEffect(() => {
    if (!isAdmin || !selectedModel) return;
    const keep = selectedModel.model;
    if (lastKeptModel.current === keep) return;
    lastKeptModel.current = keep;
    modelUnload.current = modelUnload.current
      .then(async () => {
        await fetch(apiUrl("/api/feri/local-ai/models/unload-others"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ keep }),
          signal: AbortSignal.timeout(8000),
        });
      })
      .catch(() => undefined);
  }, [isAdmin, selectedModel]);

  // Temporary mode is only switchable before the first message, matching the
  // header toggle's visibility rule.
  const canToggleTemporary =
    Boolean(isNew) && messages.length === 0 && !renderEmptyState;
  const showEmptyState = messages.length === 0;
  let contextUsage: { usedTokens: number; contextWindow?: number } | undefined;
  if (contextMeterEnabled) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role !== "assistant") continue;
      const stats = readMessageStats(message) ?? storedStats[message.id];
      if (stats?.contextTokens === undefined) continue;
      contextUsage = {
        usedTokens: stats.contextTokens,
        // The header describes the next turn, so a model switch must update
        // the limit immediately. The message snapshot is only an offline/error
        // fallback when the selected model config is unavailable.
        contextWindow:
          selectedModel?.contextWindow ?? stats.contextWindow,
      };
      break;
    }
  }

  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const lastAssistantText = lastAssistant
    ? lastAssistant.parts
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join("\n")
    : "";
  const lastUserMessage = [...messages].reverse().find((m) => m.role === "user");
  const activeTask = lastUserMessage
    ? lastUserMessage.parts
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join(" ")
        .trim()
        .slice(0, 300)
    : "";
  const recentChat = messages
    .slice(-4)
    .map((m) => ({
      role: (m.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
      text: m.parts
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join(" ")
        .trim()
        .slice(0, 220),
    }))
    .filter((m) => m.text.length > 0);
  const liveMatrixVoice = useLiveMatrixVoice({
    onSend: (text) => {
      handleSubmit(text, []);
    },
    onInterrupt: handleStop,
    busy: streaming,
    latestReplyId: lastAssistant?.id ?? null,
    latestReplyText: lastAssistantText,
    runningTool: streaming ? runningToolOf(lastAssistant?.parts ?? []) : null,
    talkerContext: {
      modelConfigId: selectedId,
      activeTask,
      completedTools: completedToolsOf(lastAssistant?.parts ?? []),
      partialReply: lastAssistantText.slice(-600),
      recentChat,
      skydiveEnabled,
    },
  });

  const composer = (
    <Composer
      ref={composerRef}
      configured={configured}
      streaming={streaming}
      searchAvailable={searchAvailable}
      searchUnavailableReason={searchUnavailableReason}
      searchRequested={searchAvailable && searchRequested}
      openuiAvailable={openuiAvailable}
      openuiUnavailableReason={openuiUnavailableReason}
      openuiRequested={openuiAvailable && openuiRequested}
      imageAvailable={imageAvailable}
      imageModel={imageCapability?.model}
      imageSupportsQuality={imageCapability?.supportsQuality}
      imageConfiguredSize={imageCapability?.configuredSize}
      imageOptions={imageAvailable ? imageOptions : undefined}
      onImageOptions={setImageOptions}
      dropActive={fileDrop.active}
      models={models}
      selectedModelId={selectedId}
      reasoningControls={reasoningControls}
      reasoningLevel={reasoningLevel}
      attachmentsEnabled
      projectFiles={projectFiles}
      commandActions={{
        compact: {
          onCompact: handleCompact,
          unavailableReason: streaming
            ? t("chat.composer.unavailable.waitForResponse")
            : !configured
              ? modelLoading
                ? t("chat.composer.loadingModelPlaceholder")
                : t("chat.composer.unavailable.configureModelFirst")
              : messages.length === 0
                ? t("chat.composer.unavailable.startConversationFirst")
                : undefined,
        },
        temporary: canToggleTemporary
          ? { active: temporary, onToggle: () => setTemporary((t) => !t) }
          : undefined,
        onNewChat: () => void navigate({ to: "/" }),
        onSearchChats: openPalette,
        onOpenSettings: () => void navigate({ to: "/settings" }),
        onSelectModel: handleSelectModel,
      }}
      onSelectReasoningLevel={(level) => {
        setReasoningLevels({ ...reasoningLevels, [selectedId]: level });
      }}
      onToggleSearch={() => {
        if (searchAvailable) setSearchRequested((selected) => !selected);
      }}
      onToggleOpenUI={() => {
        if (openuiAvailable) {
          setOpenuiRequested((selected) => !selected);
        }
      }}
      connectors={connectors}
      onToggleConnector={(id) => {
        const connector = connectors.find((item) => item.id === id);
        if (!connector || connector.lockedReason) return;
        setConnectorsRequested((requested) =>
          requested.includes(id)
            ? requested.filter((item) => item !== id)
            : [...requested, id],
        );
      }}
      chatQueue={chatQueue}
      onSubmit={handleSubmit}
      onStop={handleStop}
      onBeforeDictate={() => speech.stop()}
      liveMatrixVoice={liveVoiceEnabled ? liveMatrixVoice : undefined}
      isAdmin={isAdmin}
      draftUserId={session?.user.id}
      draftScope={composerDraftScope}
      draftEnabled={!temporary}
    />
  );

  return (
    <DocumentPanelProvider value={documentPanel}>
    <FilePanelProvider value={filePanel}>
    <ProjectSaveProvider value={projectSaveTarget}>
    <div className="relative flex min-w-0 flex-1 overflow-hidden">
    <div
      data-titlebar-interior={panel ? "" : undefined}
      className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
      {...fileDrop.handlers}
    >
      <ChatHeader
        shareChatId={chatPersisted && !temporary ? chatId : undefined}
        sharingDisabled={streaming}
        files={{
          count: files.outputs.length + files.uploads.length,
          open: panel !== null && panel.kind !== "context",
          onToggle: () =>
            setPanel((shown) =>
              shown && shown.kind !== "context" ? null : { kind: "files" },
            ),
        }}
        title={headerTitle}
        scheduledTaskName={scheduledTaskName}
        project={
          project && !(renderEmptyState && showEmptyState)
            ? { id: project.id, name: project.name }
            : undefined
        }
        contextUsage={
          contextUsage ??
          (contextMeterEnabled && messages.length > 0
            ? { usedTokens: 0, contextWindow: selectedModel?.contextWindow }
            : undefined)
        }
        contextPanel={
          contextMeterEnabled && messages.length > 0
            ? { open: panel?.kind === "context", onToggle: toggleContextPanel }
            : undefined
        }
        skydive={{
          enabled: skydiveEnabled,
          onToggle: () => setSkydiveEnabled(!skydiveEnabled),
        }}
        sessionUsage={sessionCostEnabled ? chatUsage?.usage : undefined}
        imageUsage={sessionCostEnabled ? chatUsage?.images : undefined}
        showTempToggle={canToggleTemporary}
        temporary={temporary}
        onToggleTemporary={() => setTemporary((t) => !t)}
        modelSlot={
          <ModelPicker
            models={models}
            selectedId={selectedId}
            onSelect={handleSelectModel}
            reasoningControls={undefined}
            reasoningLevel={reasoningLevel}
            onSelectReasoningLevel={() => undefined}
            placement="header"
          />
        }
      />

      <MiniSpeechPlayer speech={speech} isAdmin={isAdmin} />

      {fileDrop.active && (
        <FileDropOverlay
          title={t("chat.composer.dropFilesTitle")}
          description={t("chat.composer.dropFilesDescription")}
        />
      )}

      {showEmptyState && renderEmptyState && !showOnboarding ? (
        renderEmptyState(composer, { selectModel: handleSelectModel })
      ) : showEmptyState ? (
        <div className="flex flex-1 flex-col items-center justify-center px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {showOnboarding ? (
            <AdminOnboardingCard
              modelCount={models?.length ?? 0}
              onDismiss={() => setOnboardingDismissed(true)}
            />
          ) : (
            <div className="w-full max-w-3xl">
              <h1 className="mb-10 text-center text-2xl font-semibold tracking-tight md:text-3xl">
                {temporary ? t("chat.empty.temporaryTitle") : t("chat.empty.title")}
              </h1>
              {models?.length === 0 && (
                <p className="mb-6 text-center text-sm text-muted-foreground">
                  {t("chat.empty.noModels")}
                </p>
              )}
              {configured && temporary && (
                <p className="mb-6 text-center text-sm text-muted-foreground">
                  {t("chat.empty.temporaryHint")}
                </p>
              )}
              {composer}
            </div>
          )}
        </div>
      ) : (
        <>
          <MessageList
            messages={messages}
            streaming={streaming}
            status={status}
            inferenceActivity={inferenceActivity}
            contextStatus={contextStatus}
            error={error}
            reconnecting={reconnecting}
            configured={configured}
            speech={speech}
            showStats={messageStatsEnabled}
            storedStats={storedStats}
            messageTimes={messageTimes}
            hasOlderMessages={olderMessageCursor !== null}
            loadingOlderMessages={loadingOlderMessages}
            olderMessagesFailed={olderMessagesFailed}
            onLoadOlderMessages={handleLoadOlderMessages}
            onLoadAllOlderMessages={handleLoadAllOlderMessages}
            onRegenerate={handleRegenerate}
            onContinue={handleContinue}
            onFork={
              forkingSupported && chatPersisted && !temporary
                ? handleFork
                : undefined
            }
                onImageReference={imageAvailable && imageCapability?.supportsEditing !== false ? (file) => {
                  composerRef.current?.addReference(file);
                  setImageOptions({ size: "auto", quality: "auto" });
                } : undefined}
            onOpenUIAction={
              configured && !streaming && chatQueue.messages.length === 0
                ? (action) => handleSubmit(action.message, [], action)
                : undefined
            }
            onQuote={(text) => composerRef.current?.addQuote(text)}
            onEdit={handleEdit}
            onReconnect={handleReconnect}
          />

          <div className="shrink-0 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <div className="mx-auto max-w-3xl">
              {replyAlert.missed && !temporary && <AlertsIntro agents={isAdmin} />}
              {isAdmin && <ShellApprovalBanner active={streaming} />}
              {composer}
            </div>
          </div>
        </>
      )}
    </div>
    {panel?.kind === "context" && (
      <ContextInspectorPanel
        chatId={chatId}
        messages={messages}
        storedStats={storedStats}
        contextUsage={contextUsage}
        sessionUsage={chatUsage?.usage}
        projectName={project?.name}
        modelName={selectedModel?.label ?? selectedModel?.model}
        streaming={streaming}
        onCompact={configured && messages.length > 0 ? handleCompact : undefined}
        onClose={closePanel}
      />
    )}
    {panel?.kind === "files" && (
      <ChatFilesPanel
        files={files}
        onOpenFile={openFile}
        onOpenDocument={openDocument}
        onClose={closePanel}
      />
    )}
    {documentTarget && (
      <DocumentPanel
        messages={messages}
        toolCallId={documentTarget}
        streaming={streaming}
        onSelect={openDocument}
        onBack={showFiles}
        onClose={closePanel}
      />
    )}
    {fileTarget && <FilePanel file={fileTarget} onBack={showFiles} onClose={closePanel} />}
    </div>
    </ProjectSaveProvider>
    </FilePanelProvider>
    </DocumentPanelProvider>
  );
}

/** The newest tool call of a reply that is still waiting for its result. */
function runningToolOf(parts: readonly unknown[]): { id: string; name: string } | null {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i] as { type?: string; state?: string; toolCallId?: string; toolName?: string };
    const isTool = part?.type === "dynamic-tool" || part?.type?.startsWith("tool-");
    if (!isTool || !part.toolCallId) continue;
    if (part.state === "input-streaming" || part.state === "input-available") {
      return { id: part.toolCallId, name: part.toolName ?? part.type ?? "" };
    }
    return null;
  }
  return null;
}

function completedToolsOf(parts: readonly unknown[]): string[] {
  const names: string[] = [];
  for (const raw of parts) {
    const part = raw as { type?: string; state?: string; toolName?: string };
    const isTool = part?.type === "dynamic-tool" || part?.type?.startsWith("tool-");
    if (!isTool || part.state !== "output-available") continue;
    const name = part.toolName ?? part.type ?? "";
    if (name) names.push(name);
  }
  return names.slice(-8);
}
