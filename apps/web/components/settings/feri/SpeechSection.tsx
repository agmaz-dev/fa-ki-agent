"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { VoiceCapability } from "@overtchat/shared";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { SettingsRow, SettingsSection } from "@/components/settings/SettingsRows";
import { apiUrl } from "@/lib/api-url";
import { LIVE_VOICE_STORAGE_KEY } from "@/lib/feri/preferences";
import { useLocalStorage } from "@/lib/useLocalStorage";
import { GREEN, GREY, StatusPill } from "./parts";

/** FA KI Agent: speech on the Mac – Qwen3-TTS (Sohee), Parakeet and live voice. */
export function SpeechSection({ ttsReady, sttReady, voice }: { ttsReady: boolean; sttReady: boolean; voice?: VoiceCapability }) {
  const { t } = useTranslation();
  const [live, setLive] = useLocalStorage<boolean>(LIVE_VOICE_STORAGE_KEY, true);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);

  const listen = async () => {
    setPlaying(true);
    try {
      const r = await fetch(apiUrl("/api/tts"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: t("feri.speech.sample") }),
      });
      if (!r.ok) throw new Error(String(r.status));
      const audio = new Audio(URL.createObjectURL(await r.blob()));
      audio.onended = () => setPlaying(false);
      await audio.play();
    } catch (error) {
      setPlaying(false);
      toast.error(t("feri.common.error", { message: (error as Error).message }));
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
          <Switch checked={live} disabled={voice ? !voice.available : false} onCheckedChange={setLive} aria-label={t("feri.speech.live")} />
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
