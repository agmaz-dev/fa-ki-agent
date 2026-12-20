"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Laptop, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { localAi } from "@/lib/feri/client";
import { GREEN, GREY, StatusPill } from "./parts";
import { SectionTitle } from "./LocalModelsPanel";

export interface FoundAgent {
  id: "cc" | "cx" | "ag" | "he" | "oc";
  name: string;
  path: string | null;
  version: string | null;
  canSetUp?: boolean;
  models?: { id: string; name: string; efforts: string[] }[];
}

const agentInstallUrls: Record<FoundAgent["id"], string> = {
  cc: "https://code.claude.com/docs/en/setup",
  cx: "https://developers.openai.com/codex/cli/",
  ag: "https://antigravity.google/docs/getting-started/?tab=cli",
  he: "https://hermesagent.com/docs/getting-started/installation",
  oc: "https://opencode.ai/download",
};

export function useFoundAgents() {
  return useQuery({
    queryKey: ["feri", "agents"],
    queryFn: () => localAi<{ agents: FoundAgent[] }>("agents").then((r) => r.agents),
    retry: false,
    staleTime: 300_000,
    refetchInterval: (query) => query.state.data?.some((agent) => !agent.path) ? 10_000 : false,
  });
}

export function GeminiMark({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path fill="#4285f4" d="M12 2 3 21h4.2L12 10.6 16.8 21H21z" />
      <path fill="#34a853" d="M9.3 16.4h5.4l1.5 3.2H7.8z" />
    </svg>
  );
}

export function AgentLogo({ id, className = "size-5" }: { id: FoundAgent["id"]; className?: string }) {
  if (id === "ag") return <GeminiMark className={className} />;
  const src = { cc: "/agent-providers/claude-code.png", cx: "/agent-providers/codex.png", he: "/agent-providers/hermes.png", oc: "/agent-providers/opencode.svg" }[id];
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={`${className} rounded-sm object-contain`} />;
}

function Row({ icon, title, description, children }: { icon: React.ReactNode; title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-3">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium leading-5">{title}</div>
        <p className="mt-0.5 truncate text-xs leading-5 text-muted-foreground" title={description}>
          {description}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/** FA KI Agent: this Mac and the coding agents found on it, bundled ones included. */
export function AgentsOverview({ onPair }: { onPair: () => void }) {
  const { t } = useTranslation();
  const agents = useFoundAgents();

  const note = (a: FoundAgent) => {
    const v = a.version ? `v${a.version}` : "";
    if (!a.path) return a.id === "oc" ? t("feri.agents.openSource") : "";
    if (a.id === "cc" && a.path.includes("Application Support/Claude")) return `${v} · ${t("feri.agents.bundledClaude")}`;
    if (a.id === "cx" && a.path.includes("ChatGPT.app")) return `${v} · ${t("feri.agents.bundledCodex")}`;
    if (a.id === "ag") return `agy ${v} · ${t("feri.agents.agyNote")}`;
    return `${v} · ${a.path.replace(/^\/Users\/[^/]+/, "~")}`;
  };

  const check = async () => {
    try {
      const fresh = await localAi<{ agents: FoundAgent[] }>("agents?fresh=1");
      void agents.refetch();
      const lines = fresh.agents.filter((a) => a.path).map((a) => `${a.name} ${a.version ?? ""}`.trim());
      toast.success(lines.join(" · "));
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    }
  };

  return (
    <div className="space-y-8">
      <section className="@container space-y-3">
        <SectionTitle title={t("feri.agents.hostsTitle")} description={t("feri.agents.hostsDescription")} />
        <div className="divide-y divide-border/70 border-y">
          <Row icon={<Laptop className="size-4" />} title={t("feri.agents.thisMac")} description={t("feri.agents.thisMacDescription")}>
            <StatusPill label={t("feri.common.ready")} color={GREEN} />
          </Row>
          <Row icon={<Link2 className="size-4" />} title={t("feri.agents.otherMachine")} description={t("feri.agents.otherMachineDescription")}>
            <Button variant="outline" size="sm" className="w-[132px]" onClick={onPair}>
              {t("feri.agents.pair")}
            </Button>
          </Row>
        </div>
      </section>
      <section className="@container space-y-3">
        <SectionTitle title={t("feri.agents.listTitle")} description={t("feri.agents.listDescription")} />
        <div className="divide-y divide-border/70 border-y">
          {(agents.data ?? []).map((a) => (
            <Row key={a.id} icon={<AgentLogo id={a.id} />} title={a.name} description={note(a)}>
              {a.path ? (
                <>
                  <StatusPill label={t("feri.common.ready")} color={GREEN} />
                  <Button variant="outline" size="sm" className="w-24" onClick={() => void check()}>
                    {t("feri.agents.check")}
                  </Button>
                </>
              ) : (
                <>
                  <StatusPill label={t("feri.common.notInstalled")} color={GREY} />
                  <Button variant="outline" size="sm" className="w-24" onClick={() => window.open(agentInstallUrls[a.id], "_blank", "noopener")}>
                    {t("feri.agents.install")}
                  </Button>
                </>
              )}
            </Row>
          ))}
          {agents.isError && <p className="py-4 text-sm text-muted-foreground">{t("feri.common.serviceOffline")}</p>}
        </div>
      </section>
    </div>
  );
}
