import { useState } from "react";
import { Repeat } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { intervalUnit, presetOf, projectOccurrences, recurrencePresets, recurrenceSummary, recurrenceV2 } from "@/lib/taskRecurrence";

export interface RecurrenceForm {
  recurrence: string;
  recurrence_interval: number;
  recurrence_days: number[];
  recurrence_until: string;
  recurrence_mode: string;
  start_date: string;
}

const weekDays = ["D", "S", "T", "Q", "Q", "S", "S"];
const weekFull = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const months = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const chip = (active: boolean) =>
  cn(
    "h-10 min-w-10 rounded-md text-xs font-medium border transition-colors",
    active ? "bg-primary text-primary-foreground border-primary" : "bg-secondary/50 text-muted-foreground border-border hover:border-primary/50",
  );

export function TaskRecurrenceFields({ form, onChange }: { form: RecurrenceForm; onChange: (patch: Partial<RecurrenceForm>) => void }) {
  const [custom, setCustom] = useState(false);
  const preset = custom ? "custom" : presetOf(form, form.start_date || undefined);
  const toggle = (v: number) =>
    onChange({ recurrence_days: form.recurrence_days.includes(v) ? form.recurrence_days.filter((d) => d !== v) : [...form.recurrence_days, v] });
  const unit = intervalUnit[form.recurrence];
  const next =
    form.recurrence !== "none" && form.start_date
      ? projectOccurrences(form.start_date, form, form.start_date, "9999-12-31", recurrenceV2 ? form.recurrence_until || null : null, 3)
      : [];
  return (
    <section className="space-y-3 rounded-lg border p-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <Label htmlFor="task-repeat" className="text-muted-foreground text-sm flex items-center gap-1.5">
            <Repeat className="w-3.5 h-3.5" /> Repetir
          </Label>
          <select
            id="task-repeat"
            className="mt-1 w-full h-11 rounded-md border bg-secondary/50 px-2 text-sm"
            value={preset}
            onChange={(e) => {
              const p = recurrencePresets[e.target.value];
              setCustom(e.target.value === "custom");
              if (p.rule) onChange({ ...p.rule });
              else if (form.recurrence === "none") onChange({ recurrence: "weekly", recurrence_interval: 1, recurrence_days: [] });
            }}
          >
            {Object.entries(recurrencePresets).map(([k, p]) => (
              <option key={k} value={k}>{p.label}</option>
            ))}
          </select>
        </div>
        {preset === "custom" && (
          <div>
            <Label className="text-muted-foreground text-sm">A cada</Label>
            <div className="mt-1 flex gap-2">
              <Input
                type="number"
                min={1}
                max={1000}
                aria-label="Intervalo"
                className="w-20 h-11"
                value={form.recurrence_interval}
                onChange={(e) => onChange({ recurrence_interval: Math.min(1000, Math.max(1, Number(e.target.value) || 1)) })}
              />
              <select
                aria-label="Unidade"
                className="flex-1 h-11 rounded-md border bg-secondary/50 px-2 text-sm"
                value={form.recurrence}
                onChange={(e) => onChange({ recurrence: e.target.value, recurrence_days: [] })}
              >
                {Object.entries(intervalUnit).map(([k, [one, many]]) => (
                  <option key={k} value={k}>{form.recurrence_interval === 1 ? one : many}</option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>
      {preset === "custom" && form.recurrence === "weekly" && (
        <div>
          <Label className="text-muted-foreground text-sm">Nos dias</Label>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {weekDays.map((l, v) => (
              <button type="button" key={v} title={weekFull[v]} aria-label={weekFull[v]} aria-pressed={form.recurrence_days.includes(v)} className={chip(form.recurrence_days.includes(v))} onClick={() => toggle(v)}>
                {l}
              </button>
            ))}
          </div>
        </div>
      )}
      {preset === "custom" && form.recurrence === "monthly" && (
        <div>
          <Label className="text-muted-foreground text-sm">Nos dias do mês</Label>
          <div className="grid grid-cols-7 gap-1.5 mt-2">
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <button type="button" key={d} aria-pressed={form.recurrence_days.includes(d)} className={chip(form.recurrence_days.includes(d))} onClick={() => toggle(d)}>
                {d}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1.5">Dia 31 em mês mais curto cai no último dia.</p>
        </div>
      )}
      {preset === "custom" && form.recurrence === "yearly" && (
        <div>
          <Label className="text-muted-foreground text-sm">Nos meses</Label>
          <div className="grid grid-cols-6 gap-1.5 mt-2">
            {months.map((m, i) => (
              <button type="button" key={m} aria-pressed={form.recurrence_days.includes(i)} className={chip(form.recurrence_days.includes(i))} onClick={() => toggle(i)}>
                {m}
              </button>
            ))}
          </div>
        </div>
      )}
      {form.recurrence !== "none" && recurrenceV2 && (
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="task-until" className="text-muted-foreground text-sm">Termina em</Label>
            <Input id="task-until" type="date" className="mt-1 h-11" value={form.recurrence_until} min={form.start_date || undefined} onChange={(e) => onChange({ recurrence_until: e.target.value })} />
            <p className="text-[11px] text-muted-foreground mt-1">Em branco: repete sem fim.</p>
          </div>
          <div>
            <Label htmlFor="task-mode" className="text-muted-foreground text-sm">Criar a próxima</Label>
            <select id="task-mode" className="mt-1 w-full h-11 rounded-md border bg-secondary/50 px-2 text-sm" value={form.recurrence_mode} onChange={(e) => onChange({ recurrence_mode: e.target.value })}>
              <option value="on_complete">Quando eu concluir a atual</option>
              <option value="on_schedule">No dia, mesmo sem concluir</option>
            </select>
          </div>
        </div>
      )}
      {form.recurrence !== "none" && (
        <p className="text-xs text-muted-foreground">
          <strong className="text-foreground">{recurrenceSummary(form)}</strong>
          {form.start_date
            ? next.length
              ? ` · próximas: ${next.map((d) => new Date(d + "T12:00:00Z").toLocaleDateString("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" })).join(", ")}`
              : ""
            : " · defina a data de início para começar a contar."}
        </p>
      )}
    </section>
  );
}
