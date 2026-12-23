"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Power } from "lucide-react";
import { apiUrl } from "@/lib/api-url";
import { toast } from "@/components/ui/toast";

type LocalMemoryState =
  | { active: false }
  | { active: true; percent: number; usedGb: number; totalGb: number };

const SEGMENTS = 10;
const POLL_MS = 3000;

export function LocalMemoryMeter({ isAdmin }: { isAdmin: boolean }) {
  const [state, setState] = useState<LocalMemoryState | null>(null);
  const [unloading, setUnloading] = useState(false);

  const fetchMemory = useCallback(async () => {
    try {
      const response = await fetch(apiUrl("/api/feri/local-memory"), {
        cache: "no-store",
        signal: AbortSignal.timeout(2500),
      });
      if (response.ok) {
        const data = (await response.json()) as LocalMemoryState;
        setState(data);
      }
    } catch {
      setState({ active: false });
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      if (cancelled) return;
      if (!document.hidden) {
        await fetchMemory();
      }
      if (!cancelled) {
        timer = setTimeout(() => void poll(), POLL_MS);
      }
    };

    const onVisibilityChange = () => {
      if (!document.hidden && !cancelled) {
        if (timer) clearTimeout(timer);
        void poll();
      }
    };

    void poll();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isAdmin, fetchMemory]);

  const handleUnload = async () => {
    if (unloading) return;
    setUnloading(true);
    try {
      const res = await fetch(apiUrl("/api/feri/local-ai/models/unload-others"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keep: null }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error();
      const { deferred } = await res.json() as { deferred?: boolean };
      await fetchMemory();
      toast.success(deferred ? "Modell wird nach laufenden Antworten entladen." : "Lokales Modell entladen.");
    } catch {
      toast.error("Modell konnte nicht entladen werden.");
    } finally {
      setUnloading(false);
    }
  };

  if (!isAdmin || !state?.active) return null;

  const litCount = Math.round((state.percent / 100) * SEGMENTS);
  const fillClass =
    state.percent >= 85
      ? "bg-red-500"
      : state.percent >= 70
        ? "bg-amber-500"
        : "bg-emerald-500";

  return (
    <div
      className="border-t border-sidebar-border px-3 py-2 space-y-1.5"
      title={`${state.usedGb} / ${state.totalGb} GB`}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">RAM</span>
        <div className="flex items-center gap-2">
          <span className="font-mono tabular-nums font-semibold text-sidebar-foreground">
            {state.percent} %
          </span>
          <button
            type="button"
            onClick={() => void handleUnload()}
            disabled={unloading}
            title="Lokales Modell sofort aus dem RAM entladen"
            className="inline-flex items-center gap-1 rounded-md border border-sidebar-border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground disabled:opacity-50"
          >
            {unloading ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Power className="size-3" />
            )}
            <span>Entladen</span>
          </button>
        </div>
      </div>
      <div className="grid grid-cols-10 gap-1" aria-hidden="true">
        {Array.from({ length: SEGMENTS }, (_, index) => (
          <div
            key={index}
            className={`h-1.5 rounded-sm transition-colors duration-200 ${
              index < litCount ? fillClass : "bg-sidebar-border"
            }`}
          />
        ))}
      </div>
    </div>
  );
}
