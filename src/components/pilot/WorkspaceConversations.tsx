import WorkspaceMessageAsset from "./WorkspaceMessageAsset";
import AudioRecorder from "@/components/AudioRecorder";
import { needsMp3, toMp3 } from "@/lib/audioMp3";
import { useAuth } from "@/contexts/AuthContext";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Paperclip } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import {
  requireRows,
  workspaceDb,
  workspaceError,
  type WorkspaceLead,
  type WorkspacePipeline,
  type WorkspaceStage,
} from "@/lib/clientWorkspaces";
import { contactKey, initials, messageLabel, whatsappWindow, windowNotice } from "@/lib/workspaceCrm";
// Avatar com as iniciais (a API oficial do WhatsApp não entrega foto de perfil), cor fixa por contato.
const COLORS = ["bg-violet-600", "bg-sky-600", "bg-emerald-600", "bg-amber-600", "bg-rose-600", "bg-indigo-600", "bg-teal-600", "bg-fuchsia-600"];
function Avatar({ name, seed, size = "h-10 w-10 text-sm" }: { name: string; seed: string; size?: string }) {
  const color = COLORS[[...seed].reduce((n, ch) => n + ch.charCodeAt(0), 0) % COLORS.length];
  return (
    <span aria-hidden className={`${size} ${color} shrink-0 rounded-full text-white font-semibold flex items-center justify-center`}>
      {/^[0-9+]/.test(name) ? "#" : initials(name) || "#"}
    </span>
  );
}
import { workspaceOperation, dateLabel } from "@/lib/workspaceCommercial";
interface Message {
  id: string;
  phone: string;
  contact_name: string | null;
  is_group: boolean;
  sender_name: string | null;
  direction: string;
  body: string;
  created_at: string;
  kind: string;
  media_path?: string | null;
  delivery_status?: string | null;
  delivery_error?: string | null;
}
// Nome salvo igual ao telefone não é nome (eco do WhatsApp gravava o número).
const nameOf = (m: Message) =>
  m.contact_name && m.contact_name.replace(/\D/g, "") !== m.phone.replace(/\D/g, "")
    ? m.contact_name
    : "";
export default function WorkspaceConversations({
  workspace,
  write,
  leads = [],
  pipelines = [],
  stages = [],
  crmWrite = false,
  base = "",
}: {
  workspace: string;
  write: boolean;
  leads?: WorkspaceLead[];
  pipelines?: WorkspacePipeline[];
  stages?: WorkspaceStage[];
  crmWrite?: boolean;
  base?: string;
}) {
  const { user } = useAuth();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const [phone, setPhone] = useState(() => (params.get("phone") || "").replace(/\D/g, "")),
    [crmBusy, setCrmBusy] = useState(false),
    [search, setSearch] = useState(""),
    [text, setText] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [file, setFile] = useState<File | null>(null),
    [request, setRequest] = useState(() => crypto.randomUUID());
  const status = useQuery({
    queryKey: ["workspace-whatsapp-status", user?.id, workspace],
    queryFn: () =>
      workspaceOperation<{
        connected: boolean;
        account_id: string | null;
        phone: string | null;
      }>("whatsapp_status", { workspace_id: workspace }),
    refetchInterval: 30000,
    refetchOnMount: "always",
    retry: false,
  });
  const account = status.data?.connected ? status.data.account_id : null;
  const q = useQuery({
    queryKey: ["workspace-conversations", user?.id, workspace, account],
    queryFn: async () => {
      const r = await workspaceDb
        .from("agency_workspace_messages")
        .select("*")
        .eq("workspace_id", workspace)
        .eq("account_id", account!)
        .order("created_at", { ascending: false })
        .limit(1000);
      if (r.error) throw r.error;
      return r.data as Message[];
    },
    enabled: !!account,
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  });
  const ai = useQuery({
    queryKey: ["workspace-ai-thread", user?.id, workspace, phone],
    queryFn: async () => {
      const r = await workspaceDb
        .from("agency_workspace_ai_threads")
        .select("lead_id,status,summary,error")
        .eq("workspace_id", workspace)
        .eq("phone", phone)
        .maybeSingle();
      if (r.error) throw r.error;
      return r.data as {
        lead_id: string;
        status: string;
        summary: string | null;
        error: string | null;
      } | null;
    },
    enabled: !!phone,
    refetchInterval: 5000,
  });
  const aiLabel: Record<string, string> = {
    active: "IA atendendo",
    human: "Equipe atendendo",
    qualified: "IA: qualificado",
    disqualified: "IA: desqualificado",
    handoff: "IA passou para a equipe",
    limit: "IA passou para a equipe",
    error: "IA com erro",
  };
  const aiAct = async (fn: "agency_workspace_ai_resume" | "agency_workspace_ai_pause") => {
    if (!ai.data) return;
    const r = await workspaceDb.rpc(fn, {
      p_workspace: workspace,
      p_lead: ai.data.lead_id,
    });
    if (r.error) setError(r.error.message);
    await ai.refetch();
  };
  // Agrupa pela chave do contato: o mesmo número com e sem o 9 é uma conversa só.
  const all = q.data || [],
    groups = new Map<string, Message>();
  all.forEach((m) => {
    const k = contactKey(m.phone);
    if (!groups.has(k)) groups.set(k, m);
  });
  const key = contactKey(phone);
  const messages = all
    .filter((m) => contactKey(m.phone) === key)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const nameFor = (k: string) =>
    all.map(nameOf).find((n, i) => n && contactKey(all[i].phone) === k) || "";
  // Envia para o número que o WhatsApp usa de fato (o da última mensagem).
  const target = groups.get(key)?.phone || phone;
  const lead = key && !groups.get(key)?.is_group
    ? leads.find((l) => contactKey(l.phone) === key)
    : undefined;
  const title = nameFor(key) || lead?.name || phone;
  const win = whatsappWindow([...messages].reverse().find((m) => m.direction !== "saida")?.created_at);
  const refreshCrm = () =>
    client.invalidateQueries({ queryKey: ["pilot-client-workspaces", user?.id] });
  const crm = async (fn: () => Promise<{ error: unknown }>) => {
    setCrmBusy(true);
    setError("");
    try {
      const r = await fn();
      if (r.error) throw r.error;
      await refreshCrm();
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      setCrmBusy(false);
    }
  };
  const entry =
    pipelines.find((p) => p.is_default) || pipelines[0];
  const entryStage = stages
    .filter((s) => s.pipeline_id === entry?.id)
    .sort((a, b) => a.position - b.position)[0];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap justify-end gap-3">
        <p className="text-sm text-muted-foreground">
          {status.data?.connected
            ? `Conectado · ${status.data.phone}`
            : "WhatsApp desconectado"}
        </p>
      </div>
      {status.error && <p role="alert">{status.error.message}</p>}
      {!account ? (
        <p className="border rounded-xl p-5 text-sm text-muted-foreground">
          Conecte a instância própria desta empresa em Configurações →
          Integrações para receber e enviar mensagens.
        </p>
      ) : (
        <div className="border rounded-xl overflow-hidden grid md:grid-cols-[340px_minmax(0,1fr)] h-[calc(100dvh-11rem)] min-h-[480px] bg-card">
          <aside
            className={`border-r min-w-0 flex-col min-h-0 ${phone ? "hidden md:flex" : "flex"}`}
          >
            <div className="p-3 space-y-2 border-b">
              <Input
                placeholder="Buscar ou digitar um número"
                aria-label="Buscar conversa"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {write && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const p = search.replace(/\D/g, "");
                    if (p.length >= 10) {
                      setPhone(p.length <= 11 ? `55${p}` : p);
                      setSearch("");
                      setText("");
                      setFile(null);
                      setRequest(crypto.randomUUID());
                    } else setError("Digite na busca o WhatsApp com DDD para iniciar a conversa.");
                  }}
                >
                  Nova conversa
                </Button>
              )}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto">
              {[...groups.values()]
                .filter((m) =>
                  `${nameFor(contactKey(m.phone))} ${m.phone}`
                    .toLowerCase()
                    .includes(search.toLowerCase()),
                )
                .map((m) => (
                  <button
                    key={contactKey(m.phone)}
                    onClick={() => {
                      setPhone(m.phone);
                      setText("");
                      setError("");
                      setRequest(crypto.randomUUID());
                    }}
                    className={`w-full text-left px-3 py-3 border-b hover:bg-muted flex gap-3 items-center ${key === contactKey(m.phone) ? "bg-primary/10" : ""}`}
                  >
                    {(() => {
                      const name =
                        nameFor(contactKey(m.phone)) ||
                        leads.find((l) => contactKey(l.phone) === contactKey(m.phone))?.name ||
                        m.phone;
                      return (
                        <>
                          <Avatar name={name} seed={contactKey(m.phone)} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline gap-2">
                              <span className="font-semibold text-sm truncate flex-1">
                                {name}
                                {m.is_group ? " · Grupo" : ""}
                              </span>
                              <span className="text-[10px] text-muted-foreground shrink-0">
                                {dateLabel(m.created_at)}
                              </span>
                            </span>
                            <span className="block text-xs text-muted-foreground truncate mt-0.5">
                              {m.direction === "saida" ? "Você: " : ""}
                              {messageLabel(m.body)}
                            </span>
                          </span>
                        </>
                      );
                    })()}
                  </button>
                ))}
              {!groups.size && (
                <p className="p-4 text-sm text-muted-foreground">
                  As novas mensagens aparecerão automaticamente após a ativação.
                </p>
              )}
            </div>
          </aside>
          <section
            className={`flex flex-col min-w-0 min-h-0 ${!phone ? "hidden md:flex" : ""}`}
          >
            <header className="p-3 border-b flex flex-wrap gap-3 items-center">
              <Button
                className="md:hidden"
                size="sm"
                variant="outline"
                onClick={() => setPhone("")}
              >
                Voltar
              </Button>
              {phone && title && <Avatar name={title} seed={key || phone} size="h-8 w-8 text-xs" />}
              <h3 className="text-sm font-semibold break-all">
                {title || "Selecione uma conversa"}
              </h3>
              {phone && lead && (
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Etapa do lead"
                    className="h-8 rounded-md border bg-background px-2 text-xs"
                    value={lead.stage_id}
                    disabled={!crmWrite || crmBusy}
                    onChange={(e) =>
                      void crm(async () =>
                        requireRows(
                          await workspaceDb
                            .from("agency_workspace_leads")
                            .update({ stage_id: e.target.value })
                            .eq("id", lead.id)
                            .eq("workspace_id", workspace)
                            .select("id"),
                        ),
                      )
                    }
                  >
                    {stages
                      .filter((s) => s.pipeline_id === lead.pipeline_id)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                  <Link className="text-xs text-primary underline" to={`${base}/crm?lead=${lead.id}`}>
                    Abrir lead
                  </Link>
                </div>
              )}
              {phone && !lead && !groups.get(key)?.is_group && crmWrite && entryStage && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={crmBusy}
                  onClick={() =>
                    void crm(async () =>
                      await workspaceDb.from("agency_workspace_leads").insert({
                        workspace_id: workspace,
                        pipeline_id: entry!.id,
                        stage_id: entryStage.id,
                        name: (nameFor(key) || target).slice(0, 160),
                        phone: target,
                        source_type: "manual",
                      }),
                    )
                  }
                >
                  Adicionar ao CRM
                </Button>
              )}
              {ai.data && (
                <div className="ml-auto flex items-center gap-2">
                  <span
                    className="text-xs rounded-full border px-2 py-0.5"
                    title={ai.data.error || ai.data.summary || ""}
                  >
                    {aiLabel[ai.data.status] || ai.data.status}
                  </span>
                  {write &&
                    (ai.data.status === "active" ? (
                      <Button size="sm" variant="outline" onClick={() => void aiAct("agency_workspace_ai_pause")}>
                        Pausar IA
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => void aiAct("agency_workspace_ai_resume")}>
                        Devolver para IA
                      </Button>
                    ))}
                </div>
              )}
            </header>
            <div className="flex-1 min-h-0 overflow-y-auto bg-muted/20 px-6 py-4 space-y-2">
              {messages.map((m) => (
                <article
                  key={m.id}
                  className={`max-w-[70%] w-fit rounded-lg px-3 py-2 text-sm ${m.direction === "saida" ? "ml-auto bg-primary text-primary-foreground" : "bg-card border"}`}
                >
                  {m.is_group && m.sender_name && (
                    <p className="font-semibold text-xs mb-1">
                      {m.sender_name}
                    </p>
                  )}
                  {m.media_path && (
                    <WorkspaceMessageAsset
                      workspace={workspace}
                      path={m.media_path}
                    />
                  )}
                  {!(m.media_path && /^\[(anexo|audio|imagem|video|documento|image|document)\]$/.test(m.body)) && (
                    <p className="whitespace-pre-wrap break-words">{messageLabel(m.body)}</p>
                  )}
                  <p className="text-[10px] opacity-80 mt-1">
                    {dateLabel(m.created_at)}
                    {m.direction === "saida" && m.delivery_status && (
                      <span className="ml-1" title={m.delivery_error || m.delivery_status}>
                        {{ sent: "✓", delivered: "✓✓", read: "✓✓ lida", failed: "⚠ não entregue" }[m.delivery_status] || ""}
                      </span>
                    )}
                  </p>
                  {m.delivery_status === "failed" && m.delivery_error && (
                    <p className="text-[11px] mt-1 font-medium">{m.delivery_error}</p>
                  )}
                </article>
              ))}
            </div>
            {phone && (
              <form
                className="border-t p-3 space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setBusy(true);
                  setError("");
                  void (async () => {
                    let media_path: string | undefined;
                    if (file) {
                      const file2 = needsMp3(file.type) ? await toMp3(file) : file;
                      const up = await workspaceOperation<{ path: string; token: string }>(
                        "asset_upload",
                        { workspace_id: workspace, name: file2.name, size: file2.size },
                      );
                      const r = await workspaceDb.storage
                        .from("workspace-automation-assets")
                        .uploadToSignedUrl(up.path, up.token, file2, {
                          contentType: file2.type || "application/octet-stream",
                        });
                      if (r.error) throw r.error;
                      media_path = up.path;
                    }
                    return workspaceOperation<{ status: string; error?: string }>(
                      "send",
                      {
                        workspace_id: workspace,
                        account_id: account,
                        phone: target,
                        text,
                        media_path,
                        request_id: request,
                      },
                    );
                  })()
                    .then((r) => {
                      if (r.status === "failed" || r.status === "uncertain")
                        throw Error(r.error || "Envio não confirmado.");
                      setText("");
                      setFile(null);
                      setRequest(crypto.randomUUID());
                      void client.invalidateQueries({
                        queryKey: [
                          "workspace-conversations",
                          user?.id,
                          workspace,
                        ],
                      });
                    })
                    .catch((e) => setError(e.message))
                    .finally(() => setBusy(false));
                }}
              >
                {!groups.get(key)?.is_group && (
                  <p className={`text-[11px] ${win.open ? "text-muted-foreground" : "text-amber-400"}`}>{windowNotice(win)}</p>
                )}
                <div className="flex gap-2">
                  <Input
                    aria-label="Escrever mensagem"
                    placeholder="Escreva uma mensagem"
                    disabled={!write || busy}
                    maxLength={4000}
                    value={text}
                    onChange={(e) => {
                      setText(e.target.value);
                      setRequest(crypto.randomUUID());
                    }}
                  />
                  <label className="inline-flex items-center px-2 text-muted-foreground hover:text-foreground cursor-pointer" title="Anexar arquivo">
                    <Paperclip className="h-4 w-4" />
                    <input
                      type="file"
                      className="sr-only"
                      aria-label="Anexar arquivo"
                      accept="image/*,audio/*,video/*,application/pdf"
                      disabled={!write || busy}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (!f) return;
                        if (f.size > 16 * 1024 * 1024) return setError("Selecione um arquivo de até 16 MB.");
                        setFile(f);
                        setRequest(crypto.randomUUID());
                      }}
                    />
                  </label>
                  <AudioRecorder
                    disabled={!write || busy}
                    onError={setError}
                    onFile={(f) => {
                      setFile(f);
                      setRequest(crypto.randomUUID());
                    }}
                  />
                  <Button
                    type="submit"
                    disabled={!write || busy || (!text.trim() && !file)}
                  >
                    {busy ? "Enviando…" : "Enviar"}
                  </Button>
                </div>
                {file && (
                  <p className="text-xs flex items-center gap-2">
                    Anexo: {file.name}
                    <button type="button" className="underline" onClick={() => setFile(null)}>
                      remover
                    </button>
                  </p>
                )}
                {error && (
                  <p role="alert" className="text-xs text-destructive">
                    {error}
                  </p>
                )}
              </form>
            )}
          </section>
        </div>
      )}
      {q.error && <p role="alert">Não foi possível carregar as conversas.</p>}
    </div>
  );
}
