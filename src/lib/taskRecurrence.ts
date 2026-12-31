// Mesma regra de public.agency_task_next_cycle (banco), para mostrar a recorrência em texto e prever as próximas datas.
type Rule = { recurrence: string; recurrence_interval: number; recurrence_days: number[] };

const toDate = (d: string) => new Date(d + "T12:00:00Z");
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: string, n: number) => { const x = toDate(d); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
const diffDays = (a: string, b: string) => Math.round((toDate(a).getTime() - toDate(b).getTime()) / 864e5);
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** Primeira data de ciclo depois de `after` (e não antes de `anchor`). */
export function nextCycle(anchor: string, rule: Rule, after: string): string | null {
  const n = Math.max(1, Math.min(rule.recurrence_interval || 1, 1000));
  const cutoff = after > addDays(anchor, -1) ? after : addDays(anchor, -1);
  const days = [...new Set(rule.recurrence_days)];
  const pick = (c: string[]) => c.filter((x) => x > cutoff && x >= anchor).sort()[0] ?? null;
  if (rule.recurrence === "daily") return cutoff < anchor ? anchor : addDays(anchor, (Math.floor(diffDays(cutoff, anchor) / n) + 1) * n);
  if (rule.recurrence === "weekly") {
    const a = toDate(anchor), base = addDays(anchor, -((a.getUTCDay() + 6) % 7));
    const sel = days.length ? days : [a.getUTCDay()];
    const k = Math.max(0, Math.floor(diffDays(cutoff, base) / (n * 7)));
    const c: string[] = [];
    for (const off of [0, 1]) for (const v of sel) if (v >= 0 && v <= 6) c.push(addDays(base, (k + off) * n * 7 + ((v + 6) % 7)));
    return pick(c);
  }
  if (rule.recurrence === "monthly") {
    const a = toDate(anchor), z = toDate(cutoff);
    const dist = (z.getUTCFullYear() - a.getUTCFullYear()) * 12 + z.getUTCMonth() - a.getUTCMonth();
    const k = Math.max(0, Math.floor(dist / n)), sel = days.length ? days : [a.getUTCDate()];
    const c: string[] = [];
    for (const off of [0, 1]) {
      const m = a.getUTCMonth() + (k + off) * n, y = a.getUTCFullYear() + Math.floor(m / 12), mm = ((m % 12) + 12) % 12;
      for (const v of sel) if (v >= 1 && v <= 31) c.push(iso(new Date(Date.UTC(y, mm, Math.min(v, lastDay(y, mm)), 12))));
    }
    return pick(c);
  }
  if (rule.recurrence === "yearly") {
    const a = toDate(anchor), z = toDate(cutoff);
    const k = Math.max(0, Math.floor((z.getUTCFullYear() - a.getUTCFullYear()) / n)), sel = days.length ? days : [a.getUTCMonth()];
    const c: string[] = [];
    for (const off of [0, 1]) for (const v of sel) if (v >= 0 && v <= 11) {
      const y = a.getUTCFullYear() + (k + off) * n;
      c.push(iso(new Date(Date.UTC(y, v, Math.min(a.getUTCDate(), lastDay(y, v)), 12))));
    }
    return pick(c);
  }
  return null;
}

/** Próximas datas previstas depois de `from`, até `to` (no máximo `limit`). */
export function projectOccurrences(anchor: string, rule: Rule, from: string, to: string, until?: string | null, limit = 60) {
  const out: string[] = [];
  let cur = from;
  while (out.length < limit) {
    const next = nextCycle(anchor, rule, cur);
    if (!next || next > to || (until && next > until)) break;
    out.push(next);
    cur = next;
  }
  return out;
}

const weekNames = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const monthNames = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " e " + xs[xs.length - 1]);

/** Texto curto: "Toda segunda e quarta", "Dias úteis", "A cada 2 semanas (sexta)". */
export function recurrenceSummary(rule: Rule): string {
  const n = rule.recurrence_interval || 1, d = [...rule.recurrence_days].sort((a, b) => a - b);
  if (rule.recurrence === "daily") return n === 1 ? "Todo dia" : `A cada ${n} dias`;
  if (rule.recurrence === "weekly") {
    if (n === 1 && d.join() === "1,2,3,4,5") return "Dias úteis (seg a sex)";
    const days = list(d.map((x) => weekNames[x]));
    return n === 1 ? (days ? `Toda ${days}` : "Toda semana") : `A cada ${n} semanas${days ? ` (${days})` : ""}`;
  }
  if (rule.recurrence === "monthly") {
    const days = d.length ? `dia ${list(d.map(String))}` : "";
    return n === 1 ? (days ? `Todo mês, ${days}` : "Todo mês") : `A cada ${n} meses${days ? `, ${days}` : ""}`;
  }
  if (rule.recurrence === "yearly") {
    const ms = list(d.map((x) => monthNames[x]));
    return n === 1 ? (ms ? `Todo ano (${ms})` : "Todo ano") : `A cada ${n} anos${ms ? ` (${ms})` : ""}`;
  }
  return "Não repete";
}

/** Atalhos de recorrência do formulário (gravam nos mesmos campos do banco). */
export const recurrencePresets: Record<string, { label: string; rule?: Rule }> = {
  none: { label: "Não repetir", rule: { recurrence: "none", recurrence_interval: 1, recurrence_days: [] } },
  daily: { label: "Todo dia", rule: { recurrence: "daily", recurrence_interval: 1, recurrence_days: [] } },
  weekdays: { label: "Dias úteis (seg a sex)", rule: { recurrence: "weekly", recurrence_interval: 1, recurrence_days: [1, 2, 3, 4, 5] } },
  weekly: { label: "Toda semana", rule: { recurrence: "weekly", recurrence_interval: 1, recurrence_days: [] } },
  biweekly: { label: "A cada 2 semanas", rule: { recurrence: "weekly", recurrence_interval: 2, recurrence_days: [] } },
  monthly: { label: "Todo mês", rule: { recurrence: "monthly", recurrence_interval: 1, recurrence_days: [] } },
  yearly: { label: "Todo ano", rule: { recurrence: "yearly", recurrence_interval: 1, recurrence_days: [] } },
  custom: { label: "Personalizado…" },
};

/** Qual atalho corresponde à regra atual (ou "custom"). */
export function presetOf(rule: Rule, startDate?: string): string {
  const d = [...rule.recurrence_days].sort((a, b) => a - b).join();
  const dow = startDate ? String(toDate(startDate).getUTCDay()) : "";
  const dom = startDate ? String(toDate(startDate).getUTCDate()) : "";
  if (rule.recurrence === "none") return "none";
  if (rule.recurrence === "daily" && rule.recurrence_interval === 1) return "daily";
  if (rule.recurrence === "weekly" && rule.recurrence_interval === 1 && d === "1,2,3,4,5") return "weekdays";
  if (rule.recurrence === "weekly" && rule.recurrence_interval === 1 && (d === "" || d === dow)) return "weekly";
  if (rule.recurrence === "weekly" && rule.recurrence_interval === 2 && (d === "" || d === dow)) return "biweekly";
  if (rule.recurrence === "monthly" && rule.recurrence_interval === 1 && (d === "" || d === dom)) return "monthly";
  if (rule.recurrence === "yearly" && rule.recurrence_interval === 1 && d === "") return "yearly";
  return "custom";
}

export const intervalUnit: Record<string, [string, string]> = {
  daily: ["dia", "dias"], weekly: ["semana", "semanas"], monthly: ["mês", "meses"], yearly: ["ano", "anos"],
};

// Data final e modo "no agendamento" dependem da migração tarefas_recorrencia_v2 no banco.
export const recurrenceV2 = false;
