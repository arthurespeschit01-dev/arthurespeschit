import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { requireRows, workspaceDb, workspaceError, type WorkspaceLead } from "@/lib/clientWorkspaces";
import { dateLabel, workspaceOperation, type TeamMember } from "@/lib/workspaceCommercial";
import { whatsappDigits, messageLabel, whatsappWindow, windowNotice } from "@/lib/workspaceCrm";
import WorkspaceMessageAsset from "./WorkspaceMessageAsset";

// Linha do tempo do lead no estilo Kommo/RD: conversa do WhatsApp, notas, tarefas e mudanças num só lugar,
// com caixa para responder no WhatsApp, anotar ou criar tarefa sem sair do lead.
type Item =
  | { kind: "msg"; at: string; id: string; direction: string; body: string; media_path: string | null; delivery_status: string | null; delivery_error: string | null }
  | { kind: "note"; at: string; id: string; body: string; author_id: string | null }
  | { kind: "task"; at: string; id: string; title: string; due_at: string | null; completed: boolean; assignee_user_id: string | null }
  | { kind: "change"; at: string; id: string; actor_id: string | null; lines: string[] };

export default function LeadTimeline({
  workspace,
  lead,
  members,
  readOnly,
  describeChange,
}: {
  workspace: string;
  lead: WorkspaceLead;
  members: TeamMember[];
  readOnly: boolean;
  describeChange: (before: Record<string, unknown>, after: Record<string, unknown>) => string[];
}) {
  const [mode, setMode] = useState<"msg" | "note" | "task">("msg"),
    [text, setText] = useState(""),
    [due, setDue] = useState(""),
    [assignee, setAssignee] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [request, setRequest] = useState(() => crypto.randomUUID());
  const phone = whatsappDigits(lead.phone || "");
  const who = (id: unknown) =>
    members.find((m) => m.user_id === id)?.display_name || members.find((m) => m.user_id === id)?.email || "Equipe";
  const status = useQuery({
    queryKey: ["workspace-whatsapp-status", workspace],
    queryFn: () => workspaceOperation<{ connected?: boolean; account_id?: string }>("whatsapp_status", { workspace_id: workspace }),
    staleTime: 60000,
  });
  const account = status.data?.connected ? status.data.account_id : null;
  const feed = useQuery({
    queryKey: ["workspace-lead-timeline", workspace, lead.id],
    refetchInterval: 5000,
    queryFn: async () => {
      const ok = /^[0-9]{10,15}$/.test(phone);
      const [m, n, t, h] = await Promise.all([
        workspaceDb
          .from("agency_workspace_messages")
          .select("id,direction,body,created_at,media_path,delivery_status,delivery_error")
          .eq("workspace_id", workspace)
          .or(`lead_id.eq.${lead.id}${ok ? `,phone.eq.${phone}` : ""}`)
          .order("created_at", { ascending: false })
          .limit(100),
        workspaceDb.from("agency_workspace_lead_notes").select("id,body,author_id,created_at").eq("workspace_id", workspace).eq("lead_id", lead.id).limit(200),
        workspaceDb.from("agency_workspace_tasks").select("id,title,due_at,completed,assignee_user_id,created_at").eq("workspace_id", workspace).eq("lead_id", lead.id).limit(200),
        workspaceDb.from("agency_workspace_crm_history").select("id,actor_id,before_data,after_data,created_at").eq("workspace_id", workspace).eq("lead_id", lead.id).order("created_at", { ascending: false }).limit(50),
      ]);
      for (const r of [m, n, t, h]) if (r.error) throw r.error;
      type Row = Record<string, unknown> & { id: string; created_at: string };
      const rows = (r: { data: unknown }) => (r.data || []) as Row[];
      const items = [
        ...rows(m).map((x) => ({ ...x, kind: "msg" as const, at: x.created_at })),
        ...rows(n).map((x) => ({ ...x, kind: "note" as const, at: x.created_at })),
        ...rows(t).map((x) => ({ ...x, kind: "task" as const, at: x.created_at })),
        ...(h.data as { id: string; actor_id: string | null; before_data: Record<string, unknown>; after_data: Record<string, unknown>; created_at: string }[])
          .map((x) => ({ kind: "change" as const, at: x.created_at, id: x.id, actor_id: x.actor_id, lines: describeChange(x.before_data || {}, x.after_data || {}) }))
          .filter((x) => x.lines.length),
      ];
      return (items as Item[]).sort((a, b) => a.at.localeCompare(b.at));
    },
  });
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      setText("");
      setDue("");
      setRequest(crypto.randomUUID());
      await feed.refetch();
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = () =>
    run(async () => {
      if (mode === "msg") {
        if (!account) throw Error("Conecte o WhatsApp para responder por aqui.");
        const r = await workspaceOperation<{ status: string; error?: string }>("send", {
          workspace_id: workspace,
          account_id: account,
          phone,
          text,
          request_id: request,
        });
        if (r.status === "failed") throw Error(r.error || "O WhatsApp não aceitou o envio.");
      } else if (mode === "note") {
        const r = await workspaceDb.from("agency_workspace_lead_notes").insert({ workspace_id: workspace, lead_id: lead.id, body: text.trim() });
        if (r.error) throw r.error;
      } else {
        const r = await workspaceDb.from("agency_workspace_tasks").insert({
          workspace_id: workspace,
          lead_id: lead.id,
          title: text.trim(),
          due_at: due ? new Date(due).toISOString() : null,
          assignee_user_id: assignee || null,
        });
        if (r.error) throw r.error;
      }
    });
  const tick = (s: string | null) => ({ sent: "✓", delivered: "✓✓", read: "✓✓ lida", failed: "⚠ não entregue" })[s || ""] || "";
  return (
    <div className="flex flex-col min-h-0 h-full border rounded-lg">
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-2 bg-muted/20" aria-live="polite">
        {feed.isPending && <p role="status">Carregando…</p>}
        {feed.error && <p role="alert">{workspaceError(feed.error)}</p>}
        {feed.data?.length === 0 && <p className="text-sm text-muted-foreground">Nada por aqui ainda. Mande uma mensagem ou anote algo.</p>}
        {feed.data?.map((i) =>
          i.kind === "msg" ? (
            <div key={"m" + i.id} className={`max-w-[85%] w-fit rounded-lg p-2 text-sm ${i.direction === "saida" ? "ml-auto bg-primary text-primary-foreground" : "bg-card border"}`}>
              {i.media_path && <WorkspaceMessageAsset workspace={workspace} path={i.media_path} />}
              {!(i.media_path && /^\[\w+\]$/.test(i.body)) && <p className="whitespace-pre-wrap break-words">{messageLabel(i.body)}</p>}
              <p className="text-[10px] opacity-80">
                {dateLabel(i.at)} {i.direction === "saida" && <span title={i.delivery_error || ""}>{tick(i.delivery_status)}</span>}
              </p>
              {i.delivery_status === "failed" && i.delivery_error && <p className="text-[11px] font-medium">{i.delivery_error}</p>}
            </div>
          ) : i.kind === "note" ? (
            <div key={"n" + i.id} className="rounded-lg p-2 text-sm bg-amber-100 text-amber-950 dark:bg-amber-900/40 dark:text-amber-50 border border-amber-300/60">
              <p className="text-[11px] font-semibold">Nota interna · {who(i.author_id)}</p>
              <p className="whitespace-pre-wrap break-words">{i.body}</p>
              <p className="text-[10px] opacity-70">{dateLabel(i.at)}</p>
            </div>
          ) : i.kind === "task" ? (
            <label key={"t" + i.id} className="flex gap-2 items-start rounded-lg p-2 text-sm bg-sky-100 text-sky-950 dark:bg-sky-900/40 dark:text-sky-50 border border-sky-300/60">
              <input
                type="checkbox"
                className="mt-1"
                disabled={readOnly || busy}
                checked={i.completed}
                onChange={(e) =>
                  void run(async () => {
                    const r = requireRows(
                      await workspaceDb.from("agency_workspace_tasks").update({ completed: e.target.checked }).eq("workspace_id", workspace).eq("id", i.id).select("id"),
                    );
                    if (r.error) throw r.error;
                  })
                }
              />
              <span className={i.completed ? "line-through opacity-70" : ""}>
                Tarefa: {i.title}
                <span className="block text-[11px] opacity-80">
                  {i.due_at ? `Prazo ${dateLabel(i.due_at)} · ` : ""}
                  {i.assignee_user_id ? who(i.assignee_user_id) : "Sem responsável"}
                </span>
              </span>
            </label>
          ) : (
            <p key={"c" + i.id} className="text-center text-[11px] text-muted-foreground">
              {dateLabel(i.at)} · {i.actor_id ? who(i.actor_id) : "Sistema"}: {i.lines.join(" · ")}
            </p>
          ),
        )}
      </div>
      {!readOnly && (
        <form
          className="border-t p-2 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim() && !busy) void submit();
          }}
        >
          <div className="flex gap-1" role="tablist" aria-label="O que fazer">
            {(
              [
                ["msg", "WhatsApp"],
                ["note", "Nota"],
                ["task", "Tarefa"],
              ] as const
            ).map(([k, label]) => (
              <Button key={k} type="button" size="sm" role="tab" aria-selected={mode === k} variant={mode === k ? "default" : "ghost"} onClick={() => setMode(k)}>
                {label}
              </Button>
            ))}
          </div>
          {mode === "task" ? (
            <div className="grid sm:grid-cols-[1fr_auto_auto] gap-2">
              <Input aria-label="Título da tarefa" placeholder="Ex.: Ligar amanhã às 10h" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />
              <Input aria-label="Prazo" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
              <select aria-label="Responsável" className="h-10 rounded-md border bg-background px-2 text-sm" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">Sem responsável</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.display_name || m.email}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <Textarea
              aria-label={mode === "msg" ? "Mensagem para o WhatsApp" : "Nota interna"}
              placeholder={mode === "msg" ? (phone ? "Escreva a mensagem para o WhatsApp do lead" : "Este lead não tem telefone") : "Nota interna (só a equipe vê)"}
              maxLength={4000}
              rows={2}
              value={text}
              disabled={mode === "msg" && !phone}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (text.trim() && !busy) void submit();
                }
              }}
            />
          )}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <div className="flex justify-between items-center gap-3">
            {mode === "msg" && phone ? (() => {
              const w = whatsappWindow([...(feed.data || [])].reverse().find((i) => i.kind === "msg" && i.direction !== "saida")?.at);
              return <p className={`text-[11px] ${w.open ? "text-muted-foreground" : "text-amber-400"}`}>{windowNotice(w)}</p>;
            })() : <span />}
            <Button type="submit" size="sm" disabled={busy || !text.trim() || (mode === "msg" && !phone)}>
              {busy ? "Enviando…" : mode === "msg" ? "Enviar no WhatsApp" : mode === "note" ? "Salvar nota" : "Criar tarefa"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
