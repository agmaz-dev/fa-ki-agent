"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { apiUrl } from "@/lib/api-url";
import { mcpServersQuery } from "@/lib/queries/mcpServers";
import { GREEN, StatusPill } from "./parts";

type Status = Record<string, { connected: boolean; waiting?: boolean }>;

export function GitHubLogo({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56v-1.97c-3.2.7-3.87-1.54-3.87-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.18-3.1-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.23 2.75.11 3.04.74.81 1.18 1.84 1.18 3.1 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

function CloudflareLogo() {
  return (
    <svg viewBox="0 0 64 30" style={{ width: 22, height: 12 }} aria-hidden>
      <path fill="#f38020" d="M43.7 28.6l.5-1.8c.6-2.1.4-4-.6-5.4-.9-1.3-2.5-2-4.4-2.1l-23.2-.3c-.4 0-.5-.6 0-.9l23.4-.3c2.8-.1 5.8-2.4 6.8-5.1l1.3-3.5C46 4 40.4-.6 33.7-.6c-6.2 0-11.4 4-13.3 9.5-1.2-.9-2.8-1.4-4.5-1.3-3 .3-5.3 2.7-5.6 5.6-.1.8 0 1.5.2 2.2C5.6 15.6 1.6 19.7 1.6 24.7c0 .5 0 .9.1 1.4 0 .2.2.4.4.4h41c.2 0 .5-.2.6-.4z" />
      <path fill="#faae40" d="M51 13.2h-.6l-.9 3.3c-.6 2.1-.4 4 .6 5.4.9 1.3 2.5 2 4.4 2.1l4.9.3c.5 0 .5.8 0 .9l-5.1.3c-2.8.1-5.8 2.4-6.8 5.1l-.4 1c-.1.2.1.4.3.4h17.5c.2 0 .4-.1.4-.3.3-1.1.5-2.3.5-3.5 0-6.9-5.6-12.5-12.5-12.5" />
    </svg>
  );
}

function TelegramLogo() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#229ed9" />
      <path fill="#fff" d="M5.4 11.8l11.6-4.5c.54-.2 1.01.13.83.95l-1.97 9.3c-.15.66-.54.82-1.09.51l-3-2.21-1.45 1.4c-.16.16-.3.3-.6.3l.21-3.05 5.56-5.02c.24-.21-.05-.33-.38-.12l-6.87 4.33-2.96-.92c-.64-.2-.66-.64.13-.96z" />
    </svg>
  );
}

function HuggingFaceLogo() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
      <circle cx="12" cy="12" r="11" fill="#ffd21e" />
      <circle cx="8.3" cy="10" r="1.4" fill="#3a3b45" />
      <circle cx="15.7" cy="10" r="1.4" fill="#3a3b45" />
      <path d="M7.5 14c1 2.2 2.6 3.2 4.5 3.2s3.5-1 4.5-3.2" fill="#3a3b45" />
    </svg>
  );
}

const ITEMS = [
  { id: "github", name: "GitHub", logo: <GitHubLogo />, placeholder: "github_pat_…" },
  { id: "cloudflare", name: "Cloudflare", logo: <CloudflareLogo />, placeholder: "" },
  { id: "telegram", name: "Telegram", logo: <TelegramLogo />, placeholder: "" },
  { id: "huggingface", name: "Hugging Face", logo: <HuggingFaceLogo />, placeholder: "hf_…" },
] as const;

/** FA KI Agent: GitHub, Cloudflare, Telegram and Hugging Face, built like the Google card. */
export function FeriConnectors() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const status = useQuery({
    queryKey: ["feri", "connectors"],
    queryFn: async () => {
      const r = await fetch(apiUrl("/api/feri/connectors"));
      return (r.ok ? await r.json() : {}) as Status;
    },
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);

  const call = async (method: "POST" | "DELETE", body: object) => {
    setBusy(true);
    try {
      const r = await fetch(apiUrl("/api/feri/connectors"), {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? String(r.status));
      client.setQueryData(["feri", "connectors"], await r.json());
      void client.invalidateQueries({ queryKey: mcpServersQuery.queryKey });
      setEditing(null);
      setToken("");
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const describe = (id: (typeof ITEMS)[number]["id"]): string => {
    const s = status.data?.[id];
    if (id === "telegram" && s?.waiting) return t("feri.tools.telegramWaiting");
    return s?.connected ? t(`feri.tools.${id}Ok`) : t(`feri.tools.${id}`);
  };

  const placeholder = (id: string, fallback: string) =>
    id === "cloudflare" ? t("feri.tools.cloudflarePlaceholder") : id === "telegram" ? t("feri.tools.telegramPlaceholder") : fallback;

  return (
    <>
      {ITEMS.map((item) => {
        const connected = !!status.data?.[item.id]?.connected;
        const open = editing === item.id;
        return (
          <div key={item.id} className="py-4">
            <div className="grid gap-3 @xl:grid-cols-[minmax(0,1fr)_auto] @xl:items-center">
              <div className="flex min-w-0 items-start gap-3">
                <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background">{item.logo}</div>
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    {item.name}
                    {connected && <StatusPill label={t("feri.tools.connectedOk").replace(".", "")} color={GREEN} />}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{describe(item.id)}</p>
                  {open && (
                    <div className="mt-3 max-w-md space-y-2">
                      {item.id === "telegram" && <p className="text-xs leading-5 text-muted-foreground">{t("feri.tools.telegramSteps")}</p>}
                      <Input
                        autoFocus
                        type="password"
                        autoComplete="off"
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && token && void call("POST", { id: item.id, token })}
                        placeholder={placeholder(item.id, item.placeholder)}
                        className="font-mono"
                      />
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {connected && !open && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    disabled={busy}
                    onClick={() => void call("DELETE", { id: item.id })}
                  >
                    {t("feri.common.disconnect")}
                  </Button>
                )}
                {open ? (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => { setEditing(null); setToken(""); }}>
                      {t("feri.common.cancel")}
                    </Button>
                    <Button size="sm" disabled={!token || busy} onClick={() => void call("POST", { id: item.id, token })}>
                      {t("feri.common.save")}
                    </Button>
                  </>
                ) : (
                  !connected && (
                    <Button size="sm" onClick={() => { setEditing(item.id); setToken(""); }}>
                      {t("feri.common.connect")}
                    </Button>
                  )
                )}
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}
