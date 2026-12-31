import {
  createRoute,
  lazyRouteComponent,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ChartColumn } from "lucide-react";
import { TeamView } from "@/components/feri/TeamView";
import { VideoStudioView } from "@/components/feri/VideoStudioView";
import { SidebarToggle } from "@/components/SidebarToggle";
import { ActivityPending, AppPending } from "@/spa/pending";
import { withPages } from "@/spa/lazy";
import { appRoute } from "@/spa/routes/root";

// Each page's code downloads when it is first opened.
const ActivityProfile = lazyRouteComponent(
  () => import("@/components/activity/ActivityProfile"),
  "ActivityProfile",
);
const LibraryBrowser = lazyRouteComponent(
  () => import("@/components/library/LibraryBrowser"),
  "LibraryBrowser",
);
const ScheduledTasksPage = lazyRouteComponent(
  () => import("@/components/scheduled/ScheduledTasksPage"),
  "ScheduledTasksPage",
);
/** The local LTX-2.5 / Phosphene video studio (FA KI Agent). */
export const videosHomeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/videos",
  beforeLoad: ({ context }) => {
    if (!context.isAdmin) throw redirect({ to: "/" });
  },
  component: function VideosHomePage() {
    const { t } = useTranslation();
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <header data-titlebar className="flex h-12 shrink-0 items-center gap-2 px-3">
          <SidebarToggle />
          <span className="text-sm font-medium">{t("app.pages.videos.title")}</span>
        </header>
        <VideoStudioView />
      </div>
    );
  },
});

/** The agent team (FA KI Agent). */
export const agentsHomeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/agents",
  beforeLoad: ({ context }) => {
    if (!context.isAdmin) throw redirect({ to: "/" });
  },
  component: function AgentsHomePage() {
    const { t } = useTranslation();
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <header data-titlebar className="flex h-12 shrink-0 items-center gap-2 px-3">
          <SidebarToggle />
          <span className="text-sm font-medium">{t("app.pages.agents.title")}</span>
        </header>
        <TeamView />
      </div>
    );
  },
});

export const libraryRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/library",
  pendingComponent: AppPending,
  component: withPages(
    function LibraryPage() {
      const { t } = useTranslation();
      return (
        <div className="flex min-h-0 flex-1 flex-col">
          <header data-titlebar className="flex h-12 shrink-0 items-center gap-2 px-3">
            <SidebarToggle />
            <span className="text-sm font-medium">{t("app.pages.library.title")}</span>
          </header>
          <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col">
            <div className="px-4 pb-4 pt-6 sm:px-6">
              <h1 className="text-2xl font-semibold tracking-tight">{t("app.pages.library.title")}</h1>
              <p className="mt-2 text-sm text-muted-foreground">{t("app.pages.library.description")}</p>
            </div>
            <LibraryBrowser />
          </div>
        </div>
      );
    },
    LibraryBrowser,
  ),
});

export const scheduledRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/scheduled",
  pendingComponent: AppPending,
  component: withPages(
    function ScheduledPage() {
      const { t } = useTranslation();
      return (
        <div className="flex min-h-0 flex-1 flex-col">
          <header data-titlebar className="flex h-12 shrink-0 items-center gap-2 px-3">
            <SidebarToggle />
            <span className="text-sm font-medium">{t("scheduled.page.title")}</span>
          </header>
          <ScheduledTasksPage />
        </div>
      );
    },
    ScheduledTasksPage,
  ),
});

export const activityRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/activity",
  component: function ActivityLayout() {
    const { t } = useTranslation();
    return (
      <div className="flex h-full flex-col overflow-hidden">
        <header data-titlebar className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
          <SidebarToggle />
          <ChartColumn className="size-4 text-muted-foreground" />
          <span className="text-sm font-semibold">{t("app.pages.activity.title")}</span>
        </header>
        <div className="flex-1 overflow-y-auto">
          <Outlet />
        </div>
      </div>
    );
  },
});

export const activityIndexRoute = createRoute({
  getParentRoute: () => activityRoute,
  path: "/",
  pendingComponent: ActivityPending,
  // FA KI Agent: the usage page replaces the leaderboard.
  component: lazyRouteComponent(
    () => import("@/components/feri/UsagePage"),
    "UsagePage",
  ),
});

export const activityProfileRoute = createRoute({
  getParentRoute: () => activityRoute,
  path: "$userId",
  pendingComponent: ActivityPending,
  component: withPages(
    function ActivityProfilePage() {
      const { userId } = activityProfileRoute.useParams();
      return <ActivityProfile userId={userId} />;
    },
    ActivityProfile,
  ),
});
