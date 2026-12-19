"use client";

import { useQuery } from "@tanstack/react-query";
import { apiUrl } from "@/lib/api-url";

/** FA KI Agent: remaining OpenRouter credit and today's spend. */
export function useOpenRouterCredits() {
  return useQuery({
    queryKey: ["feri", "openrouter", "credits"],
    queryFn: async () => {
      const r = await fetch(apiUrl("/api/feri/openrouter/credits"));
      return (r.ok ? await r.json() : { hasKey: false }) as { hasKey: boolean; remaining?: number | null; today?: number | null };
    },
    staleTime: 60_000,
    retry: false,
  });
}

export const usd = (n: number) =>
  `${n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
