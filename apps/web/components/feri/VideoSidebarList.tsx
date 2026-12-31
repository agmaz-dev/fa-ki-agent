"use client";

import { useRouter } from "@tanstack/react-router";
import { Clapperboard, Plus, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "@/components/ui/toast";
import { useSidebar } from "@/components/sidebar-context";
import { post, useVideoState } from "@/lib/feri/client";
import { useLocalStorage } from "@/lib/useLocalStorage";
import { cn } from "@/lib/utils";

/** FA KI Agent: video jobs list in the left sidebar when the middle Videos tab is active. */
export function VideoSidebarList() {
  const { t } = useTranslation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { closeMobile } = useSidebar();
  const state = useVideoState();
  const [selectedJobId, setSelectedJobId] = useLocalStorage<string>("feri.videoJobId", "");

  const jobs = state.data?.jobs ?? [];

  const openJob = (id: string) => {
    setSelectedJobId(id);
    closeMobile();
    void router.navigate({ to: "/videos" });
  };

  const remove = async (id: string) => {
    try {
      await post("video/control", { action: "delete", jobId: id });
      if (selectedJobId === id) setSelectedJobId("");
      await queryClient.invalidateQueries({ queryKey: ["feri", "video-state"] });
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => openJob("")}
        className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm motion-colors hover:bg-sidebar-accent"
      >
        <Plus className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-left">{t("feri.video.newVideo")}</span>
      </button>

      <div className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">
        {t("feri.video.recentVideos")}
      </div>

      {jobs.length === 0 ? (
        <div className="px-2 py-1.5 text-xs text-muted-foreground">
          {t("feri.video.emptySidebar")}
        </div>
      ) : (
        jobs.map((job) => {
          const rendering = job.status === "rendering";
          const queued = job.status === "queued";
          return (
            <div
              key={job.id}
              className={cn(
                "group flex items-center rounded-md hover:bg-accent",
                selectedJobId === job.id && "bg-accent",
              )}
            >
              <button
                type="button"
                onClick={() => openJob(job.id)}
                className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm"
              >
                {rendering || queued ? (
                  <span className="size-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
                ) : (
                  <Clapperboard className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1 truncate">{job.title || job.prompt}</span>
              </button>
              <button
                type="button"
                disabled={rendering}
                onClick={() => void remove(job.id)}
                aria-label={t("feri.video.deleteJob")}
                title={t("feri.video.deleteJob")}
                className="mr-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-60 hover:text-destructive hover:opacity-100 disabled:opacity-20"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          );
        })
      )}
    </div>
  );
}
