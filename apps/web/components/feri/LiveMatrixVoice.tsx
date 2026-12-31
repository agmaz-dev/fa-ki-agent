"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AudioLines, Mic, MicOff, Square } from "lucide-react";
import { apiUrl } from "@/lib/api-url";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { MatrixVoiceAvatar, type LiveVoicePhase } from "./MatrixVoiceAvatar";
import {
  expandAbbreviations,
  PCM_RATE,
  pcm16ToFloat,
  stripStreamingCodeBlocks,
  takeCompleteSentences,
  takeFirstClause,
} from "@/lib/feri/speech-text";

export interface LiveMatrixVoiceHandle {
  active: boolean;
  muted: boolean;
  phase: LiveVoicePhase;
  queuedCount: number;
  talkerBusy: boolean;
  workerBusy: boolean;
  audioLevelRef: React.MutableRefObject<number>;
  start: () => Promise<void>;
  stop: () => void;
  toggleMute: () => void;
}

export type LiveTalkerContext = {
  modelConfigId: string;
  activeTask: string;
  completedTools: string[];
  partialReply: string;
  recentChat: Array<{ role: "user" | "assistant"; text: string }>;
  skydiveEnabled: boolean;
};

const PURE_STOP_RE =
  /^((nein|nine|ne)[,:\s]+)?(sofort\s+)?(stopp?|halt|abbrechen|abbruch|brich\s+ab|brech\s+ab|aufhören|aufhoeren|hör(\s+sofort)?\s+auf|hoer(\s+sofort)?\s+auf|warte(\s+mal)?|genug|ruhe|still|lass\s+(das|gut\s+sein))[.!?\s]*$/i;
const INTERRUPT_PREFIX_RE =
  /^(nein|nine|ne|stopp?|halt|sofort\s+abbrechen|abbrechen|hör\s+auf|hoer\s+auf|warte(\s+mal)?|vergiss\s+das)[,:\s]+(.+)$/i;
const STATUS_QUESTION_RE =
  /^(was\s+machst|hörst\s+du|hoerst\s+du|bist\s+du|wie\s+weit|wo\s+bist|warum\s+)/i;
const NOISE_UTTERANCE_RE =
  /^((äh+|eh+|hm+|mhm+|uh+|um+|oh+|ah+|ja+|yeah|yes|ok(ay)?|wow|oh\s+wow|so|nun|also|na)[,!.\s?]*)+$/i;

/** ~320 ms PCM jitter pre-buffer at 24 kHz so MLX/oMLX GPU spikes never cause audio underruns. */
const TTS_PREBUFFER_SAMPLES = Math.round(PCM_RATE * 0.32);

/** Self-contained fallback AudioWorklet source so Electron (`overtchat://app`) never degrades to ScriptProcessorNode. */
const INLINE_VOICE_WORKLET_SOURCE = `
class FeriVoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._bufferSize = 2048;
    this._buffer = new Float32Array(this._bufferSize);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel || channel.length === 0) return true;
    let idx = 0;
    while (idx < channel.length) {
      const space = this._bufferSize - this._offset;
      const take = Math.min(space, channel.length - idx);
      this._buffer.set(channel.subarray(idx, idx + take), this._offset);
      this._offset += take;
      idx += take;
      if (this._offset >= this._bufferSize) {
        let sum = 0;
        for (let i = 0; i < this._bufferSize; i++) {
          const s = this._buffer[i];
          sum += s * s;
        }
        const rms = Math.sqrt(sum / this._bufferSize);
        const out = this._buffer;
        this._buffer = new Float32Array(this._bufferSize);
        this._offset = 0;
        this.port.postMessage({ chunk: out, rms }, [out.buffer]);
      }
    }
    return true;
  }
}
registerProcessor("feri-voice-capture", FeriVoiceCaptureProcessor);
`;

/** Downsamples Float32 PCM to 16 kHz mono 16-bit WAV so Parakeet decodes it immediately. */
function encodeWav16k(chunks: Float32Array[], sourceRate: number): Blob {
  let total = 0;
  for (const c of chunks) total += c.length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const targetRate = 16000;
  const ratio = sourceRate / targetRate;
  const outLen = Math.max(1, Math.floor(merged.length / ratio));
  const buffer = new ArrayBuffer(44 + outLen * 2);
  const view = new DataView(buffer);

  const writeStr = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(pos + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + outLen * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, outLen * 2, true);

  for (let i = 0; i < outLen; i++) {
    const srcIdx = Math.min(merged.length - 1, Math.floor(i * ratio));
    const sample = Math.max(-1, Math.min(1, merged[srcIdx]));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

/** Strips markdown & code blocks so the voice reads clean natural German prose. */
function cleanForSpeech(raw: string): string {
  return expandAbbreviations(
    raw
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[#>*_~|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

export function useLiveMatrixVoice({
  onSend,
  onInterrupt,
  busy,
  latestReplyId,
  latestReplyText,
  runningTool = null,
  talkerContext,
}: {
  onSend: (text: string) => void;
  onInterrupt?: () => void;
  busy: boolean;
  latestReplyId: string | null;
  latestReplyText: string;
  /** A tool call of the current reply that has not finished yet. */
  runningTool?: { id: string; name: string } | null;
  /** Live Worker context enabling parallel local Talker answers while the Worker runs. */
  talkerContext?: LiveTalkerContext;
}): LiveMatrixVoiceHandle {
  const [active, setActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [phase, setPhase] = useState<LiveVoicePhase>("listening");
  const [queuedCount, setQueuedCount] = useState(0);
  const [talkerBusy, setTalkerBusy] = useState(false);
  const [talkerTick, setTalkerTick] = useState(0);

  const activeRef = useRef(false);
  const mutedRef = useRef(false);
  const busyRef = useRef(busy);
  const phaseRef = useRef<LiveVoicePhase>("listening");
  const audioLevelRef = useRef(0);
  const onSendRef = useRef(onSend);
  const onInterruptRef = useRef(onInterrupt);
  const talkerContextRef = useRef<LiveTalkerContext | undefined>(talkerContext);
  const runningToolNameRef = useRef(runningTool?.name ?? "");
  const talkerInFlightRef = useRef(false);
  const talkerAbortRef = useRef<AbortController | null>(null);
  const talkerHistoryRef = useRef<Array<{ role: "user" | "assistant"; text: string }>>([]);
  useEffect(() => {
    onSendRef.current = onSend;
    onInterruptRef.current = onInterrupt;
    busyRef.current = busy;
    mutedRef.current = muted;
    phaseRef.current = phase;
    talkerContextRef.current = talkerContext;
    runningToolNameRef.current = runningTool?.name ?? "";
    if (!busy && !talkerInFlightRef.current) {
      talkerHistoryRef.current = [];
    }
  }, [onSend, onInterrupt, busy, muted, phase, talkerContext, runningTool]);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const captureNodeRef = useRef<AudioNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlayTimeRef = useRef(0);
  const levelRafRef = useRef(0);

  // Follow-up queue when user speaks while the worker/model is still busy
  const queuedFollowUpsRef = useRef<string[]>([]);
  const pushQueuedFollowUp = useCallback((next: string) => {
    const trimmed = next.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    const existing = queuedFollowUpsRef.current;
    if (existing.some((item) => item.trim().toLowerCase() === key)) return;
    const updated = [...existing, trimmed].slice(-3);
    queuedFollowUpsRef.current = updated;
    setQueuedCount(updated.length);
  }, []);

  // Sentence-level streaming TTS queue
  const ttsQueueRef = useRef<Array<{ text: string; response?: Promise<Response | null> }>>([]);
  const ttsDrainingRef = useRef(false);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const trackedReplyIdRef = useRef<string | null>(latestReplyId);
  const spokenCharOffsetRef = useRef(0);
  const awaitingNewReplyRef = useRef(false);

  const stopPlayback = useCallback(() => {
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    ttsQueueRef.current = [];
    ttsDrainingRef.current = false;
    nextPlayTimeRef.current = 0;
    cancelAnimationFrame(levelRafRef.current);
    for (const source of activeSourcesRef.current) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current.clear();
    audioLevelRef.current = 0;
  }, []);

  const stop = useCallback(() => {
    activeRef.current = false;
    awaitingNewReplyRef.current = false;
    talkerAbortRef.current?.abort();
    talkerAbortRef.current = null;
    talkerInFlightRef.current = false;
    talkerHistoryRef.current = [];
    setTalkerBusy(false);
    queuedFollowUpsRef.current = [];
    setQueuedCount(0);
    setActive(false);
    setMuted(false);
    setPhase("listening");
    stopPlayback();
    if (captureNodeRef.current) {
      const node = captureNodeRef.current;
      if ("port" in node && node.port && typeof (node.port as MessagePort).onmessage !== "undefined") {
        (node.port as MessagePort).onmessage = null;
      }
      if ("onaudioprocess" in node) {
        (node as ScriptProcessorNode).onaudioprocess = null;
      }
      try {
        node.disconnect();
      } catch {
        // ignore
      }
      captureNodeRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {
        // ignore
      }
      analyserRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
  }, [stopPlayback]);

  useEffect(() => () => stop(), [stop]);

  // Flush queued follow-up messages automatically the moment the current work finishes
  useEffect(() => {
    if (!active || busy) return;
    if (queuedFollowUpsRef.current.length === 0) return;
    const combined = queuedFollowUpsRef.current.join("\n").trim();
    queuedFollowUpsRef.current = [];
    setQueuedCount(0);
    if (combined) {
      awaitingNewReplyRef.current = true;
      setPhase("thinking");
      onSendRef.current(combined);
    }
  }, [active, busy]);

  const startLevelMeter = useCallback((analyser: AnalyserNode) => {
    cancelAnimationFrame(levelRafRef.current);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const track = () => {
      if (!activeRef.current || activeSourcesRef.current.size === 0) {
        audioLevelRef.current = 0;
        return;
      }
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      audioLevelRef.current = Math.sqrt(sum / data.length);
      levelRafRef.current = requestAnimationFrame(track);
    };
    levelRafRef.current = requestAnimationFrame(track);
  }, []);

  /** Starts the request for a queued sentence; the speech service streams raw PCM back. */
  const requestSpeech = useCallback((item: { text: string; response?: Promise<Response | null> }) => {
    if (item.response) return item.response;
    if (!ttsAbortRef.current) ttsAbortRef.current = new AbortController();
    item.response = fetch(apiUrl("/api/tts"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: item.text, response_format: "pcm" }),
      signal: ttsAbortRef.current.signal,
    })
      .then((res) => (res.ok && res.body ? res : null))
      .catch(() => null);
    return item.response;
  }, []);

  /** Plays a chunk of samples seamlessly after everything already scheduled. */
  const scheduleSamples = useCallback(
    (ctx: AudioContext, analyser: AnalyserNode, samples: Float32Array) => {
      if (samples.length === 0) return;
      const buffer = ctx.createBuffer(1, samples.length, PCM_RATE);
      buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(analyser);
      const startAt = Math.max(ctx.currentTime + 0.06, nextPlayTimeRef.current);
      nextPlayTimeRef.current = startAt + buffer.duration;
      activeSourcesRef.current.add(source);
      setPhase("speaking");
      if (activeSourcesRef.current.size === 1) startLevelMeter(analyser);
      source.onended = () => {
        activeSourcesRef.current.delete(source);
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        if (activeSourcesRef.current.size === 0) {
          cancelAnimationFrame(levelRafRef.current);
          audioLevelRef.current = 0;
          nextPlayTimeRef.current = 0;
          if (activeRef.current && !ttsDrainingRef.current && ttsQueueRef.current.length === 0) {
            setPhase(busyRef.current ? "thinking" : "listening");
          }
        }
      };
      source.start(startAt);
    },
    [startLevelMeter],
  );

  const drainTtsQueue = useCallback(async () => {
    if (ttsDrainingRef.current || !activeRef.current) return;
    ttsDrainingRef.current = true;
    try {
      while (activeRef.current && ttsQueueRef.current.length > 0) {
        const item = ttsQueueRef.current.shift()!;
        const response = await requestSpeech(item);
        // Ask for the next sentence now, so it is ready when this one ends.
        if (ttsQueueRef.current[0]) void requestSpeech(ttsQueueRef.current[0]);
        if (!response?.body || !activeRef.current) continue;

        const ctx = audioCtxRef.current ?? new AudioContext();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") await ctx.resume();

        let analyser = analyserRef.current;
        if (!analyser || analyser.context !== ctx) {
          analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.connect(ctx.destination);
          analyserRef.current = analyser;
        }

        // Accumulate ~320 ms before starting playback of an idle utterance so concurrent MLX/oMLX
        // GPU bursts never cause audio buffer underruns or stuttering.
        const reader = response.body.getReader();
        let leftover: Uint8Array = new Uint8Array(0);
        let prebuffering = activeSourcesRef.current.size === 0;
        let prebufferChunks: Float32Array[] = [];
        let prebufferCount = 0;
        const flushPrebuffer = () => {
          if (prebufferCount === 0) return;
          const merged = new Float32Array(prebufferCount);
          let offset = 0;
          for (const chunk of prebufferChunks) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          prebufferChunks = [];
          prebufferCount = 0;
          scheduleSamples(ctx, analyser, merged);
        };
        while (activeRef.current) {
          const { done, value } = await reader.read();
          if (done || !value) {
            if (prebuffering && prebufferCount > 0) flushPrebuffer();
            break;
          }
          const joined = new Uint8Array(leftover.length + value.length);
          joined.set(leftover);
          joined.set(value, leftover.length);
          const decoded = pcm16ToFloat(joined);
          leftover = decoded.leftover;
          if (decoded.samples.length === 0) continue;
          if (prebuffering) {
            prebufferChunks.push(decoded.samples);
            prebufferCount += decoded.samples.length;
            if (prebufferCount >= TTS_PREBUFFER_SAMPLES) {
              prebuffering = false;
              flushPrebuffer();
            }
          } else {
            scheduleSamples(ctx, analyser, decoded.samples);
          }
        }
        if (!activeRef.current) {
          await reader.cancel().catch(() => {});
          break;
        }
      }
    } catch {
      audioLevelRef.current = 0;
    } finally {
      ttsDrainingRef.current = false;
      if (activeRef.current && activeSourcesRef.current.size === 0 && ttsQueueRef.current.length === 0) {
        audioLevelRef.current = 0;
        setPhase(busyRef.current ? "thinking" : "listening");
      }
    }
  }, [requestSpeech, scheduleSamples]);

  const enqueueSentence = useCallback(
    (sentence: string) => {
      const cleaned = cleanForSpeech(sentence);
      if (!cleaned || !activeRef.current) return;
      const item: { text: string; response?: Promise<Response | null> } = { text: cleaned };
      // Start at once when nothing is playing; later sentences are fetched one ahead.
      if (ttsQueueRef.current.length === 0) void requestSpeech(item);
      ttsQueueRef.current.push(item);
      void drainTtsQueue();
    },
    [drainTtsQueue, requestSpeech],
  );

  // Stream sentences to the voice AS the model generates, then flush any remaining tail on completion!
  useEffect(() => {
    if (!active) {
      trackedReplyIdRef.current = latestReplyId;
      spokenCharOffsetRef.current = latestReplyText.length;
      return;
    }

    if (latestReplyId && latestReplyId !== trackedReplyIdRef.current) {
      trackedReplyIdRef.current = latestReplyId;
      spokenCharOffsetRef.current = 0;
      awaitingNewReplyRef.current = false;
    }

    if (!latestReplyId) {
      if (busy && phaseRef.current !== "speaking") setPhase("thinking");
      return;
    }

    // Hold back Worker sentences briefly while a parallel Talker reply is in flight
    // so the Talker's answer plays first and Worker prose continues cleanly right after.
    if (talkerInFlightRef.current) return;

    // Strip finished fenced code blocks and hold back any unclosed trailing fence
    // so prose after a code block is spoken live without reading raw code aloud.
    const cleanedFull = cleanForSpeech(stripStreamingCodeBlocks(latestReplyText));
    const unseen = cleanedFull.slice(spokenCharOffsetRef.current);

    if (busy) {
      if (phaseRef.current !== "speaking") setPhase("thinking");
      const { sentences, rest } = takeCompleteSentences(unseen);
      if (sentences.length > 0) {
        spokenCharOffsetRef.current = cleanedFull.length - rest.length;
        for (const s of sentences) enqueueSentence(s);
      } else if (spokenCharOffsetRef.current === 0) {
        // Nothing spoken yet: start with the first clause instead of waiting for a full stop.
        const first = takeFirstClause(unseen);
        if (first.clause) {
          spokenCharOffsetRef.current = cleanedFull.length - first.rest.length;
          enqueueSentence(first.clause);
        }
      }
    } else {
      const finalCleaned = cleanForSpeech(stripStreamingCodeBlocks(latestReplyText));
      const tail = finalCleaned.slice(spokenCharOffsetRef.current).trim();
      if (tail) {
        spokenCharOffsetRef.current = finalCleaned.length;
        enqueueSentence(tail);
      } else if (
        !ttsDrainingRef.current &&
        activeSourcesRef.current.size === 0 &&
        ttsQueueRef.current.length === 0 &&
        !awaitingNewReplyRef.current
      ) {
        setPhase("listening");
      }
    }
  }, [active, busy, latestReplyId, latestReplyText, enqueueSentence, talkerTick]);

  const start = useCallback(async () => {
    if (activeRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      toast.error({ title: "Mikrofon wird in dieser Umgebung nicht unterstützt." });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") await ctx.resume();

      const micSource = ctx.createMediaStreamSource(stream);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      silentGain.connect(ctx.destination);

      trackedReplyIdRef.current = latestReplyId;
      spokenCharOffsetRef.current = cleanForSpeech(latestReplyText).length;
      activeRef.current = true;
      setActive(true);
      setMuted(false);
      setPhase("listening");

      const sampleRate = ctx.sampleRate;
      const chunkSamples = 2048;
      const preRollMaxChunks = Math.max(3, Math.ceil((0.45 * sampleRate) / chunkSamples));
      const preRoll: Float32Array[] = [];
      let recorded: Float32Array[] = [];
      let isRecording = false;
      let silenceSince = 0;
      let recordStarted = 0;
      let transcribing = false;

      const sendRecording = async (chunks: Float32Array[]) => {
        if (!activeRef.current || chunks.length === 0) return;
        transcribing = true;
        if (!busyRef.current) setPhase("thinking");
        try {
          const wav = encodeWav16k(chunks, sampleRate);
          const fd = new FormData();
          fd.append("file", wav, "live.wav");
          const res = await fetch(apiUrl("/api/transcribe"), {
            method: "POST",
            body: fd,
          });
          if (!res.ok || !activeRef.current) {
            if (activeRef.current && !busyRef.current) setPhase("listening");
            return;
          }
          const json = (await res.json().catch(() => null)) as { text?: unknown } | null;
          const text = typeof json?.text === "string" ? json.text.trim() : "";
          if (!text || !activeRef.current) {
            if (activeRef.current && !busyRef.current) setPhase("listening");
            return;
          }

          // Voice stop/cancel command works even while the AI is working!
          if (PURE_STOP_RE.test(text)) {
            talkerAbortRef.current?.abort();
            talkerAbortRef.current = null;
            talkerInFlightRef.current = false;
            talkerHistoryRef.current = [];
            setTalkerBusy(false);
            stopPlayback();
            queuedFollowUpsRef.current = [];
            setQueuedCount(0);
            onInterruptRef.current?.();
            setPhase("listening");
            return;
          }

          if (busyRef.current) {
            const compact = text.replace(/[\s.!?,]+/g, "");
            if (compact.length < 3 || NOISE_UTTERANCE_RE.test(text)) {
              return;
            }
            const ctx = talkerContextRef.current;
            if (ctx?.modelConfigId) {
              talkerAbortRef.current?.abort();
              const controller = new AbortController();
              talkerAbortRef.current = controller;
              talkerInFlightRef.current = true;
              setTalkerBusy(true);
              type TalkerPayload = {
                ok?: boolean;
                action?: "chat" | "queue" | "replace" | "cancel" | "silent";
                reply?: string;
                workerInstruction?: string;
              };
              const talkerData: TalkerPayload | null = await (async () => {
                try {
                  const talkerRes = await fetch(apiUrl("/api/feri/voice-talker"), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      modelConfigId: ctx.modelConfigId,
                      utterance: text,
                      activeTask: ctx.activeTask,
                      runningTool: runningToolNameRef.current || null,
                      completedTools: ctx.completedTools,
                      partialReply: ctx.partialReply,
                      recentChat: ctx.recentChat,
                      talkerHistory: talkerHistoryRef.current,
                      skydiveEnabled: ctx.skydiveEnabled,
                      queuedTasks: queuedFollowUpsRef.current,
                    }),
                    signal: controller.signal,
                  });
                  if (!talkerRes.ok) return null;
                  return (await talkerRes.json().catch(() => null)) as TalkerPayload | null;
                } catch {
                  return null;
                } finally {
                  if (talkerAbortRef.current === controller) {
                    talkerAbortRef.current = null;
                    talkerInFlightRef.current = false;
                    setTalkerBusy(false);
                    setTalkerTick((n) => n + 1);
                  }
                }
              })();

              if (!activeRef.current || controller.signal.aborted) return;

              if (talkerData?.ok && talkerData.action === "silent") {
                return;
              }

              if (talkerData?.ok && talkerData.action && talkerData.reply) {
                const reply = talkerData.reply.trim();
                const action = talkerData.action;
                const nextTask = (talkerData.workerInstruction || text).trim();
                if (action === "chat") {
                  talkerHistoryRef.current = [
                    ...talkerHistoryRef.current,
                    { role: "user" as const, text },
                    { role: "assistant" as const, text: reply },
                  ].slice(-8);
                  enqueueSentence(reply);
                  return;
                }
                if (action === "queue") {
                  talkerHistoryRef.current = [
                    ...talkerHistoryRef.current,
                    { role: "user" as const, text },
                    { role: "assistant" as const, text: reply },
                  ].slice(-8);
                  enqueueSentence(reply);
                  if (busyRef.current) {
                    pushQueuedFollowUp(nextTask);
                  } else {
                    awaitingNewReplyRef.current = true;
                    setPhase("thinking");
                    onSendRef.current(nextTask);
                  }
                  return;
                }
                if (action === "replace") {
                  stopPlayback();
                  talkerHistoryRef.current = [];
                  enqueueSentence(reply);
                  if (busyRef.current) {
                    queuedFollowUpsRef.current = [nextTask];
                    setQueuedCount(1);
                    onInterruptRef.current?.();
                  } else {
                    awaitingNewReplyRef.current = true;
                    setPhase("thinking");
                    onSendRef.current(nextTask);
                  }
                  return;
                }
                if (action === "cancel") {
                  stopPlayback();
                  queuedFollowUpsRef.current = [];
                  setQueuedCount(0);
                  talkerHistoryRef.current = [];
                  onInterruptRef.current?.();
                  enqueueSentence(reply);
                  return;
                }
              }
            }

            // Fallback (non-local model or local Talker offline): preserve safe interrupt/queue behavior silently.
            const interruptMatch = text.match(INTERRUPT_PREFIX_RE);
            if (interruptMatch?.[3]) {
              stopPlayback();
              onInterruptRef.current?.();
              queuedFollowUpsRef.current = [interruptMatch[3].trim()];
              setQueuedCount(1);
            } else if (busyRef.current) {
              if (!text.endsWith("?") && !STATUS_QUESTION_RE.test(text)) {
                pushQueuedFollowUp(text);
              }
            } else {
              awaitingNewReplyRef.current = true;
              onSendRef.current(text);
            }
            return;
          }

          awaitingNewReplyRef.current = true;
          onSendRef.current(text);
        } catch {
          if (activeRef.current && !busyRef.current) setPhase("listening");
        } finally {
          transcribing = false;
        }
      };

      const handleAudioFrame = (copy: Float32Array, rms: number) => {
        if (!activeRef.current) return;
        const now = performance.now();

        if (mutedRef.current) {
          if (isRecording) {
            isRecording = false;
            recorded = [];
          }
          return;
        }

        // Always maintain pre-roll ring buffer so first syllables are never cut off
        preRoll.push(copy);
        if (preRoll.length > preRollMaxChunks) preRoll.shift();

        if (transcribing) return;

        if (phaseRef.current === "speaking") {
          // Barge-in: clear voice interrupts Anton immediately
          if (rms > 0.065) {
            stopPlayback();
            setPhase(busyRef.current ? "thinking" : "listening");
            recorded = [...preRoll];
            isRecording = true;
            recordStarted = now;
            silenceSince = 0;
          }
          return;
        }

        if (!isRecording) {
          // Higher threshold while busy so ambient room voices do not trigger false talker replies
          const startThreshold = busyRef.current ? 0.032 : 0.016;
          if (rms > startThreshold) {
            recorded = [...preRoll];
            isRecording = true;
            recordStarted = now;
            silenceSince = 0;
          }
        } else {
          recorded.push(copy);
          if (rms > 0.013) {
            silenceSince = 0;
          } else if (!silenceSince) {
            silenceSince = now;
          }
          const spokeEnough = now - recordStarted > 380;
          const silentEnough = silenceSince > 0 && now - silenceSince > 460;
          const maxReached = now - recordStarted > 25000;
          if ((spokeEnough && silentEnough) || maxReached) {
            const payload = recorded;
            recorded = [];
            isRecording = false;
            void sendRecording(payload);
          }
        }
      };

      // Always prefer off-main-thread AudioWorkletNode for stutter-free audio in Electron (`overtchat://app`) and Web
      let workletReady = false;
      if (ctx.audioWorklet) {
        const loadWorkletModule = async (): Promise<boolean> => {
          for (const url of ["/feri/voice-worklet.js", apiUrl("/feri/voice-worklet.js")]) {
            try {
              await ctx.audioWorklet.addModule(url);
              return true;
            } catch {
              // try next source
            }
          }
          if (typeof Blob !== "undefined" && typeof URL?.createObjectURL === "function") {
            const blobUrl = URL.createObjectURL(
              new Blob([INLINE_VOICE_WORKLET_SOURCE], { type: "application/javascript" }),
            );
            try {
              await ctx.audioWorklet.addModule(blobUrl);
              return true;
            } catch {
              return false;
            } finally {
              URL.revokeObjectURL(blobUrl);
            }
          }
          return false;
        };
        try {
          if (await loadWorkletModule()) {
            const workletNode = new AudioWorkletNode(ctx, "feri-voice-capture");
            workletNode.port.onmessage = (e: MessageEvent<{ chunk: Float32Array; rms: number }>) => {
              if (e.data?.chunk) handleAudioFrame(e.data.chunk, e.data.rms);
            };
            micSource.connect(workletNode);
            workletNode.connect(silentGain);
            captureNodeRef.current = workletNode;
            workletReady = true;
          }
        } catch {
          workletReady = false;
        }
      }

      if (!workletReady) {
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        micSource.connect(processor);
        processor.connect(silentGain);
        captureNodeRef.current = processor;
        processor.onaudioprocess = (event) => {
          const input = event.inputBuffer.getChannelData(0);
          const copy = new Float32Array(input.length);
          copy.set(input);
          let sum = 0;
          for (let i = 0; i < copy.length; i++) sum += copy[i] * copy[i];
          handleAudioFrame(copy, Math.sqrt(sum / copy.length));
        };
      }
    } catch {
      toast.error({ title: "Mikrofon-Zugriff wurde verweigert." });
      stop();
    }
  }, [latestReplyId, latestReplyText, stop, stopPlayback]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => !prev);
  }, []);

  return {
    active,
    muted,
    phase,
    queuedCount,
    talkerBusy,
    workerBusy: busy,
    audioLevelRef,
    start,
    stop,
    toggleMute,
  };
}

export function LiveMatrixVoiceButton({
  voice,
  disabled = false,
}: {
  voice: LiveMatrixVoiceHandle;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant={voice.active ? "secondary" : "ghost"}
      size="icon-sm"
      className={cn(
        "rounded-full",
        voice.active && "bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30",
      )}
      disabled={disabled && !voice.active}
      onClick={() => {
        if (voice.active) voice.stop();
        else void voice.start();
      }}
      aria-label={voice.active ? "Live-Gespräch beenden" : "Live-Gespräch starten"}
      title={voice.active ? "Live-Gespräch beenden" : "Live-Gespräch (Matrix-Avatar)"}
      aria-pressed={voice.active}
    >
      <AudioLines className="size-4" />
    </Button>
  );
}

/** Layout 1 header strip: glowing status + live wave + Mute/Stop buttons inside the composer. */
export function LiveMatrixVoiceHeader({ voice }: { voice: LiveMatrixVoiceHandle }) {
  const waveRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!voice.active) return;
    const canvas = waveRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let t = 0;
    const draw = () => {
      t += 0.04;
      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      const color = voice.muted
        ? "#64748b"
        : voice.phase === "thinking"
          ? "#f59e0b"
          : "#10b981";
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      const amp = voice.muted
        ? 1
        : voice.phase === "speaking"
          ? 2 + Math.min(1, voice.audioLevelRef.current * 4.2) * 6.5
          : voice.phase === "listening"
            ? 3.6
            : 1.4;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 2) {
        const n = x / W;
        const env = Math.sin(n * Math.PI);
        const y = H / 2 + Math.sin(n * 11 + t * 3.4) * amp * env;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [voice.active, voice.muted, voice.phase, voice.audioLevelRef]);

  if (!voice.active) return null;

  const accent = voice.muted
    ? "#64748b"
    : voice.phase === "thinking"
      ? "#f59e0b"
      : "#10b981";
  const statusText = voice.muted
    ? "Stummgeschaltet"
    : voice.workerBusy && voice.talkerBusy
      ? "Antwortet live (Worker arbeitet weiter)"
      : voice.workerBusy && voice.phase === "speaking"
        ? "Spricht live (Worker arbeitet weiter)"
        : voice.queuedCount > 0
          ? `Worker arbeitet… (${voice.queuedCount} danach vorgemerkt)`
          : voice.phase === "thinking"
            ? "Worker arbeitet… (du kannst frei weiterreden)"
            : voice.phase === "speaking"
              ? "Anton spricht…"
              : "Hört zu…";

  return (
    <div className="flex items-center justify-between gap-2 pb-1">
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className="size-2 shrink-0 rounded-full"
          style={{ background: accent }}
        />
        <span className="truncate text-xs font-medium text-foreground">
          {statusText}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <canvas ref={waveRef} width={76} height={18} className="shrink-0" />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-6 rounded-full border"
          onClick={voice.toggleMute}
          aria-label={voice.muted ? "Mikrofon aktivieren" : "Stummschalten"}
          title={voice.muted ? "Mikrofon aktivieren" : "Stummschalten"}
        >
          {voice.muted ? <MicOff className="size-3" /> : <Mic className="size-3" />}
        </Button>
        <Button
          type="button"
          size="icon-sm"
          className="size-6 rounded-full text-slate-950"
          style={{ background: accent }}
          onClick={voice.stop}
          aria-label="Live-Gespräch beenden"
          title="Live-Gespräch beenden"
        >
          <Square className="size-2.5 fill-current" />
        </Button>
      </div>
    </div>
  );
}

/** Top glowing accent line for Layout 1 inside the composer container. */
export function LiveMatrixTopGlow({ voice }: { voice?: LiveMatrixVoiceHandle }) {
  if (!voice?.active) return null;
  const accent = voice.muted
    ? "#64748b"
    : voice.phase === "thinking"
      ? "#f59e0b"
      : "#10b981";
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 h-[2.5px]"
      style={{
        backgroundImage: `linear-gradient(90deg, transparent, ${accent}, transparent)`,
      }}
    />
  );
}

/** Expanded full-height inline 3D Matrix Avatar sitting on the left inside the composer (Layout 1). */
export function LiveMatrixInlineAvatar({ voice }: { voice?: LiveMatrixVoiceHandle }) {
  if (!voice?.active) return null;
  return (
    <div className="-my-1.5 -ml-1.5 flex shrink-0 items-center">
      <MatrixVoiceAvatar
        phase={voice.phase}
        audioLevelRef={voice.audioLevelRef}
        size={152}
      />
    </div>
  );
}
