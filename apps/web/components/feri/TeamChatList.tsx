"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "@/components/ui/toast";
import { useSidebar } from "@/components/sidebar-context";
import { post, useTeamChats } from "@/lib/feri/client";
import { useLocalStorage } from "@/lib/useLocalStorage";
import { cn } from "@/lib/utils";

/** OvertChat Feri: earlier team chats in the sidebar, each one deletable. */
export function TeamChatList() {
  const { t } = useTranslation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { closeMobile } = useSidebar();
  const chats = useTeamChats();
  const [chatId, setChatId] = useLocalStorage<string>("feri.teamChatId", "");

  if (!chats.data?.chats.length) return null;

  const open = (id: string) => {
    setChatId(id);
    closeMobile();
    void router.navigate({ to: "/agents" });
  };

  const remove = async (id: string, title: string) => {
    if (!window.confirm(t("feri.agents.deleteChatConfirm", { title }))) return;
    try {
      await post("team/delete", { id });
      if (chatId === id) setChatId("");
      await queryClient.invalidateQueries({ queryKey: ["feri", "team-chats"] });
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <div className="mb-2">
      <div className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">{t("feri.agents.earlierChats")}</div>
      {chats.data.chats.map((c) => (
        <div key={c.id} className={cn("group flex items-center rounded-md hover:bg-accent", chatId === c.id && "bg-accent")}>
          <button type="button" onClick={() => open(c.id)} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-sm">
            {c.title || c.id}
          </button>
          <button
            type="button"
            disabled={c.running}
            onClick={() => void remove(c.id, c.title || c.id)}
            aria-label={t("feri.agents.deleteChat")}
            title={t("feri.agents.deleteChat")}
            className="mr-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-60 hover:text-destructive hover:opacity-100 disabled:opacity-20"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
