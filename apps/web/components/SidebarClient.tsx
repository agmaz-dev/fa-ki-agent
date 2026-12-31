"use client";

import { desktopBridge } from "@/lib/desktop";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  CalendarClock,
  FolderPlus,
  Library,
  PanelLeft,
  Pencil,
  Search,
} from "lucide-react";
import { SidebarChatList, SidebarItem } from "@/components/SidebarChatList";
import {
  SidebarProjects,
  CreateProjectDialog,
} from "@/components/SidebarProjects";
import {
  SidebarModeToggle,
  useSidebarMode,
} from "@/components/SidebarModeToggle";
import { useSidebar } from "@/components/sidebar-context";
import {
  useScheduledTaskRunActivity,
  useScheduledTasksSupported,
} from "@/components/scheduled/ScheduledTaskActivity";
import { unreadRunChatIds } from "@fa-ki-agent/shared";
import { useActiveChatIds, useChats } from "@/lib/queries/chats";
import { usePublicCapabilities } from "@/lib/queries/capabilities";
import { useProjects } from "@/lib/queries/projects";
import { LinkPendingIndicator } from "@/components/ui/link-pending-indicator";
import { TeamChatList } from "@/components/feri/TeamChatList";
import { VideoSidebarList } from "@/components/feri/VideoSidebarList";
import { cn } from "@/lib/utils";

export function SidebarClient({ isAdmin }: { isAdmin: boolean }) {
  const { t } = useTranslation();
  const { closeMobile, closeSidebar, openPalette, pinFocusRef } = useSidebar();
  const [creatingProject, setCreatingProject] = useState(false);
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });

  const { data: capabilities } = usePublicCapabilities();
  const pinningSupported = capabilities?.capabilities.chatPinning === true;
  const { data: chats = [] } = useChats();
  const { data: activeChatIds = [] } = useActiveChatIds();
  const { data: projects = [] } = useProjects();
  const activeChats = useMemo(() => new Set(activeChatIds), [activeChatIds]);
  const scheduledTasksSupported = useScheduledTasksSupported();
  const { data: scheduledRuns } = useScheduledTaskRunActivity();
  const unreadChats = useMemo(
    () => unreadRunChatIds(scheduledRuns),
    [scheduledRuns],
  );

  // Run after React commits the refetched lists, when the destination row exists.
  useLayoutEffect(() => {
    const request = pinFocusRef.current;
    if (!request) return;
    const chat = chats.find((item) => item.id === request.id);
    if (chat ? chat.pinned !== request.pinned : request.pinned) return;
    pinFocusRef.current = null;
    if (!request.fromMenu && request.row.isConnected) return;
    const focused = document.activeElement;
    if (
      focused !== document.body && focused !== request.focusedElement &&
      !request.row.contains(focused)
    ) return;
    const target = request.sidebar.querySelector<HTMLAnchorElement>(
      `[data-chat-id="${CSS.escape(request.id)}"] a`,
    );
    (target ?? request.sidebar.querySelector<HTMLButtonElement>(
      'button[aria-label="Search chats"]',
    ))?.focus();
  }, [chats, pinFocusRef]);

  const projectOptions = useMemo(
    () => projects.map((p) => ({ id: p.id, name: p.name })),
    [projects],
  );

  const unprojected = useMemo(
    () =>
      chats
        .filter((c) => c.projectId == null && !c.pinned)
        .map((c) => ({
          id: c.id,
          title: c.title,
          pinned: c.pinned,
          kind: c.kind,
          updatedAt: c.updatedAt,
          scheduledTaskName: c.scheduledTaskName,
        })),
    [chats],
  );

  const projectsWithChats = useMemo(() => {
    const byProject = new Map<
      string,
      {
        id: string;
        title: string | null;
        kind: "text" | "voice";
        pinned?: boolean;
        scheduledTaskName?: string;
      }[]
    >();
    for (const c of chats) {
      if (!c.projectId) continue;
      const list = byProject.get(c.projectId) ?? [];
      list.push({
        id: c.id,
        title: c.title,
        kind: c.kind,
        pinned: c.pinned,
        scheduledTaskName: c.scheduledTaskName,
      });
      byProject.set(c.projectId, list);
    }
    return projectOptions.map((p) => ({
      ...p,
      chats: byProject.get(p.id) ?? [],
    }));
  }, [chats, projectOptions]);

  const chatSidebar = (
    <>
      <nav className="flex flex-col gap-0.5 py-1">
        <Link
          to="/"
          onClick={(e) => {
            closeMobile();
            if (pathname === "/") {
              // Reloading `/` starts a new draft and keeps its project.
              e.preventDefault();
              void router.invalidate();
            }
          }}
          className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-sm motion-colors hover:bg-sidebar-accent"
        >
          <Pencil className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{t("sidebar.nav.newChat")}</span>
          <Shortcut keys={["Ctrl", "Shift", "O"]} />
          <LinkPendingIndicator to="/" />
        </Link>
        <button
          type="button"
          onClick={() => {
            closeMobile();
            openPalette();
          }}
          className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-sm motion-colors hover:bg-sidebar-accent"
        >
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-left">{t("sidebar.nav.searchChats")}</span>
          <Shortcut keys={["Ctrl", "K"]} />
        </button>
        <Link
          to="/library"
          onClick={closeMobile}
          aria-current={pathname === "/library" ? "page" : undefined}
          className={cn(
            "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm motion-colors hover:bg-sidebar-accent",
            pathname === "/library" && "bg-sidebar-accent",
          )}
        >
          <Library className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{t("sidebar.nav.library")}</span>
          <LinkPendingIndicator to="/library" />
        </Link>
        {scheduledTasksSupported && (
          <Link
            to="/scheduled"
            onClick={closeMobile}
            aria-current={pathname === "/scheduled" ? "page" : undefined}
            className={cn(
              "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm motion-colors hover:bg-sidebar-accent",
              pathname === "/scheduled" && "bg-sidebar-accent",
            )}
          >
            <CalendarClock className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t("scheduled.page.title")}</span>
            {unreadChats.size > 0 && (
              <span
                role="img"
                aria-label={t("sidebar.nav.newResults", { count: unreadChats.size })}
                className="size-1.5 rounded-full bg-green-600 dark:bg-green-500"
              />
            )}
            <LinkPendingIndicator to="/scheduled" />
          </Link>
        )}
        <Link
          to="/activity"
          onClick={closeMobile}
          className={cn(
            "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm motion-colors hover:bg-sidebar-accent",
            pathname.startsWith("/activity") && "bg-sidebar-accent",
          )}
        >
          <Activity className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{t("sidebar.nav.activity")}</span>
          <LinkPendingIndicator to="/activity" />
        </Link>
      </nav>

      {chats.some((chat) => chat.pinned) && (
        <section aria-label={t("sidebar.sections.pinnedChatsLabel")}>
          <SectionLabel>{t("sidebar.sections.pinned")}</SectionLabel>
          <ul className="flex flex-col gap-0.5">
            {chats.filter((chat) => chat.pinned).map((chat) => (
              <SidebarItem
                key={chat.id}
                chat={chat}
                projects={projectOptions}
                currentProjectId={chat.projectId}
                generating={activeChats.has(chat.id)}
                unread={unreadChats.has(chat.id)}
                pinningSupported={pinningSupported}
              />
            ))}
          </ul>
        </section>
      )}

      <SectionLabel>{t("sidebar.sections.projects")}</SectionLabel>
      <SidebarProjects
        projects={projectsWithChats}
        activeChatIds={activeChats}
        unreadChatIds={unreadChats}
        pinningSupported={pinningSupported}
      />
      <button
        type="button"
        onClick={() => setCreatingProject(true)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground motion-colors hover:bg-sidebar-accent hover:text-foreground"
      >
        <FolderPlus className="size-4 shrink-0" />
        <span>{t("sidebar.sections.newProject")}</span>
      </button>


      <SidebarChatList
        chats={unprojected}
        emptyMessage={
          chats.length > 0
            ? t("sidebar.sections.noRecentChats")
            : t("sidebar.sections.noChatsYet")
        }
        projects={projectOptions}
        activeChatIds={activeChats}
        unreadChatIds={unreadChats}
        pinningSupported={pinningSupported}
      />
    </>
  );

  return (
    <>
      <div data-titlebar data-titlebar-inset className="flex h-14 shrink-0 items-start justify-between px-3 pt-1.5">
        {!desktopBridge()?.localMode && (
          // eslint-disable-next-line i18next/no-literal-string -- product name
          <img src="/faki-logo.png" alt="FA KI" className="size-12 shrink-0 rounded-lg" />
        )}
        <button
          type="button"
          onClick={closeSidebar}
          aria-label={t("sidebar.toggle.collapse")}
          className="ml-auto rounded-md p-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground max-md:p-2.5"
        >
          <PanelLeft className="size-4" />
        </button>
      </div>

      {isAdmin ? (
        <AdminSidebarBody chat={chatSidebar} />
      ) : (
        <div className="flex-1 overflow-y-auto px-2 pb-2">{chatSidebar}</div>
      )}

      <CreateProjectDialog
        open={creatingProject}
        onClose={() => setCreatingProject(false)}
      />
    </>
  );
}

/** Admins switch between chats, the video studio, and the agent team. */
function AdminSidebarBody({ chat }: { chat: React.ReactNode }) {
  const mode = useSidebarMode();
  return (
    <>
      <SidebarModeToggle mode={mode} />
      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {mode === "agents" ? <TeamChatList /> : mode === "videos" ? <VideoSidebarList /> : chat}
      </div>
    </>
  );
}

function SectionLabel({
  children,
  badge,
  action,
}: {
  children: React.ReactNode;
  badge?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="mt-4 mb-1 flex min-h-6 items-center gap-2 px-2">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {children}
        </span>
        {badge}
      </div>
      {action}
    </div>
  );
}

/**
 * A key hint shown while its row is hovered. It takes no room until then, so
 * a label longer than the English one keeps the row's full width.
 */
function Shortcut({ keys }: { keys: string[] }) {
  return (
    <span className="hidden shrink-0 items-center gap-0.5 text-[10px] text-muted-foreground group-hover:flex">
      {keys.map((k) => (
        <kbd
          key={k}
          className="rounded border border-sidebar-border bg-sidebar-accent/50 px-1 py-px font-sans leading-none"
        >
          {k}
        </kbd>
      ))}
    </span>
  );
}
