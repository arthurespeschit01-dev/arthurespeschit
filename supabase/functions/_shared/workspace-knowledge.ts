import { extractText, getDocumentProxy } from "npm:unpdf@0.12.1";
import mammoth from "npm:mammoth@1.8.0";
// Transforma texto, arquivo ou site em texto puro para a base de conhecimento da IA.
const MAX = 200000;
const clean = (t: string) =>
  t.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX);

export function htmlToText(html: string) {
  return clean(
    html
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'"),
  );
}

// Só sites públicos: bloqueia endereços internos.
export function publicUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw Error("Endereço do site inválido.");
  }
  const h = u.hostname.toLowerCase();
  if (
    !["https:", "http:"].includes(u.protocol) ||
    h === "localhost" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    /^(\d+\.){3}\d+$/.test(h) ||
    h.includes(":")
  )
    throw Error("Use o endereço público do site (ex.: https://empresa.com.br).");
  return u.toString();
}

export async function siteText(url: string, request: typeof fetch = fetch) {
  const r = await request(publicUrl(url), {
    redirect: "follow",
    signal: AbortSignal.timeout(15000),
    headers: { "User-Agent": "CentralDoGestor/1.0 (+https://www.centraldogestor.site)" },
  });
  if (!r.ok) throw Error(`O site não abriu (${r.status}).`);
  const text = htmlToText((await r.text()).slice(0, 2_000_000));
  if (text.length < 30) throw Error("Não encontrei texto nesse site.");
  return text;
}

export async function fileText(name: string, base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  if (bytes.length > 10 * 1024 * 1024) throw Error("Arquivo maior que 10 MB.");
  const ext = name.toLowerCase().split(".").pop() || "";
  let text = "";
  if (["txt", "md", "csv", "json"].includes(ext)) text = new TextDecoder().decode(bytes);
  else if (ext === "pdf") {
    const pdf = await getDocumentProxy(bytes);
    const r = await extractText(pdf, { mergePages: true });
    text = Array.isArray(r.text) ? r.text.join("\n") : r.text;
  } else if (ext === "docx") {
    text = (await mammoth.extractRawText({ buffer: bytes })).value;
  } else throw Error("Envie PDF, DOCX, TXT, MD ou CSV.");
  text = clean(text);
  if (text.length < 30) throw Error("Não encontrei texto nesse arquivo (se for imagem escaneada, cole o texto).");
  return text;
}
