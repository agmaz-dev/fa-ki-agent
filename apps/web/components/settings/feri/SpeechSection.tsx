"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Mic, Plus, Square, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { SettingsRow, SettingsSection } from "@/components/settings/SettingsRows";
import { apiUrl } from "@/lib/api-url";
import { LIVE_VOICE_STORAGE_KEY } from "@/lib/feri/preferences";
import { useLocalStorage } from "@/lib/useLocalStorage";
import { cn } from "@/lib/utils";
import { GREEN, GREY, StatusPill } from "./parts";

type StagedVoice = { blob: Blob; filename: string; label: string; previewUrl: string };

/** FA KI Agent: speech on the Mac – Qwen3-TTS (Sohee oder eigene Stimmen), Parakeet and live voice. */
export function SpeechSection({ ttsReady, sttReady }: { ttsReady: boolean; sttReady: boolean }) {
  const { t } = useTranslation();
  const [live, setLive] = useLocalStorage<boolean>(LIVE_VOICE_STORAGE_KEY, true);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [voices, setVoices] = useState<{ id: string; label: string }[]>([]);
  const [customIds, setCustomIds] = useState<string[]>([]);
  const [voice, setVoice] = useState("sohee");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Custom voice creator state (record via microphone or drag-and-drop audio file).
  const [addingVoice, setAddingVoice] = useState(false);
  const [voiceName, setVoiceName] = useState("");
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [staged, setStaged] = useState<StagedVoice | null>(null);
  const [savingVoice, setSavingVoice] = useState(false);

  const playback = useRef<{ abort: AbortController; release?: () => void } | null>(null);
  const voiceRecorderRef = useRef<{ recorder: MediaRecorder; stream: MediaStream; timer: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    playback.current?.abort.abort();
    playback.current?.release?.();
    playback.current = null;
    if (voiceRecorderRef.current) {
      window.clearInterval(voiceRecorderRef.current.timer);
      if (voiceRecorderRef.current.recorder.state === "recording") {
        voiceRecorderRef.current.recorder.stop();
      }
      voiceRecorderRef.current.stream.getTracks().forEach((track) => track.stop());
      voiceRecorderRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    if (staged?.previewUrl) URL.revokeObjectURL(staged.previewUrl);
  }, [staged]);

  useEffect(() => {
    if (!ttsReady) return;
    let cancelled = false;
    void fetch(apiUrl("/api/feri/voices"))
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { voice?: string; voices?: { id: string; label: string }[]; custom?: string[] } | null) => {
        if (cancelled || !j) return;
        setVoices(j.voices ?? []);
        setCustomIds(j.custom ?? []);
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

  const deleteCustomVoice = async (id: string) => {
    setDeletingId(id);
    try {
      const r = await fetch(apiUrl("/api/feri/voices"), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const j = (await r.json().catch(() => ({}))) as {
        error?: string;
        voice?: string;
        voices?: { id: string; label: string }[];
        custom?: string[];
      };
      if (!r.ok) throw new Error(j.error || String(r.status));
      if (j.voices) setVoices(j.voices);
      if (j.custom) setCustomIds(j.custom);
      if (j.voice) setVoice(j.voice);
      toast.success(t("feri.speech.voiceDeleted"));
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    } finally {
      setDeletingId(null);
    }
  };

  const stageAudioBlob = (blob: Blob, filename: string, displayLabel: string) => {
    setStaged((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return { blob, filename, label: displayLabel, previewUrl: URL.createObjectURL(blob) };
    });
    if (!voiceName.trim()) {
      const stem = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
      if (stem && stem.toLowerCase() !== "aufnahme") setVoiceName(stem.slice(0, 32));
    }
  };

  const handlePickedFile = (file: File | undefined) => {
    if (!file) return;
    stageAudioBlob(file, file.name || "stimme.wav", file.name || "stimme.wav");
  };

  const stopVoiceRecording = () => {
    const active = voiceRecorderRef.current;
    if (!active) return;
    window.clearInterval(active.timer);
    if (active.recorder.state === "recording") active.recorder.stop();
  };

  const startVoiceRecording = async () => {
    if (voiceRecorderRef.current) {
      stopVoiceRecording();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const startedAt = Date.now();
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (voiceRecorderRef.current) {
          window.clearInterval(voiceRecorderRef.current.timer);
          voiceRecorderRef.current = null;
        }
        setVoiceRecording(false);
        const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        const type = recorder.mimeType || "audio/webm";
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(chunks, { type });
        if (blob.size > 0) {
          stageAudioBlob(blob, `aufnahme.${ext}`, t("feri.speech.voiceRecordedClip", { seconds: elapsed }));
        }
      };
      setVoiceSeconds(0);
      setVoiceRecording(true);
      const timer = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        setVoiceSeconds(secs);
        if (secs >= 20 && recorder.state === "recording") recorder.stop();
      }, 250);
      voiceRecorderRef.current = { recorder, stream, timer };
      recorder.start();
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    }
  };

  const saveCustomVoice = async () => {
    const name = voiceName.trim();
    if (!staged || !name || savingVoice) return;
    setSavingVoice(true);
    try {
      const fd = new FormData();
      fd.append("file", staged.blob, staged.filename);
      fd.append("label", name);
      if (voiceTranscript.trim()) fd.append("text", voiceTranscript.trim());
      const r = await fetch(apiUrl("/api/feri/voices"), { method: "POST", body: fd });
      const j = (await r.json().catch(() => ({}))) as {
        error?: string;
        voice?: string;
        voices?: { id: string; label: string }[];
        custom?: string[];
      };
      if (!r.ok) throw new Error(j.error || String(r.status));
      if (j.voices) setVoices(j.voices);
      if (j.custom) setCustomIds(j.custom);
      if (j.voice) setVoice(j.voice);
      setVoiceName("");
      setVoiceTranscript("");
      setStaged(null);
      setAddingVoice(false);
      toast.success(t("feri.speech.voiceSaved", { name }));
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    } finally {
      setSavingVoice(false);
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
      {ttsReady && (
        <SettingsRow title={t("feri.speech.voice")} description={t("feri.speech.voiceDescription")} controlAlign="end">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {voices.length > 0 && (
              <div className="inline-flex flex-wrap gap-0.5 rounded-md border p-0.5" role="radiogroup" aria-label={t("feri.speech.voice")}>
                {voices.map((entry) => {
                  const isCustom = customIds.includes(entry.id);
                  return (
                    <div key={entry.id} className="inline-flex items-center">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={voice === entry.id}
                        disabled={playing || deletingId === entry.id}
                        onClick={() => voice !== entry.id && void chooseVoice(entry.id)}
                        className={cn(
                          "rounded px-3 py-1 text-xs transition-colors",
                          voice === entry.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {entry.label}
                      </button>
                      {isCustom && (
                        <button
                          type="button"
                          aria-label={t("feri.speech.voiceDeleteAria", { name: entry.label })}
                          disabled={playing || deletingId === entry.id}
                          onClick={() => void deleteCustomVoice(entry.id)}
                          className="ml-0.5 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-destructive"
                        >
                          <X className="size-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAddingVoice((v) => !v)}
            >
              <Plus className="mr-1 size-3.5" />
              {t("feri.speech.addVoice")}
            </Button>
          </div>
        </SettingsRow>
      )}
      {ttsReady && addingVoice && (
        <div className="rounded-xl border bg-muted/20 p-4 text-xs space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-medium text-sm text-foreground">{t("feri.speech.addVoice")}</div>
              <p className="mt-0.5 text-muted-foreground">{t("feri.speech.addVoiceDescription")}</p>
            </div>
            <button
              type="button"
              aria-label={t("feri.common.close")}
              onClick={() => setAddingVoice(false)}
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="space-y-1">
            <label className="block font-medium text-foreground" htmlFor="feri-custom-voice-name">
              {t("feri.speech.voiceName")}
            </label>
            <input
              id="feri-custom-voice-name"
              type="text"
              maxLength={40}
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value)}
              placeholder={t("feri.speech.voiceNamePlaceholder")}
              className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <p className="rounded-md border border-dashed bg-background/70 px-2.5 py-2 text-muted-foreground leading-relaxed">
            {t("feri.speech.voiceSamplePrompt")}
          </p>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="flex flex-col justify-center rounded-lg border bg-background p-3">
              <Button
                type="button"
                size="sm"
                variant={voiceRecording ? "destructive" : "outline"}
                disabled={savingVoice}
                onClick={() => void startVoiceRecording()}
              >
                {voiceRecording ? <Square className="mr-1.5 size-3.5 fill-current" /> : <Mic className="mr-1.5 size-3.5" />}
                {voiceRecording
                  ? t("feri.speech.voiceRecordStop", { seconds: voiceSeconds })
                  : t("feri.speech.voiceRecordStart")}
              </Button>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                handlePickedFile(e.dataTransfer.files?.[0]);
              }}
              className={cn(
                "flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed bg-background p-3 text-center transition-colors",
                dragActive && "border-primary bg-primary/5",
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm,.aac"
                hidden
                onChange={(e) => {
                  handlePickedFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <span className="text-[11px] text-muted-foreground">{t("feri.speech.voiceDropHint")}</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={savingVoice || voiceRecording}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="mr-1 size-3" />
                {t("feri.speech.voiceChooseFile")}
              </Button>
            </div>
          </div>

          {staged && (
            <div className="space-y-2 rounded-lg border bg-background p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-foreground">{staged.label}</span>
                <button
                  type="button"
                  aria-label={t("feri.common.delete")}
                  onClick={() => setStaged(null)}
                  className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <audio controls src={staged.previewUrl} className="h-8 w-full">
                <track kind="captions" />
              </audio>
              <div className="space-y-1">
                <label className="block text-[11px] text-muted-foreground" htmlFor="feri-custom-voice-text">
                  {t("feri.speech.voiceTranscriptLabel")}
                </label>
                <input
                  id="feri-custom-voice-text"
                  type="text"
                  maxLength={1000}
                  value={voiceTranscript}
                  onChange={(e) => setVoiceTranscript(e.target.value)}
                  placeholder={t("feri.speech.voiceTranscriptPlaceholder")}
                  className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-muted-foreground">{t("feri.speech.voicePrivacyNote")}</span>
            <Button
              type="button"
              size="sm"
              disabled={!staged || !voiceName.trim() || savingVoice || voiceRecording}
              onClick={() => void saveCustomVoice()}
            >
              {savingVoice && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              {savingVoice ? t("feri.speech.voiceSaving") : t("feri.speech.voiceSave")}
            </Button>
          </div>
        </div>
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
