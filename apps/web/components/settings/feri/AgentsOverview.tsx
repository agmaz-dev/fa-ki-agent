"use client";

import { useQuery } from "@tanstack/react-query";
import { localAi } from "@/lib/feri/client";

export interface FoundAgent {
  id: "cc" | "cx" | "ag" | "he" | "oc";
  name: string;
  path: string | null;
  version: string | null;
  canSetUp?: boolean;
  models?: { id: string; name: string; efforts: string[] }[];
}

export function useFoundAgents() {
  return useQuery({
    queryKey: ["feri", "agents"],
    queryFn: () => localAi<{ agents: FoundAgent[] }>("agents?fresh=1").then((r) => r.agents),
    retry: false,
    staleTime: 300_000,
    refetchOnWindowFocus: "always",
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
