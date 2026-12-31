import type { WorkspaceLead, WorkspaceStage } from "@/lib/clientWorkspaces";

// Mesma regra de agency_private.contact_key: no Brasil, DDD + 8 últimos dígitos (com ou sem o 9 é o mesmo contato).
export function contactKey(phone: string | null | undefined) {
  const raw = phone || "";
  if (/@(g\.us|lid)$/.test(raw)) return raw;
  const d = raw.replace(/\D/g, "");
  if (!d) return "";
  return /^55[0-9]{10,11}$/.test(d) ? d.slice(2, 4) + d.slice(-8) : d;
}
// Telefone digitado sem o 55 (10 ou 11 dígitos) vira número de WhatsApp com DDI.
export const whatsappDigits = (phone: string) => {
  const d = (phone || "").replace(/\D/g, "");
  return d.length === 10 || d.length === 11 ? "55" + d : d;
};
export const sourceLabels: Record<string, string> = {
  form: "Formulário",
  appointment: "Agendamento",
  whatsapp: "WhatsApp",
  manual: "Manual",
  meta: "Meta Ads",
  import: "Importação",
};
export function relativeTime(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return "";
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60000));
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  if (min < 1440) return `há ${Math.floor(min / 60)}h`;
  return `há ${Math.floor(min / 1440)} d`;
}
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("");
export interface LeadFilter {
  search?: string;
  source?: string;
  tag?: string;
  assignee?: string;
  mine?: string | null;
}
export function filterLeads(leads: WorkspaceLead[], f: LeadFilter) {
  const q = (f.search || "").toLocaleLowerCase();
  return leads.filter(
    (l) =>
      (!q || `${l.name} ${l.phone} ${l.email}`.toLocaleLowerCase().includes(q)) &&
      (!f.source || (l.source_type || "manual") === f.source) &&
      (!f.tag || !!l.tags?.includes(f.tag)) &&
      (!f.assignee || l.assignee_user_id === f.assignee) &&
      (!f.mine || l.assignee_user_id === f.mine),
  );
}
// Números do topo do dashboard: novos no período (por origem) e situação atual da pipeline.
export function leadSummary(leads: WorkspaceLead[], stages: WorkspaceStage[], from: number) {
  const kind = (l: WorkspaceLead) => stages.find((s) => s.id === l.stage_id)?.kind || "open";
  const fresh = leads.filter((l) => Date.parse(l.created_at) >= from);
  const bySource: Record<string, number> = {};
  fresh.forEach((l) => {
    const k = l.source_type || "manual";
    bySource[k] = (bySource[k] || 0) + 1;
  });
  const sum = (k: string) =>
    leads.filter((l) => kind(l) === k).reduce((s, l) => s + Number(l.value || 0), 0);
  return {
    fresh: fresh.length,
    bySource,
    open: leads.filter((l) => kind(l) === "open").length,
    won: leads.filter((l) => kind(l) === "won").length,
    lost: leads.filter((l) => kind(l) === "lost").length,
    openValue: sum("open"),
    wonValue: sum("won"),
  };
}

// Marcadores que o webhook grava no lugar de mídia viram texto legível.
const placeholders: Record<string, string> = {
  "[anexo]": "Anexo", "[audio]": "Áudio", "[image]": "Imagem", "[imagem]": "Imagem", "[video]": "Vídeo",
  "[document]": "Documento", "[documento]": "Documento", "[sticker]": "Figurinha",
  "[unsupported]": "Mensagem não suportada", "[location]": "Localização", "[contacts]": "Contato",
};
export const messageLabel = (body: string) => placeholders[body] || body;

// Etapa com a cor padrão de fábrica ganha uma cor própria só na tela; cor escolhida pelo usuário é respeitada.
const stagePalette = ["#8b5cf6", "#3b82f6", "#06b6d4", "#f59e0b", "#ec4899", "#14b8a6"];
export const stageColor = (s: { color: string; kind?: string | null }, index: number) =>
  s.color.toLowerCase() !== "#8b5cf6"
    ? s.color
    : s.kind === "won"
      ? "#22c55e"
      : s.kind === "lost"
        ? "#ef4444"
        : stagePalette[index % stagePalette.length];

// Janela de atendimento do WhatsApp oficial: mensagem livre só até 24h depois da última mensagem do contato.
export const whatsappWindow = (lastInbound: string | null | undefined, now = Date.now()) => {
  if (!lastInbound) return { open: false, hoursLeft: 0 };
  const left = new Date(lastInbound).getTime() + 24 * 3600e3 - now;
  return { open: left > 0, hoursLeft: Math.max(0, Math.ceil(left / 3600e3)) };
};
export const windowNotice = (w: { open: boolean; hoursLeft: number }) =>
  w.open
    ? `Janela do WhatsApp aberta · fecha em ${w.hoursLeft}h`
    : "Mais de 24h sem mensagem do contato: o WhatsApp só entrega modelo aprovado. Peça para ele responder primeiro.";
