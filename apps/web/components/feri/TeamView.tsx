"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUp, ChevronDown, FolderOpen, FolderPlus, Globe, Loader2, Monitor, PanelRight, Plus, Square, Users, Volume2, Coins, Paperclip, X, Copy, Check, FileText } from "lucide-react";
import { Radio } from "@base-ui/react/radio";
import { Popover } from "@base-ui/react/popover";
import { formatInteger } from "@/lib/chat/stats";
import { Streamdown } from "streamdown";
import { MESSAGE_MARKDOWN_PLUGINS } from "@/lib/chat/markdown";
import { stripMarkdown } from "@/lib/chat/message";
import { DictateButton, DictateError } from "@/components/chat/DictateButton";
import {
  LiveMatrixInlineAvatar,
  LiveMatrixTopGlow,
  LiveMatrixVoiceButton,
  LiveMatrixVoiceHeader,
  useLiveMatrixVoice,
} from "@/components/feri/LiveMatrixVoice";
import { useFileDropZone } from "@/components/chat/FileDropZone";
import { MessageActionButton } from "@/components/chat/MessageActions";
import { MiniSpeechPlayer } from "@/components/chat/MiniSpeechPlayer";
import { authClient } from "@/lib/auth/client";
import { desktopBridge } from "@/lib/desktop";
import { teamHtmlPreview, teamReplyText } from "@/lib/feri/team-reply";
import { useDictation } from "@/lib/useDictation";
import { useSpeech } from "@/lib/useSpeech";
import { motionClasses } from "@/lib/motion";
import { RadioGroup } from "@/components/ui/radio-group";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { AgentLogo, useFoundAgents, type FoundAgent } from "@/components/settings/feri/AgentsOverview";
import {
  localAi,
  post,
  useLocalModels,
  useTeamChat,
  useTeamChats,
  type LocalTeamMemberId,
  type MemberPermissions,
  type RunChange,
  type TeamMember,
  type TeamMemberId,
  type TeamRun,
  type WorkRole,
} from "@/lib/feri/client";
import { useAdminModelConfigs } from "@/lib/queries/modelConfigs";
import { useLocalStorage } from "@/lib/useLocalStorage";
import { ThinkButton } from "@/components/chat/ThinkButton";
import { writeText as clipboardWriteText } from "clipboard-polyfill";
import type { ModelReasoningControls, ModelReasoningLevel } from "@fa-ki-agent/shared";
import { cn } from "@/lib/utils";

type Role = "l" | "h" | "o";
type Think = "off" | "low" | "medium" | "high";
type Attachment = { path: string; name: string; size: number; image: boolean; preview?: string };

/** Every agent understands Off / Low / Medium / High; the service maps it to each CLI's own flag. */
const THINK_CONTROLS: ModelReasoningControls = { toggle: true, defaultLevel: "medium", efforts: ["low", "medium", "high"] };
const thinkOf = (level: ModelReasoningLevel): Think =>
  level === "off" ? "off" : level === "low" || level === "minimal" ? "low" : level === "medium" || level === "on" ? "medium" : "high";
type Mode = "team" | "single";

const LOCAL_MEMBERS: LocalTeamMemberId[] = ["lo", "lo2", "lo3"];
const ORDER: TeamMemberId[] = ["cc", "cx", "ag", "he", ...LOCAL_MEMBERS, "or"];
const WORK_ROLE_OPTIONS: WorkRole[] = ["auto", "plan", "dev", "design", "test", "review"];
const DEFAULT_TEAM: Record<TeamMemberId, Role> = { cc: "l", ag: "h", cx: "o", he: "o", lo: "o", lo2: "o", lo3: "o", or: "o" };
const DEFAULT_SINGLE: Record<TeamMemberId, boolean> = { cc: true, cx: false, ag: false, he: false, lo: false, lo2: false, lo3: false, or: false };
type ExtraLocalPicks = Partial<Record<Exclude<LocalTeamMemberId, "lo">, string>>;
const DEFAULT_EXTRA_LOCAL_PICKS: ExtraLocalPicks = {};
type WorkRolePicks = Partial<Record<TeamMemberId, WorkRole>>;
const DEFAULT_WORK_ROLES: WorkRolePicks = {};

const isLocalMember = (id: TeamMemberId): id is LocalTeamMemberId => LOCAL_MEMBERS.some((local) => local === id);

function workRoleLabel(t: TFunction, role: WorkRole | undefined): string {
  switch (role) {
    case "plan": return t("feri.agents.workRolePlan");
    case "dev": return t("feri.agents.workRoleDev");
    case "design": return t("feri.agents.workRoleDesign");
    case "test": return t("feri.agents.workRoleTest");
    case "review": return t("feri.agents.workRoleReview");
    default: return t("feri.agents.workRoleAuto");
  }
}

function rolePermissionSummary(t: TFunction, role: WorkRole, localOnly: boolean): string {
  const parts: string[] = [t("feri.agents.permRead")];
  if (role === "plan" || role === "review") {
    parts.push(t("feri.agents.permReadOnly"), t("feri.agents.permTypecheck"));
  } else if (role === "test") {
    parts.push(t("feri.agents.permWriteTests"), t("feri.agents.permTypecheck"));
    if (localOnly) parts.push(t("feri.agents.permTests"));
  } else if (role === "design") {
    parts.push(t("feri.agents.permWriteAll"), t("feri.agents.permPreview"));
  } else {
    parts.push(t("feri.agents.permWriteAll"), t("feri.agents.permTypecheck"));
    if (localOnly) parts.push(t("feri.agents.permTests"));
  }
  return parts.join(" · ");
}

function livePermissionSummary(t: TFunction, perms: MemberPermissions): string {
  const parts: string[] = [
    perms.write === "none"
      ? t("feri.agents.permReadOnly")
      : perms.write === "tests"
        ? t("feri.agents.permWriteTests")
        : t("feri.agents.permWriteAll"),
  ];
  if (perms.typecheck) parts.push(t("feri.agents.permTypecheck"));
  if (perms.tests) parts.push(t("feri.agents.permTests"));
  if (perms.preview) parts.push(t("feri.agents.permPreview"));
  if (!perms.internet) parts.push(t("feri.agents.permOffline"));
  return parts.join(" · ");
}

const RADIO =
  "flex min-h-6 min-w-0 cursor-pointer items-center justify-center rounded-md px-2 text-xs font-medium text-muted-foreground motion-colors outline-none select-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-background data-checked:text-foreground data-checked:shadow-xs data-disabled:cursor-default data-disabled:opacity-40";
const SELECT =
  "max-w-full truncate rounded-md border bg-transparent px-1.5 py-0.5 text-[11px] text-muted-foreground outline-none";

function MemberIcon({ id, className = "size-4" }: { id: TeamMemberId; className?: string }) {
  if (isLocalMember(id)) return <Monitor className={className} />;
  if (id === "or") return <Globe className={className} />;
  return <AgentLogo id={id} className={className} />;
}

function Markdown({ children, internetRestricted }: { children: string; internetRestricted?: boolean }) {
  return (
    <Streamdown
      className="font-sans space-y-3 text-sm leading-relaxed"
      plugins={MESSAGE_MARKDOWN_PLUGINS}
      mode="static"
      disallowedElements={internetRestricted ? ["img"] : undefined}
    >
      {children}
    </Streamdown>
  );
}

/** FA KI Agent: a running chat with the agents on this Mac – with a lead (team) or each one directly. */
export function TeamView() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const agents = useFoundAgents();
  const local = useLocalModels();
  const chats = useTeamChats();
  const { data: configs = [] } = useAdminModelConfigs();

  const [mode, setMode] = useLocalStorage<Mode>("feri.teamMode", "team");
  const [team, setTeam] = useLocalStorage<Record<TeamMemberId, Role>>("feri.team", DEFAULT_TEAM);
  const [single, setSingle] = useLocalStorage<Record<TeamMemberId, boolean>>("feri.teamSingle", DEFAULT_SINGLE);
  const [tasks, setTasks] = useLocalStorage<Partial<Record<TeamMemberId, string>>>("feri.teamTasks", {});
  const [task, setTask] = useLocalStorage<string>("feri.teamTask", "");
  const [folder, setFolder] = useLocalStorage<string>("feri.teamFolderPath", "");
  const [localPick, setLocalPick] = useLocalStorage<string>("feri.teamLocalModel", "");
  const [extraLocalPicks, setExtraLocalPicks] = useLocalStorage("feri.teamExtraLocalModels", DEFAULT_EXTRA_LOCAL_PICKS);
  const [workRoles, setWorkRoles] = useLocalStorage<WorkRolePicks>("feri.teamWorkRoles", DEFAULT_WORK_ROLES);
  const [orPick, setOrPick] = useLocalStorage<string>("feri.teamOpenRouterModel", "");
  const [picks, setPicks] = useLocalStorage<Partial<Record<TeamMemberId, { model?: string; effort?: string }>>>("feri.teamAgentModels", {});
  const [chatId, setChatId] = useLocalStorage<string>("feri.teamChatId", "");
  const [showMembers, setShowMembers] = useState(false);
  const [think, setThink] = useLocalStorage<Think>("feri.teamThink", "medium");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingPreview = useRef<string | null>(null);
  const [sending, setSending] = useState(false);
  const [settingUpAntigravity, setSettingUpAntigravity] = useState(false);
  const chat = useTeamChat(chatId);
  const bottom = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const taskRef = useRef(task);
  useEffect(() => {
    taskRef.current = task;
  }, [task]);
  const speech = useSpeech();
  const { data: authSession } = authClient.useSession();
  const isAdmin = authSession?.user.role === "admin";
  const dictation = useDictation((text) => {
    // Transcription resolves after the recording, so add to whatever was typed meanwhile.
    const prev = taskRef.current.trimEnd();
    setTask(prev ? `${prev} ${text}` : text);
    setTimeout(() => field.current?.focus({ preventScroll: true }), 0);
  });

  const runs = chat.data?.runs ?? [];
  const running = runs.find((r) => r.status === "running");
  const lastUpdate = JSON.stringify(
    runs.at(-1)?.members.map((m) => [m.status, m.result?.length, m.output.length, m.activity?.length ?? 0, m.liveThink?.length ?? 0, m.liveText?.length ?? 0]),
  );
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [runs.length, lastUpdate]);

  const localModels = local.data?.models ?? [];
  const localModelFor = (id: LocalTeamMemberId) =>
    localModels.find((m) => m.path === (id === "lo" ? localPick : extraLocalPicks[id])) ?? localModels[0];
  const chooseLocalModel = (id: LocalTeamMemberId, path: string) => {
    if (id === "lo") setLocalPick(path);
    else setExtraLocalPicks({ ...extraLocalPicks, [id]: path });
  };
  const orModels = configs.filter((c) => c.providerId === "openrouter");
  const orModel = orModels.find((c) => c.model === orPick) ?? orModels[0];
  const pathOf = (id: TeamMemberId) => agents.data?.find((a) => a.id === id)?.path;
  const available = (id: TeamMemberId) =>
    isLocalMember(id) ? !!localModelFor(id) : id === "or" ? !!orModel : !!pathOf(id) || agents.isPending;
  const canSetUpAntigravity = agents.data?.some((agent) => agent.id === "ag" && agent.canSetUp);

  const setUpAntigravity = async () => {
    setSettingUpAntigravity(true);
    try {
      const { agents: updated } = await post<{ agents: FoundAgent[] }>("agents/antigravity/setup");
      queryClient.setQueryData(["feri", "agents"], updated);
      toast.success(t("feri.agents.agySetUp"));
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    } finally {
      setSettingUpAntigravity(false);
    }
  };

  const names: Record<TeamMemberId, string> = {
    cc: "Claude Code",
    cx: "Codex",
    ag: "Gemini / Antigravity",
    he: "Hermes",
    lo: t("feri.agents.localModel"),
    lo2: `${t("feri.agents.localModel")} 2`,
    lo3: `${t("feri.agents.localModel")} 3`,
    or: t("feri.agents.openRouter"),
  };

  const lead = ORDER.find((id) => team[id] === "l");
  const helpers = ORDER.filter((id) => team[id] === "h" && id !== lead);
  const active = ORDER.filter((id) => single[id]);
  const empty = !chatId || (chat.isSuccess && runs.length === 0) || chat.isError;

  const setRole = (id: TeamMemberId, role: Role) => {
    const next = { ...team };
    if (role === "l") for (const k of ORDER) if (next[k] === "l") next[k] = "h";
    next[id] = role;
    setTeam(next);
  };

  const status = (() => {
    if (mode === "team") {
      if (!lead) return t("feri.agents.noLead");
      if (!helpers.length) return t("feri.agents.alone", { name: names[lead] });
      return t("feri.agents.leads", { name: names[lead], count: helpers.length });
    }
    if (!active.length) return t("feri.agents.noneActive");
    if (active.length === 1) return t("feri.agents.alone", { name: names[active[0]] });
    return t("feri.agents.activeCount", { count: active.length });
  })();

  const canSend =
    !sending &&
    !running &&
    uploading === 0 &&
    (mode === "team"
      ? !!lead && (!!task.trim() || attachments.length > 0)
      : active.length > 0 && active.every((id) => (tasks[id] ?? "").trim() || task.trim() || attachments.length > 0));

  const addFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    setUploading((n) => n + list.length);
    for (const file of list) {
      try {
        const saved = await localAi<Attachment>(`team/upload?name=${encodeURIComponent(file.name || "bild.png")}`, {
          method: "POST",
          body: file,
          headers: { "Content-Type": "application/octet-stream" },
        });
        setAttachments((prev) => [...prev, { ...saved, preview: saved.image ? URL.createObjectURL(file) : undefined }]);
      } catch (error) {
        toast.error({ title: error instanceof Error ? error.message : String(error) });
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const fileDrop = useFileDropZone({ onFiles: (files) => void addFiles(files) });

  const send = async (overrideTask?: string) => {
    const trimmed = (overrideTask ?? task).trim();
    const canSendNow =
      !sending &&
      !running &&
      uploading === 0 &&
      (mode === "team"
        ? !!lead && (!!trimmed || attachments.length > 0)
        : active.length > 0 && active.every((id) => (tasks[id] ?? "").trim() || trimmed || attachments.length > 0));
    if (!canSendNow) return;
    const members =
      mode === "team"
        ? [
            { id: lead!, role: "l" as const, workRole: workRoles[lead!] ?? "auto" },
            ...helpers.map((id) => ({ id, role: "h" as const, workRole: workRoles[id] ?? "auto" })),
          ]
        : active.map((id) => ({ id, role: "h" as const, workRole: workRoles[id] ?? "auto", task: (tasks[id] ?? "").trim() }));
    setSending(true);
    try {
      const run = await post<TeamRun>("team/start", {
        chatId: empty ? undefined : chatId,
        mode,
        task: trimmed,
        members,
        folder: empty ? folder || undefined : undefined,
        localModels: Object.fromEntries(LOCAL_MEMBERS.map((id) => [id, localModelFor(id)?.path])),
        openrouterModel: orModel?.model,
        think,
        agentModels: picks,
        files: attachments.map((a) => a.path),
      });
      pendingPreview.current = run.id;
      setTask("");
      for (const a of attachments) if (a.preview) URL.revokeObjectURL(a.preview);
      setAttachments([]);
      if (mode === "single") setTasks({});
      setShowMembers(false);
      setChatId(run.chatId);
      void queryClient.invalidateQueries({ queryKey: ["feri", "team-chat", run.chatId] });
      void queryClient.invalidateQueries({ queryKey: ["feri", "team-chats"] });
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    } finally {
      setSending(false);
    }
  };

  const latestFinishedRun = [...runs].reverse().find((r) => r.status !== "running");
  const latestReplyText = latestFinishedRun ? teamReplyText(latestFinishedRun) : "";
  useEffect(() => {
    if (!latestFinishedRun || latestFinishedRun.id !== pendingPreview.current) return;
    pendingPreview.current = null;
    const html = teamHtmlPreview(latestFinishedRun);
    if (html) void desktopBridge()?.previewHtmlInBrowser?.(html).catch(() => undefined);
  }, [latestFinishedRun]);

  const liveVoice = useLiveMatrixVoice({
    onSend: (text) => {
      speech.stop();
      void send(text);
    },
    onInterrupt: () => {
      void stop();
    },
    busy: sending || Boolean(running),
    latestReplyId: latestFinishedRun?.id ?? null,
    latestReplyText,
  });

  const stop = async () => {
    if (!running) return;
    try {
      await post("team/stop", { id: running.id });
      void queryClient.invalidateQueries({ queryKey: ["feri", "team-chat", chatId] });
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    }
  };

  const pickFolder = async () => {
    try {
      const result = await post<{ path: string | null }>("choose-folder");
      if (result.path) setFolder(result.path.replace(/\/$/, ""));
    } catch {
      toast.error({ title: t("feri.agents.offlineTeam") });
    }
  };

  const chatFolder = !empty ? chat.data?.folder : folder;
  const placeholder =
    mode === "team"
      ? t("feri.agents.messagePlaceholder", { name: lead ? names[lead] : "…" })
      : active.length === 1
        ? t("feri.agents.messagePlaceholder", { name: names[active[0]] })
        : t("feri.agents.commonTask");

  const membersCard = (
    <div className="rounded-xl border bg-card">
      <div className="flex items-center border-b px-4 py-2.5">
        <RadioGroup
          aria-label={t("feri.agents.team")}
          value={mode}
          onValueChange={(v) => setMode(v as Mode)}
          className="grid w-[180px] auto-cols-fr grid-flow-col gap-0.5 rounded-lg border bg-muted/30 p-0.5"
        >
          <Radio.Root value="team" className={RADIO}>{t("feri.agents.modeTeam")}</Radio.Root>
          <Radio.Root value="single" className={RADIO}>{t("feri.agents.modeSingle")}</Radio.Root>
        </RadioGroup>
      </div>
      <div className="divide-y divide-border/70">
        {ORDER.map((id) => {
          const ok = available(id);
          const on = mode === "team" ? (team[id] ?? "o") !== "o" : !!single[id];
          return (
            <div key={id} className="px-4 py-2.5">
              <div className="flex items-center gap-3">
                <span
                  className={cn("size-2 shrink-0 rounded-full", on && ok ? "bg-green-400" : "bg-red-500")}
                  title={!ok ? t("feri.agents.leadUnavailable", { name: names[id] }) : on ? t("feri.common.ready") : t("feri.agents.stopped")}
                />
                <div className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-background">
                  <MemberIcon id={id} />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    {names[id]}
                    {id === "ag" && <span className="text-xs text-muted-foreground"> · {t("feri.agents.agyTeamNote")}</span>}
                  </span>
                  {id === "ag" && canSetUpAntigravity && (
                    <Button type="button" size="xs" variant="outline" className="mt-0.5" disabled={settingUpAntigravity} onClick={() => void setUpAntigravity()}>
                      {t(settingUpAntigravity ? "feri.agents.agySettingUp" : "feri.agents.agySetUpAction")}
                    </Button>
                  )}
                  {isLocalMember(id) &&
                    (localModels.length ? (
                      <select aria-label={names[id]} value={localModelFor(id)?.path} onChange={(e) => chooseLocalModel(id, e.target.value)} className={cn(SELECT, "mt-0.5")}>
                        {localModels.map((m) => <option key={m.path} value={m.path}>{m.name}</option>)}
                      </select>
                    ) : (
                      <span className="mt-0.5 inline-flex rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground">{t("feri.agents.noModel")}</span>
                    ))}
                  {id === "or" &&
                    (orModels.length ? (
                      <select aria-label={names.or} value={orModel?.model} onChange={(e) => setOrPick(e.target.value)} className={cn(SELECT, "mt-0.5")}>
                        {orModels.map((c) => <option key={c.id} value={c.model}>{c.model.split("/").pop()}</option>)}
                      </select>
                    ) : (
                      <span className="mt-0.5 inline-flex rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground">{t("feri.agents.noModel")}</span>
                    ))}
                </div>
                {mode === "team" ? (
                  <RadioGroup
                    aria-label={names[id]}
                    value={team[id] ?? "o"}
                    onValueChange={(v) => setRole(id, v as Role)}
                    className="grid w-[198px] auto-cols-fr grid-flow-col gap-0.5 rounded-lg border bg-muted/30 p-0.5"
                  >
                    <Radio.Root value="l" className={RADIO}>{t("feri.agents.lead")}</Radio.Root>
                    <Radio.Root value="h" className={RADIO}>{t("feri.agents.helper")}</Radio.Root>
                    <Radio.Root value="o" className={RADIO}>{t("feri.agents.off")}</Radio.Root>
                  </RadioGroup>
                ) : (
                  <RadioGroup
                    aria-label={names[id]}
                    value={single[id] ? "on" : "off"}
                    onValueChange={(v) => setSingle({ ...single, [id]: v === "on" })}
                    className="grid w-[132px] auto-cols-fr grid-flow-col gap-0.5 rounded-lg border bg-muted/30 p-0.5"
                  >
                    <Radio.Root value="on" className={RADIO}>{t("feri.agents.on")}</Radio.Root>
                    <Radio.Root value="off" className={RADIO}>{t("feri.agents.off")}</Radio.Root>
                  </RadioGroup>
                )}
              </div>
              {on && (
                <div className="mt-1.5 ml-[52px] flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                  <label className="inline-flex items-center gap-1">
                    <span>{t("feri.agents.workRoleLabel")}:</span>
                    <select
                      aria-label={`${names[id]} ${t("feri.agents.workRoleLabel")}`}
                      value={workRoles[id] ?? "auto"}
                      onChange={(e) => setWorkRoles({ ...workRoles, [id]: e.target.value as WorkRole })}
                      className={SELECT}
                    >
                      {WORK_ROLE_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          {workRoleLabel(t, option)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span className="truncate">
                    {rolePermissionSummary(
                      t,
                      workRoles[id] ?? "auto",
                      isLocalMember(id) &&
                        (mode === "team"
                          ? [lead, ...helpers].every((m) => !m || isLocalMember(m))
                          : active.every((m) => isLocalMember(m))),
                    )}
                  </span>
                </div>
              )}
              {mode === "single" && single[id] && active.length > 1 && (
                <input
                  value={tasks[id] ?? ""}
                  onChange={(e) => setTasks({ ...tasks, [id]: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  placeholder={t("feri.agents.rowTask", { name: names[id] })}
                  className="mt-2 ml-[52px] w-[calc(100%-52px)] rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      {...fileDrop.handlers}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-4 py-2">
        <Button variant="ghost" size="sm" onClick={() => setChatId("")} disabled={empty}>
          <Plus data-icon="inline-start" />
          {t("feri.agents.newTeamChat")}
        </Button>
        {!!chats.data?.chats.length && (
          <select
            aria-label={t("feri.agents.earlierChats")}
            value={empty ? "" : chatId}
            onChange={(e) => setChatId(e.target.value)}
            className="h-8 max-w-[260px] truncate rounded-md border bg-transparent px-2 text-xs text-muted-foreground outline-none"
          >
            <option value="">{t("feri.agents.earlierChats")}</option>
            {chats.data.chats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title || c.id}
              </option>
            ))}
          </select>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-1.5">
          {!empty && <TeamUsage runs={runs} />}
          {!empty && (
            <Button variant="ghost" size="sm" onClick={() => setShowMembers(!showMembers)}>
              <Users data-icon="inline-start" />
              {t("feri.agents.members")}
              <ChevronDown className={cn("size-3.5 transition-transform", showMembers && "rotate-180")} />
            </Button>
          )}
          {empty ? (
            <>
              <Button variant="outline" size="sm" className="min-w-0" onClick={() => void pickFolder()} title={folder || undefined}>
                <FolderPlus data-icon="inline-start" />
                <span className="truncate">{folder ? folder.replace(/^\/Users\/[^/]+/, "~") : t("feri.agents.folderAuto")}</span>
              </Button>
              {folder && (
                <Button variant="ghost" size="sm" onClick={() => setFolder("")}>
                  {t("feri.agents.folderReset")}
                </Button>
              )}
            </>
          ) : (
            chatFolder && (
              <Button variant="ghost" size="sm" className="min-w-0" onClick={() => void post("reveal", { path: chatFolder }).catch(() => undefined)} title={chatFolder}>
                <FolderOpen data-icon="inline-start" />
                <span className="max-w-[200px] truncate">{chatFolder.replace(/^\/Users\/[^/]+/, "~")}</span>
              </Button>
            )
          )}
          {desktopBridge()?.toggleBrowser && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-full"
              onClick={() => void desktopBridge()?.toggleBrowser?.()}
              aria-label={t("feri.chat.browserToggle")}
              title={t("feri.chat.browserToggle")}
            >
              <PanelRight />
            </Button>
          )}
        </div>
      </div>

      {!empty && showMembers && (
        <div className="max-h-[60vh] shrink-0 overflow-y-auto border-b bg-background/95 px-6 py-3 shadow-sm">
          <div className="mx-auto w-full max-w-3xl">
            {membersCard}
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-6">
        <div className="mx-auto w-full max-w-3xl space-y-5 py-6">
          {empty && (
            <div className="pt-[4vh] text-center">
              <h1 className="text-2xl font-semibold tracking-tight">{t("feri.agents.teamTitle")}</h1>
              <p className="mt-1 text-sm text-muted-foreground">{t("feri.agents.teamDescription")}</p>
            </div>
          )}

          {empty && membersCard}

          {runs.map((run) => <Turn key={run.id} run={run} speech={speech} />)}
          <div ref={bottom} />
        </div>
      </div>

      <MiniSpeechPlayer speech={speech} isAdmin={isAdmin} />
      <div className="shrink-0 px-6 pb-4">
        <div className="mx-auto mb-2 w-full max-w-3xl empty:hidden">
          <DictateError
            error={dictation.error}
            isAdmin={isAdmin}
            onDismiss={dictation.clearError}
            onRecordAgain={() => {
              speech.stop();
              void dictation.start();
            }}
          />
        </div>
        <div
          className={cn(
            "relative overflow-hidden mx-auto flex w-full max-w-3xl flex-col gap-2 rounded-3xl border bg-background px-3.5 pt-3.5 pb-2.5 shadow-sm motion-colors",
            fileDrop.active && "border-primary ring-3 ring-primary/30",
          )}
        >
          <LiveMatrixTopGlow voice={liveVoice} />
          <div className={cn("flex min-w-0", liveVoice.active ? "items-stretch gap-3" : "flex-col")}>
            <LiveMatrixInlineAvatar voice={liveVoice} />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <LiveMatrixVoiceHeader voice={liveVoice} />
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          {(attachments.length > 0 || uploading > 0) && (
            <div className="flex flex-wrap gap-2 px-1">
              {attachments.map((a) => (
                <div key={a.path} className="group relative flex items-center gap-2 rounded-xl border bg-muted/30 py-1 pr-7 pl-1 text-xs">
                  {a.preview ? (
                    <img src={a.preview} alt="" className="size-9 rounded-lg object-cover" />
                  ) : (
                    <span className="flex size-9 items-center justify-center rounded-lg bg-background">
                      <FileText className="size-4 text-muted-foreground" />
                    </span>
                  )}
                  <span className="max-w-[160px] truncate">{a.name}</span>
                  <button
                    type="button"
                    aria-label={t("feri.agents.attachRemove", { name: a.name })}
                    onClick={() => {
                      if (a.preview) URL.revokeObjectURL(a.preview);
                      setAttachments((prev) => prev.filter((x) => x.path !== a.path));
                    }}
                    className="absolute top-1 right-1 rounded-full p-0.5 text-muted-foreground motion-colors hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
              {uploading > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 text-xs text-muted-foreground">
                  <Loader2 className={cn("size-3.5", motionClasses.spinner)} />
                  {t("feri.agents.attachUploading")}
                </span>
              )}
            </div>
          )}
          <textarea
            ref={field}
            rows={2}
            value={task}
            onChange={(e) => setTask(e.target.value)}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files);
              if (files.length) {
                e.preventDefault();
                void addFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={placeholder}
            className="w-full resize-none border-0 bg-transparent px-1 text-base outline-none placeholder:text-muted-foreground md:text-sm"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-full"
              aria-label={t("feri.agents.attach")}
              title={t("feri.agents.attach")}
              onClick={() => fileInput.current?.click()}
            >
              <Plus />
            </Button>
            <ThinkButton controls={THINK_CONTROLS} level={think} onSelect={(level) => setThink(thinkOf(level))} />
            <Popover.Root>
              <Popover.Trigger
                type="button"
                className="inline-flex items-center gap-1.5 rounded-full border bg-accent/50 px-2 py-0.5 text-xs text-muted-foreground motion-colors hover:text-foreground data-popup-open:text-foreground"
              >
                {status}
                <ChevronDown className="size-3" />
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Positioner side="top" align="start" sideOffset={8} collisionPadding={8} className="z-50">
                  <Popover.Popup className="max-h-[min(70vh,var(--available-height))] w-72 overflow-y-auto rounded-xl border bg-popover p-2 text-popover-foreground shadow-lg outline-none">
                    {(mode === "team" ? ORDER.filter((id) => id === lead || helpers.includes(id)) : active).map((id) => {
                      const pick = picks[id] ?? {};
                      const found = agents.data?.find((a) => a.id === id)?.models ?? [];
                      const models =
                        isLocalMember(id)
                          ? localModels.map((m) => ({ id: m.path, name: m.name }))
                          : id === "or"
                            ? orModels.map((c) => ({ id: c.model, name: c.model.split("/").pop() ?? c.model }))
                            : [{ id: "", name: t("feri.agents.defaultModel") }, ...found];
                      const model = found.find((m) => m.id === pick.model);
                      const current = isLocalMember(id) ? (localModelFor(id)?.path ?? "") : id === "or" ? (orModel?.model ?? "") : (model?.id ?? "");
                      const efforts = model ? model.efforts : [...new Set(found.flatMap((m) => m.efforts))];
                      const choose = (value: string) => {
                        if (isLocalMember(id)) chooseLocalModel(id, value);
                        else if (id === "or") setOrPick(value);
                        else setPicks({ ...picks, [id]: { ...pick, model: value } });
                      };
                      return (
                        <div key={id} className="border-b border-border/70 py-2 first:pt-0">
                          <div className="flex items-center gap-2 px-1.5 pb-1 text-xs font-semibold">
                            <MemberIcon id={id} className="size-3.5" />
                            {names[id]}
                          </div>
                          {models.map((m) => (
                            <button key={m.id} type="button" aria-pressed={current === m.id} onClick={() => choose(m.id)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs hover:bg-accent">
                              <Check className={cn("size-3.5 shrink-0", current !== m.id && "invisible")} />
                              <span className="truncate">{m.name}</span>
                            </button>
                          ))}
                          {efforts.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1 px-1.5 pt-1.5">
                              <span className="text-[11px] text-muted-foreground">{t("feri.agents.effort")}</span>
                              {["", ...efforts].map((level) => {
                                const on = (efforts.includes(pick.effort ?? "") ? pick.effort : "") === level;
                                return (
                                  <button key={level} type="button" aria-pressed={on} onClick={() => setPicks({ ...picks, [id]: { ...pick, effort: level } })} className={cn("rounded-md border px-1.5 py-0.5 text-[11px]", on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                                    {level || t("feri.agents.defaultEffort")}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <button type="button" onClick={() => setShowMembers(!showMembers)} className="mt-1 flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-xs hover:bg-accent">
                      <Users className="size-3.5" />
                      {t("feri.agents.members")}
                    </button>
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
            </div>
            <div className="flex items-center gap-1">
            <DictateButton dictation={dictation} disabled={sending || liveVoice.active} onBeforeStart={() => speech.stop()} />
            <LiveMatrixVoiceButton voice={liveVoice} disabled={sending} />
            {running ? (
              <button
                type="button"
                onClick={() => void stop()}
                aria-label={t("feri.agents.stop")}
                className="inline-flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground motion-colors active:translate-y-px"
              >
                <Square className="size-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void send()}
                disabled={!canSend}
                aria-label={t("feri.agents.send")}
                className="inline-flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground motion-colors active:translate-y-px disabled:opacity-40"
              >
                <ArrowUp className="size-4" />
              </button>
            )}
            </div>
          </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** One message of the user and the answers to it. */
type Speech = ReturnType<typeof useSpeech>;

function TestApproval({ run, member }: { run: TeamRun; member: TeamMember }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const pending = member.testRequest;
  if (!pending || run.status !== "running") return null;

  const decide = async (allow: boolean, remember?: "allow" | "deny") => {
    setBusy(true);
    try {
      await post("team/test-decision", {
        id: run.id,
        request: pending.request,
        allow,
        ...(remember ? { remember } : {}),
      });
      void client.invalidateQueries({ queryKey: ["feri", "team-chat", run.chatId] });
    } catch (error) {
      setBusy(false);
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    }
  };

  const title =
    pending.kind === "shell"
      ? t("feri.agents.shellRequest", { name: member.name })
      : t("feri.agents.testRequest", { name: member.name });

  return (
    <section className="space-y-2 rounded-xl border bg-background p-4 text-sm" aria-live="polite">
      <strong>{title}</strong>
      <div className="rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap break-all">
        <bdi>{pending.folder}</bdi>
        <div>{pending.command}</div>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("feri.agents.testWarning")}{" "}
        {pending.canRemember !== false && t("feri.agents.shellRulesHint")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void decide(false)}>
          {t("feri.agents.denyTest")}
        </Button>
        {pending.canRemember !== false && (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void decide(false, "deny")}>
            {t("feri.agents.denyProjectShell")}
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void decide(true)}>
          {t("feri.agents.allowTest")}
        </Button>
        {pending.canRemember !== false && (
          <Button type="button" size="sm" disabled={busy} onClick={() => void decide(true, "allow")}>
            {t("feri.agents.allowProjectShell")}
          </Button>
        )}
      </div>
    </section>
  );
}

function RunChanges({ run }: { run: TeamRun }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const changes = run.changes ?? [];
  if (!changes.length) return null;

  const pendingCount = changes.filter((c) => c.status === "applied").length;
  const totalAdded = changes.reduce((sum, c) => sum + c.addedLines, 0);
  const totalRemoved = changes.reduce((sum, c) => sum + c.removedLines, 0);
  const canAct = run.status !== "running";

  const decide = async (action: "accept" | "revert" | "accept_all" | "revert_all", changeId?: string) => {
    const key = changeId ? `${action}:${changeId}` : action;
    setBusyKey(key);
    try {
      const res = await post<{ conflicts?: string[] }>("team/change-decision", {
        runId: run.id,
        action,
        changeId,
      });
      if (res.conflicts && res.conflicts.length > 0) {
        toast.error({ title: t("feri.agents.changeConflicts", { count: res.conflicts.length }) });
      }
      void client.invalidateQueries({ queryKey: ["feri", "team-chat", run.chatId] });
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusyKey(null);
    }
  };

  const badgeLabel = (status: RunChange["status"]) =>
    status === "accepted"
      ? t("feri.agents.changeStatusAccepted")
      : status === "reverted"
        ? t("feri.agents.changeStatusReverted")
        : t("feri.agents.changeStatusApplied");

  return (
    <section className="space-y-2 rounded-xl border bg-card p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <FileText className="size-3.5 text-muted-foreground" />
        <strong className="font-medium">{t("feri.agents.changesTitle", { count: changes.length })}</strong>
        <span className="tabular-nums text-green-600 dark:text-green-400">+{totalAdded}</span>
        <span className="tabular-nums text-red-600 dark:text-red-400">-{totalRemoved}</span>
        {run.projectPolicy?.isGitRepo && (
          <span className="rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {run.projectPolicy.gitBranch
              ? t("feri.agents.permGitBranch", { branch: run.projectPolicy.gitBranch })
              : t("feri.agents.permGitClean")}
            {run.projectPolicy.gitDirtyCount > 0
              ? ` · ${t("feri.agents.permGitDirty", { count: run.projectPolicy.gitDirtyCount })}`
              : ""}
          </span>
        )}
        {canAct && pendingCount > 0 && (
          <div className="ml-auto flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busyKey !== null}
              onClick={() => void decide("revert_all")}
            >
              {t("feri.agents.changeRevertAll")}
            </Button>
            <Button
              type="button"
              size="xs"
              disabled={busyKey !== null}
              onClick={() => void decide("accept_all")}
            >
              {t("feri.agents.changeAcceptAll")}
            </Button>
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        {changes.map((change) => (
          <details key={change.id} className="rounded-lg border bg-background">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-2.5 py-1.5">
              <span className="font-mono font-medium">{change.path}</span>
              {!change.existedBefore && (
                <span className="rounded border px-1 text-[10px] text-muted-foreground">
                  {t("feri.agents.changeNewFile")}
                </span>
              )}
              {change.memberName && <span className="text-muted-foreground">· {change.memberName}</span>}
              <span className="tabular-nums text-green-600 dark:text-green-400">+{change.addedLines}</span>
              <span className="tabular-nums text-red-600 dark:text-red-400">-{change.removedLines}</span>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                  change.status === "accepted"
                    ? "bg-green-500/15 text-green-700 dark:text-green-300"
                    : change.status === "reverted"
                      ? "bg-muted text-muted-foreground"
                      : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                )}
              >
                {badgeLabel(change.status)}
              </span>
              {change.gitDirtyBefore && (
                <span className="text-[10px] text-amber-600 dark:text-amber-400">
                  {t("feri.agents.changeGitDirtyWarning")}
                </span>
              )}
              {canAct && change.status === "applied" && (
                <span className="ml-auto flex items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busyKey !== null}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void decide("revert", change.id);
                    }}
                  >
                    {t("feri.agents.changeRevert")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    disabled={busyKey !== null}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void decide("accept", change.id);
                    }}
                  >
                    {t("feri.agents.changeAccept")}
                  </Button>
                </span>
              )}
            </summary>
            {change.diff && (
              <pre className="max-h-64 overflow-auto border-t bg-muted/20 p-2 font-mono text-[11px] leading-relaxed">
                {change.diff.split("\n").map((line, i) => (
                  <div
                    key={i}
                    className={cn(
                      line.startsWith("+") && !line.startsWith("+++")
                        ? "bg-green-500/10 text-green-700 dark:text-green-300"
                        : line.startsWith("-") && !line.startsWith("---")
                          ? "bg-red-500/10 text-red-700 dark:text-red-300"
                          : line.startsWith("@@")
                            ? "text-muted-foreground"
                            : "",
                    )}
                  >
                    {line}
                  </div>
                ))}
              </pre>
            )}
          </details>
        ))}
      </div>
    </section>
  );
}

function Turn({ run, speech }: { run: TeamRun; speech: Speech }) {
  const { t } = useTranslation();
  const lead = run.mode === "team" ? run.members.find((m) => m.role === "l") : undefined;
  const helpers = run.members.filter(
    (m) => m.role === "h" && m.status !== "skipped" && !(m.status === "waiting" && run.status !== "running"),
  );
  const ownTasks = run.mode === "single" ? run.members.filter((m) => m.task) : [];

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <div className="min-w-0 max-w-[80%] rounded-2xl bg-secondary px-4 py-2.5 text-sm whitespace-pre-wrap wrap-anywhere text-secondary-foreground">
          {run.task}
          {!!run.fileNames?.length && (
            <div className={cn("flex flex-wrap gap-1.5", run.task && "mt-2")}>
              {run.fileNames.map((name) => (
                <span key={name} className="inline-flex items-center gap-1 rounded-md bg-background/60 px-1.5 py-0.5 text-xs">
                  <Paperclip className="size-3" />
                  {name}
                </span>
              ))}
            </div>
          )}
          {ownTasks.map((m) => (
            <div key={m.id} className={cn(run.task && "mt-1.5")}>
              <span className="text-xs text-muted-foreground">{t("feri.agents.toAgent", { name: m.name })}: </span>
              {m.task}
            </div>
          ))}
        </div>
      </div>
      {lead ? (
        <Reply id={`${run.id}-${lead.id}`} member={lead} helpers={helpers} speech={speech} />
      ) : (
        run.members.map((m) => <Reply key={m.id} id={`${run.id}-${m.id}`} member={m} helpers={[]} speech={speech} />)
      )}
      {run.members.map((m) => m.testResults?.map((result, index) => (
        <details key={m.id + "-" + index} className="rounded-xl border p-3 text-xs">
          <summary className="cursor-pointer font-medium">
            {m.name} · {result.reason || t("feri.agents.testExit", { code: result.exit })}
          </summary>
          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all">
            {result.command}{"\n"}{result.output || t("feri.agents.testEmpty")}
          </pre>
        </details>
      )))}
      {run.members.map((m) => m.testRequest && (
        <TestApproval key={m.testRequest.request} run={run} member={m} />
      ))}
      <RunChanges run={run} />
    </div>
  );
}

function statusLabel(t: TFunction, m: TeamMember) {
  if (m.status === "running") {
    if (m.phase === "plan") return t("feri.agents.planning");
    if (m.phase === "final") return t("feri.agents.combining");
    return t("feri.agents.working");
  }
  if (m.status === "waiting") return m.phase === "wait" ? t("feri.agents.working") : t("feri.agents.waiting");
  if (m.status === "error") return t("feri.agents.failed");
  if (m.status === "done") return t("feri.agents.done");
  return t("feri.agents.stopped");
}

function MemberActivity({ member: m, compact = false }: { member: TeamMember; compact?: boolean }) {
  const { t } = useTranslation();
  const isRunning = m.status === "running";
  const items = m.activity ?? [];
  const hasLive = isRunning && Boolean(m.liveThink || m.liveText || (m.output && m.output !== "Arbeitet …"));
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? isRunning;

  if (!items.length && !hasLive) return null;

  const latestTitle =
    (isRunning && m.output && m.output !== "Arbeitet …" ? m.output : "") ||
    items.at(-1)?.title ||
    "";

  const kindBadge = (kind: string) => {
    if (kind === "tool") return { label: t("feri.agents.activityTool"), cls: "bg-blue-500/15 text-blue-700 dark:text-blue-300" };
    if (kind === "think") return { label: t("feri.agents.activityThinking"), cls: "bg-purple-500/15 text-purple-700 dark:text-purple-300" };
    if (kind === "guard") return { label: t("feri.agents.activityGuard"), cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" };
    if (kind === "error") return { label: t("feri.agents.failed"), cls: "bg-red-500/15 text-red-700 dark:text-red-300" };
    return { label: "Info", cls: "bg-muted text-muted-foreground" };
  };

  return (
    <div className={cn("rounded-lg border bg-muted/20 text-xs", compact && "mt-1.5 bg-background")}>
      <button
        type="button"
        onClick={() => setToggled(!open)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-muted-foreground hover:text-foreground"
      >
        {isRunning && <Loader2 className={cn("size-3 shrink-0", motionClasses.spinner)} />}
        <span className="font-medium text-foreground">
          {isRunning ? t("feri.agents.activityLive") : t("feri.agents.activityDone")}
        </span>
        {items.length > 0 && (
          <span className="text-[11px] text-muted-foreground">
            · {t("feri.agents.activitySteps", { count: items.length })}
          </span>
        )}
        {latestTitle && <span className="min-w-0 flex-1 truncate text-[11px]">{latestTitle}</span>}
        <ChevronDown className={cn("ml-auto size-3.5 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-2 border-t px-2.5 py-2">
          {items.length > 0 && (
            <ol className="max-h-44 space-y-1 overflow-y-auto pr-1">
              {items.map((item, idx) => {
                const badge = kindBadge(item.kind);
                return (
                  <li key={`${item.t}-${idx}`} className="flex items-start gap-1.5 leading-snug">
                    <span className={cn("mt-0.5 shrink-0 rounded px-1 py-0.5 text-[10px] font-medium", badge.cls)}>
                      {badge.label}
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="font-mono text-[11px] text-foreground">{item.title}</span>
                      {item.detail && (
                        <span className="ml-1.5 text-[11px] text-muted-foreground break-words">
                          {item.detail}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {isRunning && m.liveThink && (
            <div className="rounded-md border border-dashed bg-background/70 px-2 py-1.5">
              <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t("feri.agents.activityThinking")}
              </div>
              <pre className="max-h-28 overflow-y-auto font-mono text-[11px] whitespace-pre-wrap text-muted-foreground">
                {m.liveThink.slice(-1200)}
              </pre>
            </div>
          )}
          {isRunning && m.liveText && (
            <div className="rounded-md border bg-background px-2 py-1.5">
              <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t("feri.agents.activityWriting")}
              </div>
              <pre className="max-h-32 overflow-y-auto font-sans text-xs whitespace-pre-wrap text-foreground">
                {m.liveText.slice(-1500)}
              </pre>
            </div>
          )}
          {isRunning && !m.liveThink && !m.liveText && m.output && m.output !== "Arbeitet …" && (
            <pre className="max-h-28 overflow-y-auto rounded-md border bg-background px-2 py-1.5 text-[11px] whitespace-pre-wrap text-muted-foreground">
              {m.output.slice(-1200)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

/** An agent's answer; for a lead, its helpers' work folds in underneath. */
function Reply({
  id,
  member: m,
  helpers,
  speech,
}: {
  id: string;
  member: TeamMember;
  helpers: TeamMember[];
  speech: Speech;
}) {
  const { t } = useTranslation();
  const busy = m.status === "running" || m.status === "waiting";
  return (
    <div className="flex gap-3">
      <div className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-background">
        <MemberIcon id={m.id} />
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{m.name}</span>
          {m.workRole && m.workRole !== "auto" && (
            <span className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium text-foreground">
              {workRoleLabel(t, m.workRole)}
            </span>
          )}
          {(m.model || (m.id === "ag" && m.status === "done")) &&
            <span>{m.model || t("feri.agents.defaultModel")}</span>}
          {m.permissions && (
            <span className="text-[11px] text-muted-foreground/80">
              {livePermissionSummary(t, m.permissions)}
            </span>
          )}
          {busy && (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 animate-pulse rounded-full bg-green-400" />
              {statusLabel(t, m)}
            </span>
          )}
        </div>
        {helpers.length > 0 && <HelperWork helpers={helpers} />}
        <MemberActivity member={m} />
        {m.status === "done" && m.result && (
          <div className="select-text">
            <Markdown internetRestricted={m.internetRestricted}>{m.result}</Markdown>
            <div className="-ml-1.5 mt-1 flex items-center gap-1">
              <CopyButton text={m.result} />
              <SpeakButton id={id} text={m.result} speech={speech} />
              <ReplyTokens member={m} helpers={helpers} />
            </div>
          </div>
        )}
        {m.status === "error" && <p className="text-sm text-destructive whitespace-pre-wrap">{m.error}</p>}
      </div>
    </div>
  );
}

/** What the lead handed to its helpers; opens automatically while a helper is working so live steps stay visible. */
function HelperWork({ helpers }: { helpers: TeamMember[] }) {
  const { t } = useTranslation();
  const anyRunning = helpers.some((h) => h.status === "running");
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? anyRunning;
  return (
    <div className="rounded-lg border bg-card text-xs">
      <button type="button" onClick={() => setToggled(!open)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-muted-foreground">
        {anyRunning ? <Loader2 className={cn("size-3.5 shrink-0", motionClasses.spinner)} /> : <Users className="size-3.5" />}
        <span className="flex-1 truncate">
          {t("feri.agents.helpersWorked")}: {helpers.map((h) => `${h.name} · ${statusLabel(t, h)}`).join(", ")}
        </span>
        <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-2 border-t px-3 py-2">
          {helpers.map((h) => (
            <div key={h.id}>
              <div className="flex flex-wrap items-center gap-1.5">
                <MemberIcon id={h.id} className="size-3.5" />
                <span className="font-medium">{h.name}</span>
                {h.workRole && h.workRole !== "auto" && (
                  <span className="rounded border px-1 text-[10px]">{workRoleLabel(t, h.workRole)}</span>
                )}
                <span className="text-muted-foreground">· {statusLabel(t, h)}</span>
                {h.permissions && (
                  <span className="text-[10px] text-muted-foreground/80">
                    ({livePermissionSummary(t, h.permissions)})
                  </span>
                )}
              </div>
              {h.task && <p className="mt-0.5 text-muted-foreground">{h.task}</p>}
              <MemberActivity member={h} compact />
              {(h.result || h.error) && (
                <div className="mt-1 max-h-48 overflow-y-auto rounded-md border bg-background px-2 py-1.5 whitespace-pre-wrap select-text">
                  {h.result || h.error}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Reads an answer aloud with the app's own speech service, like in the other chats. */
function SpeakButton({ id, text, speech }: { id: string; text: string; speech: Speech }) {
  const { t } = useTranslation();
  const spoken = stripMarkdown(text);
  if (!spoken) return null;
  const active = speech.activeId === id;
  const loading = active && speech.status === "loading";
  const tooLong = spoken.length > 5_000;
  const label = active
    ? loading
      ? t("agents.messages.cancelLoadingSpeech")
      : t("agents.messages.stopReading")
    : tooLong
      ? t("agents.messages.readAloudLimit")
      : t("agents.messages.readAloud");
  return (
    <MessageActionButton
      label={label}
      disabled={!active && tooLong}
      onClick={() => void speech.play(id, spoken)}
      icon={
        loading ? (
          <Loader2 className={cn("size-3.5", motionClasses.spinner)} />
        ) : active ? (
          <Square className="size-3.5" />
        ) : (
          <Volume2 className="size-3.5" />
        )
      }
    />
  );
}

/** Tokens of one answer; a lead's answer includes what its helpers used for it. */
function ReplyTokens({ member, helpers }: { member: TeamMember; helpers: TeamMember[] }) {
  const { t, i18n } = useTranslation();
  const total = [member, ...helpers].reduce((sum, m) => sum + (m.usage ? m.usage.input + m.usage.output : 0), 0);
  if (!total) return null;
  return (
    <span className="text-[11px] tabular-nums text-muted-foreground">
      {t("feri.agents.usageTokens", { count: formatInteger(total, i18n.language) })}
    </span>
  );
}

/** Who used how many tokens in this chat, summed over all answers – like the usage popup in the normal chat. */
function TeamUsage({ runs }: { runs: TeamRun[] }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const rows = new Map<TeamMemberId, { name: string; input: number; output: number; cost: number | null }>();
  for (const run of runs) {
    for (const m of run.members) {
      if (!m.usage) continue;
      const row = rows.get(m.id) ?? { name: m.name, input: 0, output: 0, cost: null };
      row.input += m.usage.input;
      row.output += m.usage.output;
      // Only OpenRouter bills per token; the other agents run on subscriptions.
      if (m.id === "or" && m.usage.cost != null) row.cost = (row.cost ?? 0) + m.usage.cost;
      rows.set(m.id, row);
    }
  }
  const list = ORDER.filter((id) => rows.has(id)).map((id) => ({ id, ...rows.get(id)! }));
  const total = list.reduce((sum, r) => sum + r.input + r.output, 0);
  const cost = list.reduce((sum, r) => sum + (r.cost ?? 0), 0);
  const money = (value: number) => `$${value < 0.01 && value > 0 ? value.toFixed(4) : value.toFixed(2)}`;
  return (
    <Popover.Root>
      <Popover.Trigger
        type="button"
        title={t("feri.agents.usageTitle")}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium tabular-nums text-muted-foreground outline-none motion-colors hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[popup-open]:bg-accent data-[popup-open]:text-foreground"
      >
        <Coins className="size-4" />
        <span>{formatInteger(total, locale)}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} className="z-50">
          <Popover.Popup
            className={cn(
              "w-96 max-w-[calc(100vw-1rem)] rounded-lg border bg-popover p-4 text-xs text-popover-foreground shadow-md outline-none",
              motionClasses.popup,
            )}
          >
            <Popover.Title className="mb-3 text-sm font-semibold text-foreground">{t("feri.agents.usageTitle")}</Popover.Title>
            {list.length === 0 ? (
              <p className="text-muted-foreground">{t("feri.agents.usageNone")}</p>
            ) : (
              <table className="w-full tabular-nums">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="pb-1.5 text-left font-medium">{t("feri.agents.usageAgent")}</th>
                    <th className="pb-1.5 text-right font-medium">{t("feri.agents.usageInput")}</th>
                    <th className="pb-1.5 text-right font-medium">{t("feri.agents.usageOutput")}</th>
                    <th className="pb-1.5 text-right font-medium">{t("feri.agents.usageCost")}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id} className="border-t border-border/60">
                      <td className="py-1.5">
                        <span className="inline-flex items-center gap-1.5">
                          <MemberIcon id={r.id} className="size-3.5" />
                          {r.name}
                        </span>
                      </td>
                      <td className="py-1.5 text-right">{formatInteger(r.input, locale)}</td>
                      <td className="py-1.5 text-right">{formatInteger(r.output, locale)}</td>
                      <td className="py-1.5 text-right text-muted-foreground">
                        {r.id === "or" ? money(r.cost ?? 0) : isLocalMember(r.id) ? "–" : t("feri.agents.usageSubscription")}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t font-medium text-foreground">
                    <td className="pt-1.5">{t("feri.agents.usageTotal")}</td>
                    <td className="pt-1.5 text-right" colSpan={2}>
                      {formatInteger(total, locale)}
                    </td>
                    <td className="pt-1.5 text-right">{money(cost)}</td>
                  </tr>
                </tbody>
              </table>
            )}
            <p className="mt-3 text-muted-foreground">{t("feri.agents.usageHint")}</p>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <MessageActionButton
      label={copied ? t("agents.messages.copiedResponse") : t("agents.messages.copyResponse")}
      icon={copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      onClick={() => {
        void clipboardWriteText(text)
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1_200);
          })
          .catch(() => toast.error({ title: t("agents.messages.copyFailedTitle") }));
      }}
    />
  );
}
