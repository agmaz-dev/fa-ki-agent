"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Plus, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiUrl } from "@/lib/api-url";
import type { SkillImportPreview, SkillPackageSummary } from "@/lib/skills/imported-types";
import { cn } from "@/lib/utils";
import { SettingsSection } from "../SettingsRows";

type Source = "zip" | "file" | "folder" | "text";
const SOURCES: Source[] = ["zip", "file", "folder", "text"];
const endpoint = () => apiUrl("/api/feri/skills");
const queryKey = ["feri", "skill-packages"] as const;

async function request<T>(init?: RequestInit): Promise<T> {
  const response = await fetch(endpoint(), init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "failed");
  return data as T;
}

export function SkillsPanel() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { data, isPending, error: loadingError } = useQuery({
    queryKey,
    queryFn: () => request<{ packages: SkillPackageSummary[] }>(),
  });
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<Source>("zip");
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [preview, setPreview] = useState<SkillImportPreview | null>(null);
  const [selection, setSelection] = useState<FormData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function reset() {
    setPreview(null);
    setSelection(null);
    setError("");
  }

  const update = useMutation({
    mutationFn: (body: { id: string; enabled: boolean | null }) =>
      request<{ packages: SkillPackageSummary[] }>({
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    onSuccess: result => {
      client.setQueryData(queryKey, result);
      setRemoveId(null);
    },
    onError: error => setError(error.message),
  });

  const upload = useMutation({
    mutationFn: ({ form, commit }: { form: FormData; commit: boolean }) => {
      form.set("action", commit ? "import" : "preview");
      return request<{ preview: SkillImportPreview; packages?: SkillPackageSummary[] }>({
        method: "POST",
        body: form,
      });
    },
    onSuccess: ({ preview, packages }, { commit }) => {
      if (!commit) {
        setPreview(preview);
        return;
      }
      client.setQueryData(queryKey, { packages });
      if (preview.skills.length === 0) {
        setPreview(preview);
        return;
      }
      setNotice(t("feri.skills.imported", { count: preview.skills.length }));
      setOpen(false);
      reset();
    },
    onError: error => setError(error.message),
  });

  function previewUpload(form: FormData) {
    reset();
    setNotice("");
    setSelection(form);
    upload.mutate({ form, commit: false });
  }

  function previewFiles(files: File[], kind: Source) {
    const form = new FormData();
    form.set("kind", kind);
    for (const file of files) {
      form.append("files", file);
      form.append("paths", file.webkitRelativePath || file.name);
    }
    previewUpload(form);
  }

  return (
    <SettingsSection
      title={t("feri.skills.title")}
      description={t("feri.skills.description")}
      action={<Button disabled={upload.isPending} onClick={() => { reset(); setOpen(!open); }} aria-expanded={open} aria-controls="skill-import-panel">
        <Plus aria-hidden="true" />{t("feri.skills.add")}
      </Button>}
    >
      {open && (
        <div id="skill-import-panel" className="space-y-3 py-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("feri.skills.formats")}>
            {SOURCES.map(value => (
              <Button key={value} type="button" size="sm" disabled={upload.isPending}
                variant={source === value ? "secondary" : "outline"} aria-pressed={source === value}
                onClick={() => { setSource(value); reset(); }}
              >{t(`feri.skills.source.${value}`)}</Button>
            ))}
          </div>
          {source === "text" ? (
            <div className="space-y-2">
              <label htmlFor="skill-import-name" className="block text-sm">{t("feri.skills.name")}</label>
              <Input id="skill-import-name" value={name} maxLength={90} disabled={upload.isPending}
                onChange={event => { setName(event.target.value); reset(); }} />
              <label htmlFor="skill-import-content" className="block text-sm">{t("feri.skills.instructions")}</label>
              <Textarea id="skill-import-content" value={content} maxLength={512 * 1024} disabled={upload.isPending}
                onChange={event => { setContent(event.target.value); reset(); }} />
              <Button variant="outline" type="button" disabled={!name.trim() || !content.trim() || upload.isPending}
                onClick={() => {
                  const form = new FormData();
                  form.set("kind", "text");
                  form.set("name", name);
                  form.set("content", content);
                  previewUpload(form);
                }}
              >{t("feri.skills.preview")}</Button>
            </div>
          ) : (
            <div
              className={cn("flex flex-col items-center gap-2 rounded-md border border-dashed p-4 text-center", dragging && "bg-accent")}
              onDragOver={event => { event.preventDefault(); if (!upload.isPending) setDragging(true); }}
              onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
              onDrop={event => {
                event.preventDefault();
                setDragging(false);
                if (upload.isPending) return;
                const files = Array.from(event.dataTransfer.files);
                const filename = files[0]?.name ?? "";
                const type = /\.zip$/i.test(filename) ? "zip" : /\.md$/i.test(filename) ? "file" : null;
                if (files.length !== 1 || !type) { reset(); setError("drop"); return; }
                setSource(type);
                previewFiles(files, type);
              }}
            >
              <Upload className="size-4 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{t(`feri.skills.hint.${source}`)}</p>
              <input key={source} type="file" className="hidden"
                ref={node => {
                  inputRef.current = node;
                  if (source === "folder") node?.setAttribute("webkitdirectory", "");
                }}
                accept={source === "zip" ? ".zip,application/zip" : source === "file" ? ".md,text/markdown" : undefined}
                onChange={event => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = "";
                  if (files.length) previewFiles(files, source);
                }}
              />
              <Button variant="outline" disabled={upload.isPending} onClick={() => inputRef.current?.click()}>
                {t(source === "folder" ? "feri.skills.chooseFolder" : "feri.skills.chooseFile")}
              </Button>
            </div>
          )}
          {upload.isPending && <p role="status" className="text-sm text-muted-foreground">{t("feri.skills.loading")}</p>}
          {preview && (
            <div className="space-y-2 rounded-md border p-3 text-sm" aria-live="polite">
              <p className="font-medium">{preview.name} · {t("feri.skills.count", { count: preview.skills.length })}</p>
              {!!preview.skills.length && (
                <ul className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
                  {preview.skills.map(skill => <li key={skill.id}>{skill.name}</li>)}
                </ul>
              )}
              {!!preview.duplicates.length && <p>{t("feri.skills.duplicates", { names: preview.duplicates.join(", ") })}</p>}
              {!!preview.skippedFiles && <p>{t("feri.skills.skipped", { count: preview.skippedFiles })}</p>}
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={upload.isPending} onClick={() => { setOpen(false); reset(); }}>
              {t("feri.skills.cancel")}
            </Button>
            <Button disabled={!preview?.skills.length || !selection || upload.isPending} onClick={() => {
              if (selection) upload.mutate({ form: selection, commit: true });
            }}>{t("feri.skills.import")}</Button>
          </div>
        </div>
      )}
      {isPending && <p className="py-3 text-sm text-muted-foreground">{t("feri.skills.loading")}</p>}
      {loadingError && <p role="alert" className="py-3 text-sm text-destructive">{t("feri.skills.errors.failed")}</p>}
      {!isPending && !loadingError && !data?.packages.length && (
        <p className="py-3 text-sm text-muted-foreground">{t("feri.skills.empty")}</p>
      )}
      {data?.packages.map(bundle => (
        <div key={bundle.id} className="py-3">
          <div className="flex items-center gap-3">
            <BookOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-medium">{bundle.name}</p>
              <p className="text-xs text-muted-foreground">{t("feri.skills.count", { count: bundle.skills.length })}</p>
            </div>
            <Switch aria-label={t("feri.skills.active", { name: bundle.name })}
              checked={bundle.enabled} disabled={update.isPending}
              onCheckedChange={enabled => { setError(""); update.mutate({ id: bundle.id, enabled }); }} />
          </div>
          <details className="mt-2 pl-7 text-sm">
            <summary className="w-fit cursor-pointer text-muted-foreground">{t("feri.skills.details")}</summary>
            <ul className="my-2 space-y-0.5">
              {bundle.skills.map(skill => <li key={skill.id} className="break-words">{skill.name}</li>)}
            </ul>
            {removeId === bundle.id ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setRemoveId(null)} disabled={update.isPending}>{t("feri.skills.cancel")}</Button>
                <Button size="sm" variant="destructive" disabled={update.isPending} onClick={() => {
                  setError("");
                  update.mutate({ id: bundle.id, enabled: null });
                }}>{t("feri.skills.confirmRemove")}</Button>
              </div>
            ) : <Button size="sm" variant="ghost" onClick={() => setRemoveId(bundle.id)}>{t("feri.skills.remove")}</Button>}
          </details>
        </div>
      ))}
      {error && <p role="alert" className="py-3 text-sm text-destructive">
        {t(`feri.skills.errors.${error}`, { defaultValue: t("feri.skills.errors.failed") })}
      </p>}
      {notice && <p role="status" className="py-3 text-sm text-muted-foreground">{notice}</p>}
    </SettingsSection>
  );
}
