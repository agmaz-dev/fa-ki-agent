"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { SettingsChoiceGroup } from "@/components/settings/SettingsChoiceGroup";
import { localAi, post } from "@/lib/feri/client";

interface OmlxSettings {
  moe_expert_offload_enabled: boolean;
  moe_expert_offload_resident_fraction: number;
  turboquant_kv_enabled: boolean;
  turboquant_kv_bits: number;
  mtp_enabled: boolean;
  enable_thinking: boolean;
  thinking_budget_enabled: boolean;
  thinking_budget_tokens: number;
}

interface OmlxModelInfo {
  model: string;
  moe: boolean;
  settings: OmlxSettings;
}

const RESIDENT = [
  { value: "0.25", label: "25 %" },
  { value: "0.5", label: "50 %" },
  { value: "0.75", label: "75 %" },
];
const KV_BITS = [
  { value: "3", label: "3 Bit" },
  { value: "4", label: "4 Bit" },
  { value: "6", label: "6 Bit" },
  { value: "8", label: "8 Bit" },
];
const BUDGETS = [
  { value: "2048", label: "2K" },
  { value: "8192", label: "8K" },
  { value: "32768", label: "32K" },
];

/** Pro-Modell-Einstellungen der eingebauten oMLX-Engine. */
export function OmlxModelSettings({ path, name, onClose }: { path: string; name: string; onClose: () => void }) {
  const [info, setInfo] = useState<OmlxModelInfo | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    localAi<OmlxModelInfo>(`omlx/model-settings?model=${encodeURIComponent(path)}`)
      .then((data) => alive && setInfo(data))
      .catch((error: Error) => toast.error(`oMLX-Einstellungen: ${error.message}`));
    return () => {
      alive = false;
    };
  }, [path]);

  const save = async (patch: Partial<OmlxSettings>) => {
    if (!info || saving) return;
    setSaving(true);
    try {
      setInfo(await post<OmlxModelInfo>("omlx/model-settings", { model: path, settings: patch }));
      toast.success("oMLX-Einstellung gespeichert. Gilt ab dem nächsten Laden des Modells.");
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const s = info?.settings;
  const disabled = saving || !s;

  return (
    <div className="divide-y divide-border rounded-xl border border-border bg-muted/20">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-foreground">oMLX-Einstellungen · {name}</div>
          <div className="text-xs text-muted-foreground">Gelten nur für die Engine oMLX</div>
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="Schließen" onClick={onClose}>
          <X />
        </Button>
      </div>

      {!s ? (
        <div className="px-4 py-4 text-xs text-muted-foreground">Lade Einstellungen …</div>
      ) : (
        <>
          <Row
            title="SSD-Auslagerung (MoE)"
            hint={
              info.moe
                ? "Nur ein Teil der Experten bleibt im Arbeitsspeicher, der Rest kommt von der SSD. Spart Speicher, ist langsamer."
                : "Nur bei MoE-Modellen möglich."
            }
          >
            <Switch
              checked={s.moe_expert_offload_enabled}
              disabled={disabled || !info.moe}
              onCheckedChange={(v) => void save({ moe_expert_offload_enabled: v })}
            />
          </Row>
          {info.moe && s.moe_expert_offload_enabled && (
            <Row title="Im Arbeitsspeicher" hint="Anteil der Experten je Schicht, der im Speicher bleibt">
              <SettingsChoiceGroup
                label="Im Arbeitsspeicher"
                value={String(s.moe_expert_offload_resident_fraction)}
                disabled={disabled}
                onValueChange={(v) => void save({ moe_expert_offload_resident_fraction: Number(v) })}
                options={RESIDENT}
                className="w-[220px]"
              />
            </Row>
          )}

          <Row title="Kontext-Kompression (TurboQuant)" hint="Verkleinert den Zwischenspeicher – wichtig für 256K bis 1M Kontext">
            <Switch
              checked={s.turboquant_kv_enabled}
              disabled={disabled}
              onCheckedChange={(v) => void save({ turboquant_kv_enabled: v })}
            />
          </Row>
          {s.turboquant_kv_enabled && (
            <Row title="Genauigkeit" hint="Weniger Bit = weniger Speicher, etwas ungenauer">
              <SettingsChoiceGroup
                label="Genauigkeit"
                value={String(s.turboquant_kv_bits)}
                disabled={disabled}
                onValueChange={(v) => void save({ turboquant_kv_bits: Number(v) })}
                options={KV_BITS}
                className="w-[260px]"
              />
            </Row>
          )}

          <Row title="MTP (schnellere Antworten)" hint="Sagt mehrere Tokens auf einmal voraus, wenn das Modell es unterstützt">
            <Switch checked={s.mtp_enabled} disabled={disabled} onCheckedChange={(v) => void save({ mtp_enabled: v })} />
          </Row>

          <Row title="Denken" hint="Modell überlegt vor der Antwort">
            <Switch
              checked={s.enable_thinking}
              disabled={disabled}
              onCheckedChange={(v) => void save({ enable_thinking: v })}
            />
          </Row>
          {s.enable_thinking && (
            <Row title="Denk-Budget" hint="Begrenzt, wie lange das Modell nachdenkt">
              <div className="flex items-center gap-3">
                <Switch
                  checked={s.thinking_budget_enabled}
                  disabled={disabled}
                  onCheckedChange={(v) => void save({ thinking_budget_enabled: v })}
                />
                {s.thinking_budget_enabled && (
                  <SettingsChoiceGroup
                    label="Denk-Budget"
                    value={String(s.thinking_budget_tokens)}
                    disabled={disabled}
                    onValueChange={(v) => void save({ thinking_budget_tokens: Number(v) })}
                    options={BUDGETS}
                    className="w-[180px]"
                  />
                )}
              </div>
            </Row>
          )}
        </>
      )}
    </div>
  );
}

function Row({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0 max-w-[60%]">
        <div className="text-sm font-medium text-foreground">{title}</div>
        <div className="text-xs text-muted-foreground">{hint}</div>
      </div>
      {children}
    </div>
  );
}
