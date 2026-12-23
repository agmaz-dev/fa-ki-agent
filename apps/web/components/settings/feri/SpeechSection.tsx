"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { SettingsRow, SettingsSection } from "@/components/settings/SettingsRows";
import { apiUrl } from "@/lib/api-url";
import { LIVE_VOICE_STORAGE_KEY } from "@/lib/feri/preferences";
import { useLocalStorage } from "@/lib/useLocalStorage";
import { GREEN, GREY, StatusPill } from "./parts";

/** FA KI Agent: speech on the Mac – Qwen3-TTS (Sohee oder eigene Stimme), Parakeet and live voice. */
export function SpeechSection({ ttsReady, sttReady }: { ttsReady: boolean; sttReady: boolean }) {
  const { t } = useTranslation();
  const [live, setLive] = useLocalStorage<boolean>(LIVE_VOICE_STORAGE_KEY, true);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [voices, setVoices] = useState<{ id: string; label: string }[]>([]);
  const [voice, setVoice] = useState("sohee");
  const playback = useRef<{ abort: AbortController; release?: () => void } | null>(null);

  useEffect(() => () => {
    playback.current?.abort.abort();
    playback.current?.release?.();
    playback.current = null;
  }, []);

  useEffect(() => {
    if (!ttsReady) return;
    let cancelled = false;
    void fetch(apiUrl("/api/feri/voices"))
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { voice?: string; voices?: { id: string; label: string }[] } | null) => {
        if (cancelled || !j) return;
        setVoices(j.voices ?? []);
        if (j.voice) setVoice(j.voice);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ttsReady]);

  const chooseVoice = async (next: string) => {
    const previous = voice;
    setVoice(next);
    try {
      const r = await fetch(apiUrl("/api/feri/voices"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice: next }),
      });
      if (!r.ok) throw new Error(String(r.status));
    } catch (error) {
      setVoice(previous);
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    }
  };

  const listen = async () => {
    if (playback.current) return;
    const sample: { abort: AbortController; release?: () => void } = { abort: new AbortController() };
    playback.current = sample;
    setPlaying(true);
    function finish(error?: unknown) {
      if (playback.current !== sample) return;
      playback.current = null;
      sample.release?.();
      setPlaying(false);
      if (error) toast.error(t("feri.common.error", { message: error instanceof Error ? error.message : String(error) }));
    }
    try {
      const r = await fetch(apiUrl("/api/tts"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: t("feri.speech.sample") }),
        signal: sample.abort.signal,
      });
      if (!r.ok) throw new Error(String(r.status));
      const blob = await r.blob();
      if (sample.abort.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const audio = new Audio();
      sample.release = () => {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.removeAttribute("src");
        URL.revokeObjectURL(url);
      };
      audio.onended = () => finish();
      audio.onerror = () => finish(t("feri.speech.playbackError"));
      audio.src = url;
      await audio.play();
    } catch (error) {
      finish(error);
    }
  };

  const test = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        const type = recorder.mimeType || "audio/webm";
        const fd = new FormData();
        fd.append("file", new Blob(chunks, { type }), `test.${type.includes("mp4") ? "m4a" : "webm"}`);
        try {
          const r = await fetch(apiUrl("/api/transcribe"), { method: "POST", body: fd });
          if (!r.ok) throw new Error(String(r.status));
          const j = (await r.json()) as { text?: string };
          toast.success(t("feri.speech.heard", { text: j.text?.trim() || "…" }));
        } catch (error) {
          toast.error(t("feri.common.error", { message: (error as Error).message }));
        }
      };
      setRecording(true);
      recorder.start();
      setTimeout(() => recorder.state === "recording" && recorder.stop(), 4000);
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    }
  };

  const pill = (ready: boolean) => (
    <StatusPill label={ready ? t("feri.common.ready") : t("feri.speech.unavailable")} color={ready ? GREEN : GREY} />
  );

  return (
    <SettingsSection title={t("feri.speech.title")} description={t("feri.speech.sectionDescription")}>
      <SettingsRow title={t("feri.speech.tts")} description={t("feri.speech.ttsDescription")} controlAlign="end">
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" disabled={!ttsReady || playing} onClick={() => void listen()}>
            {t("feri.speech.listen")}
          </Button>
          {pill(ttsReady)}
        </div>
      </SettingsRow>
      {voices.length > 1 && (
        <SettingsRow title={t("feri.speech.voice")} description={t("feri.speech.voiceDescription")} controlAlign="end">
          <div className="inline-flex rounded-md border p-0.5" role="radiogroup" aria-label={t("feri.speech.voice")}>
            {voices.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="radio"
                aria-checked={voice === entry.id}
                disabled={playing}
                onClick={() => voice !== entry.id && void chooseVoice(entry.id)}
                className={`rounded px-3 py-1 text-xs transition-colors ${
                  voice === entry.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </SettingsRow>
      )}
      <SettingsRow title={t("feri.speech.stt")} description={recording ? t("feri.speech.testing") : t("feri.speech.sttDescription")} controlAlign="end">
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" disabled={!sttReady || recording} onClick={() => void test()}>
            {t("feri.speech.test")}
          </Button>
          {pill(sttReady)}
        </div>
      </SettingsRow>
      <SettingsRow title={t("feri.speech.live")} description={t("feri.speech.liveDescription")} layout="toggle">
        <div className="flex items-center justify-end gap-2">
          <span className="text-xs text-muted-foreground">{live ? t("feri.common.on") : t("feri.common.off")}</span>
          <Switch checked={live} disabled={!ttsReady || !sttReady} onCheckedChange={setLive} aria-label={t("feri.speech.live")} />
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
