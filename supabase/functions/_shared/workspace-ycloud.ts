// WhatsApp oficial via YCloud (parceiro oficial da Meta). O número é conectado no painel da YCloud
// (cadastro incorporado deles); a Central só guarda a chave da API e o número.
// Conexão: instance_id = número só com dígitos, token = chave da API, waba_id, ycloud_secret = segredo do webhook.
import { cloudMessage, cloudWithinWindow } from "./workspace-cloud.ts";
import { whatsappPhone } from "./agency-whatsapp.ts";

const API = "https://api.ycloud.com/v2/";
const ONLINE = ["CONNECTED", "FLAGGED", "WARNED", "RATE_LIMITED"];

async function ycloud(key: string, path: string, method = "GET", body?: unknown, request: typeof fetch = fetch) {
  const r = await request(API + path, {
    method,
    headers: { "X-API-Key": key, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw Object.assign(Error("A YCloud recusou a chave da API."), { explicit: true });
  if (!r.ok) throw Object.assign(Error(data?.error?.message ? `YCloud: ${String(data.error.message).slice(0, 200)}` : "A YCloud não confirmou a operação."), { explicit: r.status < 500 });
  return data;
}

// Celular do Brasil pode vir com ou sem o 9 extra (WhatsApp guarda números antigos sem ele).
export const sameBrPhone = (a: string, b: string) => {
  const strip = (d: string) => (d.length === 13 && d.startsWith("55") && d[4] === "9" ? d.slice(0, 4) + d.slice(5) : d);
  return a === b || strip(a) === strip(b);
};
export async function ycloudNumber(key: string, phone: string, request: typeof fetch = fetch) {
  const digits = whatsappPhone(phone); // aceita sem o 55
  for (let page = 1; page <= 5; page++) {
    const data = await ycloud(key, `whatsapp/phoneNumbers?limit=100&page=${page}`, "GET", undefined, request);
    const items: any[] = data.items || [];
    const found = items.find((n) => sameBrPhone(String(n.phoneNumber || "").replace(/\D/g, ""), digits));
    if (found) return found;
    if (items.length < 100) break;
  }
  return null;
}
// Finais dos números que a chave enxerga, para a mensagem de erro.
export async function ycloudNumberEnds(key: string, request: typeof fetch = fetch) {
  const data = await ycloud(key, "whatsapp/phoneNumbers?limit=100&page=1", "GET", undefined, request);
  return ((data.items || []) as any[]).map((n) => String(n.phoneNumber || "").slice(-4));
}

// Mesmo contrato do provider() da W-API: "instance/fetch-instance" e os envios "message/send-*".
export async function ycloudProvider(db: any, c: any, path: string, body?: any, request: typeof fetch = fetch) {
  if (path === "instance/fetch-instance") {
    const n = await ycloudNumber(c.token, c.instance_id, request);
    return { connected: !!c.enabled && !!n && ONLINE.includes(n.status), connectedPhone: n?.phoneNumber, status: n?.status };
  }
  let payload: any;
  try {
    payload = cloudMessage(path, body);
  } catch (e) {
    (e as any).explicit = true;
    throw e;
  }
  await cloudWithinWindow(db, c, payload.to);
  const { messaging_product: _, to, ...rest } = payload;
  const data = await ycloud(c.token, "whatsapp/messages/sendDirectly", "POST", { ...rest, from: "+" + c.instance_id, to: "+" + to }, request);
  return { messageId: data.wamid || data.id };
}

export async function ycloudSignatureOk(raw: string, header: string, secret: string) {
  const t = /(?:^|,)\s*t=(\d+)/.exec(header)?.[1], s = /(?:^|,)\s*s=([a-f0-9]{64})/.exec(header)?.[1];
  if (!t || !s || !secret || Math.abs(Date.now() / 1000 - Number(t)) > 600) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${raw}`)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= hex.charCodeAt(i) ^ s.charCodeAt(i);
  return diff === 0;
}

// Converte o evento da YCloud no mesmo formato que a W-API e a API oficial entregam ao ingest.
export function ycloudEvents(payload: any, c: any) {
  const inbound = payload?.type === "whatsapp.inbound_message.received";
  // smb.message.echoes = mensagem enviada pelo app WhatsApp Business no celular (coexistência)
  const echo = payload?.type === "whatsapp.echo_message.created" || payload?.type === "whatsapp.smb.message.echoes";
  const m = inbound ? payload.whatsappInboundMessage : echo ? payload.whatsappMessage || payload.whatsappEchoMessage : null;
  if (!m) return [];
  const business = String(inbound ? m.to : m.from).replace(/\D/g, "");
  const phone = String(inbound ? m.from : m.to).replace(/\D/g, "");
  const id = String(m.wamid || m.id || "");
  if (!sameBrPhone(business, String(c.instance_id || "")) || !/^[0-9]{10,15}$/.test(phone) || !id || id.length > 500) return [];
  const stamp = Date.parse(m.sendTime || m.createTime || payload.createTime || "");
  const type = String(m.type || ""), content = m[type] || {};
  const ref = m.referral;
  return [{
    providerId: id,
    phone,
    body: String(m.text?.body || content.caption || m.button?.text || m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || `[${type || "mensagem"}]`).slice(0, 10000),
    direction: inbound ? "entrada" : "saida",
    isGroup: false,
    kind: ({ image: "imagem", audio: "audio", video: "video", document: "documento" } as Record<string, string>)[type] || "texto",
    // link da mídia (baixado depois e guardado no storage); a YCloud exige a chave para baixar
    mediaLink: /^https:\/\//.test(String(content.link || "")) ? String(content.link) : "",
    mediaMime: String(content.mime_type || ""),
    fileName: String(content.filename || ""),
    // eco (saída) não traz o nome do contato: vazio para não trocar o nome salvo pelo número
    contactName: inbound ? String(m.customerProfile?.name || "") : "",
    createdAt: new Date(Number.isFinite(stamp) && stamp <= Date.now() + 300000 ? stamp : Date.now()).toISOString(),
    attribution: ref
      ? {
          utm_source: "meta",
          ...(ref.ctwa_clid ? { ctwa_clid: String(ref.ctwa_clid).slice(0, 500) } : {}),
          ...(ref.source_id ? { meta_ad_id: String(ref.source_id).slice(0, 160) } : {}),
          ...(String(ref.source_url || "").startsWith("https://") ? { source_url: String(ref.source_url).slice(0, 2000) } : {}),
        }
      : {},
  }];
}

// Confere chave e número na YCloud e registra o webhook desta subconta. Devolve o segredo de assinatura.
export async function ycloudConnect(key: string, phone: string, webhookUrl: string, request: typeof fetch = fetch) {
  const n = await ycloudNumber(key, phone, request);
  if (!n) throw Object.assign(Error("Esse número não está na sua conta YCloud. Conecte o número no painel da YCloud primeiro."), { explicit: true });
  // Apaga webhooks antigos da Central com a mesma URL: cada tentativa de salvar criava um novo.
  const old = await ycloud(key, "webhookEndpoints?limit=100&page=1", "GET", undefined, request).catch(() => ({}));
  for (const h of ((old as any).items || []) as any[])
    if (h.url === webhookUrl && h.id) await ycloud(key, `webhookEndpoints/${h.id}`, "DELETE", undefined, request).catch(() => null);
  const hook = await ycloud(key, "webhookEndpoints", "POST", {
    url: webhookUrl,
    enabledEvents: ["whatsapp.inbound_message.received", "whatsapp.echo_message.created", "whatsapp.smb.message.echoes", "whatsapp.message.updated"],
    description: "Central do Gestor",
  }, request);
  if (!hook?.secret) throw Error("A YCloud não devolveu o segredo do webhook.");
  return { wabaId: String(n.wabaId || ""), status: String(n.status || ""), secret: String(hook.secret) };
}

// Baixa a mídia da mensagem da YCloud. Só manda a chave para o domínio da própria YCloud.
export async function ycloudMedia(key: string, link: string, request: typeof fetch = fetch) {
  const url = new URL(link);
  if (url.protocol !== "https:") return null;
  const r = await request(link, url.hostname.endsWith("ycloud.com") ? { headers: { "X-API-Key": key } } : {});
  if (!r.ok) return null;
  const blob = await r.blob();
  return blob.size > 0 && blob.size <= 16777216 ? blob : null;
}

// Status de entrega (whatsapp.message.updated): o envio é aceito na hora e só depois a Meta diz se entregou ou falhou.
const REASONS: Record<string, string> = {
  "131047": "Passou de 24h desde a última mensagem do contato. Ele precisa mandar mensagem antes (ou use um modelo aprovado).",
  "131026": "Este número não recebe mensagens do WhatsApp.",
  "130497": "A Meta está bloqueando envios desta conta do WhatsApp Business para este país. Resolva na Meta/YCloud (país e verificação da empresa).",
  "131053": "O WhatsApp não aceitou o formato do arquivo.",
  "131051": "Tipo de mensagem não aceito pelo WhatsApp.",
  "131049": "O WhatsApp limitou o envio para este contato. Tente mais tarde.",
};
export function ycloudStatus(payload: any) {
  if (payload?.type !== "whatsapp.message.updated") return null;
  const m = payload.whatsappMessage || {};
  const status = String(m.status || "");
  if (!m.wamid || !["sent", "delivered", "read", "failed"].includes(status)) return null;
  const code = String(m.errorCode || "");
  return {
    wamid: String(m.wamid),
    status,
    error: status === "failed" ? (REASONS[code] || String(m.errorMessage || "Não entregue.")).slice(0, 300) : null,
  };
}
