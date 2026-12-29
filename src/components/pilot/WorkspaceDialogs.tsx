import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { ArrowUp, ArrowDown, Plus, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { contactKey, whatsappDigits } from "@/lib/workspaceCrm";
import { dateLabel, type TeamMember } from "@/lib/workspaceCommercial";
import {
  money,
  requireRows,
  workspaceDb,
  workspaceError,
  type ClientWorkspace,
  type WorkspaceLead,
  type WorkspacePipeline,
  type WorkspaceStage,
} from "@/lib/clientWorkspaces";
interface Base {
  onClose: () => void;
  onSaved: () => void;
}
export function WorkspaceDialog({
  workspace,
  onClose,
  onSaved,
  onCreated,
}: { workspace?: ClientWorkspace; onCreated?: (id: string) => void } & Base) {
  const [name, setName] = useState(workspace?.name || ""),
    [description, setDescription] = useState(workspace?.description || ""),
    [clientId, setClientId] = useState(workspace?.client_id || ""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  // Clientes da agência (só o dono enxerga; para convidados a lista vem vazia)
  const clients = useQuery({
    queryKey: ["workspace-dialog-clients"],
    queryFn: async () => {
      const r = await workspaceDb.from("clients").select("id,name").order("name");
      return r.error ? [] : ((r.data || []) as { id: string; name: string }[]);
    },
    enabled: workspace?.account_kind !== "agency",
  });
  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {workspace ? "Editar subconta" : "Nova subconta de cliente"}
          </DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              if (workspace) {
                const { error } = await workspaceDb
                  .from("agency_client_workspaces")
                  .update({
                    name: name.trim(),
                    description: description.trim(),
                    ...(clients.data?.length ? { client_id: clientId || null } : {}),
                  })
                  .eq("id", workspace.id);
                if (error) throw error;
              } else {
                const { data, error } = await workspaceDb.rpc(
                  "agency_workspace_create",
                  { p_name: name.trim(), p_description: description.trim() },
                );
                if (error) throw error;
                if (clientId) {
                  const link = await workspaceDb
                    .from("agency_client_workspaces")
                    .update({ client_id: clientId })
                    .eq("id", data);
                  if (link.error) throw link.error;
                }
                onCreated?.(data);
              }
              onSaved();
              onClose();
            } catch (e) {
              setError(workspaceError(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div>
            <Label htmlFor="workspace-name">Nome da empresa</Label>
            <Input
              id="workspace-name"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="workspace-description">Descrição</Label>
            <Textarea
              id="workspace-description"
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {!!clients.data?.length && (
            <div>
              <Label htmlFor="workspace-client">Cliente da agência</Label>
              <select
                id="workspace-client"
                className="w-full h-10 rounded-md border bg-background px-3 text-sm"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              >
                <option value="">Sem vínculo</option>
                {clients.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            A subconta começa com CRM vazio e uma pipeline configurável. Os
            dados da agência não são copiados.
          </p>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy || !name.trim()}>
            {busy
              ? "Salvando…"
              : workspace
                ? "Salvar alterações"
                : "Criar subconta"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
// Move o lead para a etapa de Ganho/Perdido da pipeline dele. Perdido pede o motivo (attributes.lost_reason).
export async function closeLead(
  lead: WorkspaceLead,
  stages: WorkspaceStage[],
  kind: "won" | "lost",
) {
  const stage = stages.find(
    (s) => s.pipeline_id === lead.pipeline_id && s.kind === kind,
  );
  if (!stage)
    throw Error(
      `Crie uma etapa de ${kind === "won" ? "Ganho" : "Perdido"} nesta pipeline.`,
    );
  let change: Record<string, unknown> = { stage_id: stage.id };
  if (kind === "lost") {
    const reason = window.prompt("Motivo da perda:");
    if (reason === null) return false;
    change = {
      ...change,
      attributes: { ...(lead.attributes || {}), lost_reason: reason.trim().slice(0, 300) },
    };
  }
  const r = requireRows(
    await workspaceDb
      .from("agency_workspace_leads")
      .update(change)
      .eq("id", lead.id)
      .eq("workspace_id", lead.workspace_id)
      .select("id"),
  );
  if (r.error) throw r.error;
  return true;
}
interface LeadTask {
  id: string;
  title: string;
  due_at: string | null;
  completed: boolean;
  assignee_user_id: string | null;
}
const historyFields: Record<string, string> = {
  name: "Nome",
  phone: "Telefone",
  email: "E-mail",
  value: "Valor",
  notes: "Notas",
  pipeline_id: "Pipeline",
  stage_id: "Etapa",
  tags: "Etiquetas",
  assignee_user_id: "Responsável",
};
export function LeadDialog({
  workspace,
  pipeline,
  pipelines,
  stages,
  lead,
  leads,
  members,
  readOnly,
  base,
  onOpenLead,
  onClose,
  onSaved,
}: {
  workspace: string;
  pipeline: string;
  pipelines: WorkspacePipeline[];
  stages: WorkspaceStage[];
  lead?: WorkspaceLead;
  leads: WorkspaceLead[];
  members: TeamMember[];
  readOnly: boolean;
  base: string;
  onOpenLead: (lead: WorkspaceLead) => void;
} & Base) {
  const navigate = useNavigate();
  const [form, setForm] = useState({
      name: lead?.name || "",
      phone: lead?.phone || "",
      email: lead?.email || "",
      value: String(lead?.value || 0),
      notes: lead?.notes || "",
      tags: lead?.tags?.join(", ") || "",
      pipeline_id: lead?.pipeline_id || pipeline,
      stage_id:
        lead?.stage_id ||
        stages.find((s) => s.pipeline_id === pipeline)?.id ||
        "",
      assignee_user_id: lead?.assignee_user_id || "",
    }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [duplicate, setDuplicate] = useState<WorkspaceLead | null>(null),
    [task, setTask] = useState({ title: "", due: "", assignee: "" });
  const pipelineStages = stages.filter((s) => s.pipeline_id === form.pipeline_id);
  const memberName = (id: unknown) =>
    members.find((m) => m.user_id === id)?.display_name ||
    members.find((m) => m.user_id === id)?.email ||
    (id ? "Membro" : "Sem responsável");
  const messages = useQuery({
    queryKey: ["workspace-lead-messages", workspace, lead?.id],
    enabled: !!lead,
    queryFn: async () => {
      const phone = whatsappDigits(lead!.phone);
      const r = await workspaceDb
        .from("agency_workspace_messages")
        .select("id,direction,body,created_at")
        .eq("workspace_id", workspace)
        .or(`lead_id.eq.${lead!.id}${/^[0-9]{10,15}$/.test(phone) ? `,phone.eq.${phone}` : ""}`)
        .order("created_at", { ascending: false })
        .limit(20);
      if (r.error) throw r.error;
      return (r.data as { id: string; direction: string; body: string; created_at: string }[]).reverse();
    },
  });
  const tasks = useQuery({
    queryKey: ["workspace-lead-tasks", workspace, lead?.id],
    enabled: !!lead,
    queryFn: async () => {
      const r = await workspaceDb
        .from("agency_workspace_tasks")
        .select("id,title,due_at,completed,assignee_user_id")
        .eq("workspace_id", workspace)
        .eq("lead_id", lead!.id)
        .order("created_at", { ascending: false });
      if (r.error) throw r.error;
      return r.data as LeadTask[];
    },
  });
  const history = useQuery({
    queryKey: ["workspace-lead-history", workspace, lead?.id],
    enabled: !!lead,
    queryFn: async () => {
      const r = await workspaceDb
        .from("agency_workspace_crm_history")
        .select("id,actor_id,before_data,after_data,created_at")
        .eq("workspace_id", workspace)
        .eq("lead_id", lead!.id)
        .order("created_at", { ascending: false })
        .limit(50);
      if (r.error) throw r.error;
      return r.data as {
        id: string;
        actor_id: string | null;
        before_data: Record<string, unknown>;
        after_data: Record<string, unknown>;
        created_at: string;
      }[];
    },
  });
  const describe = (key: string, v: unknown) =>
    key === "stage_id"
      ? stages.find((s) => s.id === v)?.name || "—"
      : key === "pipeline_id"
        ? pipelines.find((p) => p.id === v)?.name || "—"
        : key === "assignee_user_id"
          ? memberName(v)
          : key === "value"
            ? money(Number(v))
            : Array.isArray(v)
              ? v.join(", ")
              : v == null || v === ""
                ? "—"
                : String(v);
  const field =
    (key: keyof typeof form) =>
    (
      e: React.ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      setBusy(false);
    }
  };
  const conversation = lead?.phone
    ? `${base}/conversas?phone=${whatsappDigits(lead.phone)}`
    : "";
  const lostReason = String(lead?.attributes?.lost_reason || "");
  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {lead ? lead.name : "Novo lead"}
            {readOnly && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                Somente leitura
              </span>
            )}
          </DialogTitle>
        </DialogHeader>
        {lead && (
          <div className="flex flex-wrap gap-2">
            {conversation && (
              <Button size="sm" variant="outline" onClick={() => navigate(conversation)}>
                Abrir conversa
              </Button>
            )}
            {!readOnly && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      if (await closeLead(lead, stages, "won")) {
                        onSaved();
                        onClose();
                      }
                    })
                  }
                >
                  Ganho
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      if (await closeLead(lead, stages, "lost")) {
                        onSaved();
                        onClose();
                      }
                    })
                  }
                >
                  Perdido
                </Button>
              </>
            )}
            {lostReason && stages.find((s) => s.id === lead.stage_id)?.kind === "lost" && (
              <p className="text-xs text-muted-foreground self-center">
                Motivo da perda: {lostReason}
              </p>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Tabs defaultValue="dados">
          {lead && (
            <TabsList>
              <TabsTrigger value="dados">Dados</TabsTrigger>
              <TabsTrigger value="conversa">Conversa</TabsTrigger>
              <TabsTrigger value="tarefas">Tarefas</TabsTrigger>
              <TabsTrigger value="historico">Histórico</TabsTrigger>
            </TabsList>
          )}
          <TabsContent value="dados">
            <form
              className="space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                if (readOnly) return;
                const key = contactKey(form.phone);
                const same =
                  key &&
                  (!lead || contactKey(lead.phone) !== key) &&
                  leads.find((l) => l.id !== lead?.id && contactKey(l.phone) === key);
                if (same && duplicate?.id !== same.id) {
                  setDuplicate(same);
                  return;
                }
                await act(async () => {
                  const row = {
                    ...form,
                    name: form.name.trim(),
                    value: Number(form.value),
                    assignee_user_id: form.assignee_user_id || null,
                    tags: form.tags
                      .split(",")
                      .map((t) => t.trim())
                      .filter(Boolean),
                  };
                  const result = lead
                    ? requireRows(
                        await workspaceDb
                          .from("agency_workspace_leads")
                          .update(row)
                          .eq("id", lead.id)
                          .eq("workspace_id", workspace)
                          .select("id"),
                      )
                    : await workspaceDb.from("agency_workspace_leads").insert({
                        ...row,
                        workspace_id: workspace,
                      });
                  if (result.error) throw result.error;
                  onSaved();
                  onClose();
                });
              }}
            >
              <fieldset disabled={readOnly} className="space-y-4">
                <div>
                  <Label htmlFor="lead-name">Nome</Label>
                  <Input
                    id="lead-name"
                    required
                    maxLength={160}
                    value={form.name}
                    onChange={field("name")}
                  />
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="lead-phone">Telefone</Label>
                    <Input
                      id="lead-phone"
                      type="tel"
                      maxLength={40}
                      value={form.phone}
                      onChange={(e) => {
                        setDuplicate(null);
                        field("phone")(e);
                      }}
                    />
                  </div>
                  <div>
                    <Label htmlFor="lead-email">E-mail</Label>
                    <Input
                      id="lead-email"
                      type="email"
                      maxLength={254}
                      value={form.email}
                      onChange={field("email")}
                    />
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="lead-value">Valor da oportunidade</Label>
                    <Input
                      id="lead-value"
                      type="number"
                      step="0.01"
                      min="0"
                      max="9999999999.99"
                      value={form.value}
                      onChange={field("value")}
                    />
                  </div>
                  <div>
                    <Label htmlFor="lead-assignee">Responsável</Label>
                    <select
                      id="lead-assignee"
                      className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                      value={form.assignee_user_id}
                      onChange={field("assignee_user_id")}
                    >
                      <option value="">Sem responsável</option>
                      {members.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.display_name || m.email}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="lead-pipeline">Pipeline</Label>
                    <select
                      id="lead-pipeline"
                      className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                      value={form.pipeline_id}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          pipeline_id: e.target.value,
                          stage_id:
                            stages.find((s) => s.pipeline_id === e.target.value)?.id || "",
                        }))
                      }
                    >
                      {pipelines.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="lead-stage">Etapa</Label>
                    <select
                      id="lead-stage"
                      className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                      value={form.stage_id}
                      onChange={field("stage_id")}
                    >
                      {pipelineStages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <Label htmlFor="lead-tags">Etiquetas (separadas por vírgula)</Label>
                  <Input id="lead-tags" value={form.tags} onChange={field("tags")} />
                  <Label htmlFor="lead-notes">Observações</Label>
                  <Textarea
                    id="lead-notes"
                    maxLength={10000}
                    value={form.notes}
                    onChange={field("notes")}
                  />
                </div>
              </fieldset>
              {duplicate && (
                <div role="alert" className="border rounded-lg p-3 text-sm space-y-2">
                  <p>
                    Já existe um lead com este telefone: <strong>{duplicate.name}</strong>.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => onOpenLead(duplicate)}>
                      Abrir existente
                    </Button>
                    <Button type="submit" size="sm" variant="ghost" disabled={busy}>
                      Salvar mesmo assim
                    </Button>
                  </div>
                </div>
              )}
              {!readOnly && (
                <Button
                  type="submit"
                  disabled={busy || !form.name.trim() || !form.stage_id}
                >
                  {busy ? "Salvando…" : "Salvar lead"}
                </Button>
              )}
            </form>
          </TabsContent>
          {lead && (
            <>
              <TabsContent value="conversa" className="space-y-2">
                {messages.isPending && <p role="status">Carregando…</p>}
                {messages.error && <p role="alert">{workspaceError(messages.error)}</p>}
                <div className="max-h-80 overflow-y-auto space-y-2 bg-muted/20 rounded-lg p-3">
                  {messages.data?.map((m) => (
                    <p
                      key={m.id}
                      className={`max-w-[85%] w-fit rounded-lg p-2 text-sm whitespace-pre-wrap break-words ${m.direction === "saida" ? "ml-auto bg-primary text-primary-foreground" : "bg-card border"}`}
                    >
                      {m.body}
                      <span className="block text-[10px] opacity-80">{dateLabel(m.created_at)}</span>
                    </p>
                  ))}
                  {messages.data?.length === 0 && (
                    <p className="text-sm text-muted-foreground">Nenhuma mensagem com este contato.</p>
                  )}
                </div>
                {conversation && (
                  <Button size="sm" variant="outline" onClick={() => navigate(conversation)}>
                    Responder na conversa
                  </Button>
                )}
              </TabsContent>
              <TabsContent value="tarefas" className="space-y-3">
                {tasks.data?.map((t) => (
                  <label key={t.id} className="flex gap-3 items-start text-sm border-b pb-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      disabled={readOnly || busy}
                      checked={t.completed}
                      onChange={(e) =>
                        void act(async () => {
                          const r = requireRows(
                            await workspaceDb
                              .from("agency_workspace_tasks")
                              .update({ completed: e.target.checked })
                              .eq("workspace_id", workspace)
                              .eq("id", t.id)
                              .select("id"),
                          );
                          if (r.error) throw r.error;
                          await tasks.refetch();
                        })
                      }
                    />
                    <span className={t.completed ? "line-through text-muted-foreground" : ""}>
                      {t.title}
                      <span className="block text-xs text-muted-foreground">
                        {t.due_at ? `Prazo: ${dateLabel(t.due_at)} · ` : ""}
                        {memberName(t.assignee_user_id)}
                      </span>
                    </span>
                  </label>
                ))}
                {tasks.data?.length === 0 && (
                  <p className="text-sm text-muted-foreground">Nenhuma tarefa deste lead.</p>
                )}
                {!readOnly && (
                  <form
                    className="grid sm:grid-cols-[1fr_auto_auto_auto] gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act(async () => {
                        const r = await workspaceDb.from("agency_workspace_tasks").insert({
                          workspace_id: workspace,
                          lead_id: lead.id,
                          title: task.title.trim(),
                          due_at: task.due ? new Date(task.due).toISOString() : null,
                          assignee_user_id: task.assignee || null,
                        });
                        if (r.error) throw r.error;
                        setTask({ title: "", due: "", assignee: "" });
                        await tasks.refetch();
                      });
                    }}
                  >
                    <Input
                      aria-label="Título da tarefa"
                      placeholder="Nova tarefa"
                      maxLength={200}
                      value={task.title}
                      onChange={(e) => setTask((t) => ({ ...t, title: e.target.value }))}
                    />
                    <Input
                      aria-label="Prazo da tarefa"
                      type="datetime-local"
                      value={task.due}
                      onChange={(e) => setTask((t) => ({ ...t, due: e.target.value }))}
                    />
                    <select
                      aria-label="Responsável pela tarefa"
                      className="h-10 rounded-md border bg-background px-2 text-sm"
                      value={task.assignee}
                      onChange={(e) => setTask((t) => ({ ...t, assignee: e.target.value }))}
                    >
                      <option value="">Sem responsável</option>
                      {members.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.display_name || m.email}
                        </option>
                      ))}
                    </select>
                    <Button type="submit" disabled={busy || !task.title.trim()}>
                      Criar
                    </Button>
                  </form>
                )}
              </TabsContent>
              <TabsContent value="historico" className="space-y-3">
                {history.error && <p role="alert">{workspaceError(history.error)}</p>}
                {history.data?.map((h) => (
                  <div key={h.id} className="border-b pb-2 text-sm">
                    <p className="text-xs text-muted-foreground">
                      {dateLabel(h.created_at)} · {h.actor_id ? memberName(h.actor_id) : "Sistema"}
                    </p>
                    {Object.keys(historyFields)
                      .filter(
                        (k) =>
                          JSON.stringify(h.before_data[k]) !== JSON.stringify(h.after_data[k]),
                      )
                      .map((k) => (
                        <p key={k} className="break-words">
                          <strong>{historyFields[k]}:</strong> {describe(k, h.before_data[k])} →{" "}
                          {describe(k, h.after_data[k])}
                        </p>
                      ))}
                  </div>
                ))}
                {history.data?.length === 0 && (
                  <p className="text-sm text-muted-foreground">Nenhuma alteração registrada.</p>
                )}
              </TabsContent>
            </>
          )}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
export function PipelineDialog({
  workspace,
  pipeline,
  stages,
  leads,
  onClose,
  onSaved,
}: {
  workspace: string;
  pipeline?: WorkspacePipeline;
  stages: WorkspaceStage[];
  leads: WorkspaceLead[];
} & Base) {
  const [name, setName] = useState(pipeline?.name || ""),
    [items, setItems] = useState<WorkspaceStage[]>(() =>
      stages.length
        ? stages.map((s) => ({ ...s }))
        : [
            {
              id: "",
              name: "Novo contato",
              color: "#8b5cf6",
              kind: "open" as const,
              position: 0,
              workspace_id: workspace,
              pipeline_id: "",
            },
          ],
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const move = (i: number, step: number) =>
    setItems((a) => {
      const n = [...a];
      [n[i], n[i + step]] = [n[i + step], n[i]];
      return n;
    });
  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {pipeline ? "Configurar pipeline" : "Nova pipeline"}
          </DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const { error } = await workspaceDb.rpc(
                "agency_workspace_save_pipeline",
                {
                  p_workspace: workspace,
                  p_id: pipeline?.id || null,
                  p_name: name.trim(),
                  p_stages: items.map((s) => ({
                    id: s.id || null,
                    name: s.name.trim(),
                    color: s.color,
                    kind: s.kind,
                    probability:
                      s.kind === "won"
                        ? 100
                        : s.kind === "lost"
                          ? 0
                          : (s.probability ?? 0),
                    show_on_dashboard: s.show_on_dashboard ?? true,
                    create_meeting_task: s.create_meeting_task ?? false,
                    meeting_due_minutes: s.meeting_due_minutes ?? 1440,
                  })),
                },
              );
              if (error) throw error;
              onSaved();
              onClose();
            } catch (e) {
              setError(workspaceError(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Label htmlFor="pipeline-name">Nome da pipeline</Label>
          <Input
            id="pipeline-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={120}
          />
          <p className="text-xs text-muted-foreground">
            As etapas Ganho e Perdido determinam os resultados do dashboard.
            Mova os leads antes de excluir uma etapa ocupada.
          </p>
          {items.map((s, i) => (
            <div
              key={s.id || `new-${i}`}
              className="border rounded-lg p-3 space-y-2"
            >
              <div className="flex gap-2">
                <Input
                  aria-label={`Nome da etapa ${i + 1}`}
                  value={s.name}
                  maxLength={100}
                  required
                  onChange={(e) =>
                    setItems((a) =>
                      a.map((x, j) =>
                        j === i ? { ...x, name: e.target.value } : x,
                      ),
                    )
                  }
                />
                <input
                  type="color"
                  aria-label={`Cor da etapa ${i + 1}`}
                  className="h-10 w-10 shrink-0 rounded border bg-background p-1"
                  value={s.color}
                  onChange={(e) =>
                    setItems((a) =>
                      a.map((x, j) =>
                        j === i ? { ...x, color: e.target.value } : x,
                      ),
                    )
                  }
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label={`Tipo da etapa ${i + 1}`}
                  className="h-10 flex-1 min-w-28 rounded-md border bg-background px-2 text-sm"
                  value={s.kind}
                  onChange={(e) =>
                    setItems((a) =>
                      a.map((x, j) =>
                        j === i
                          ? {
                              ...x,
                              kind: e.target.value as WorkspaceStage["kind"],
                            }
                          : x,
                      ),
                    )
                  }
                >
                  <option value="open">Em aberto</option>
                  <option value="won">Ganho</option>
                  <option value="lost">Perdido</option>
                </select>
                <label className="text-xs">
                  Probabilidade (%)
                  <Input
                    type="number"
                    className="w-28"
                    aria-label={`Probabilidade da etapa ${i + 1}`}
                    min={0}
                    max={100}
                    disabled={s.kind !== "open"}
                    value={
                      s.kind === "won"
                        ? 100
                        : s.kind === "lost"
                          ? 0
                          : (s.probability ?? 0)
                    }
                    onChange={(e) =>
                      setItems((a) =>
                        a.map((x, j) =>
                          j === i
                            ? { ...x, probability: Number(e.target.value) }
                            : x,
                        ),
                      )
                    }
                  />
                </label>
                <label className="text-xs flex gap-2 items-center">
                  <input
                    type="checkbox"
                    checked={s.show_on_dashboard ?? true}
                    onChange={(e) =>
                      setItems((a) =>
                        a.map((x, j) =>
                          j === i
                            ? { ...x, show_on_dashboard: e.target.checked }
                            : x,
                        ),
                      )
                    }
                  />
                  Mostrar no dashboard
                </label>
                <label className="text-xs flex gap-2 items-center">
                  <input
                    type="checkbox"
                    checked={s.create_meeting_task ?? false}
                    onChange={(e) =>
                      setItems((a) =>
                        a.map((x, j) =>
                          j === i
                            ? { ...x, create_meeting_task: e.target.checked }
                            : x,
                        ),
                      )
                    }
                  />
                  Criar tarefa de reunião
                </label>
                {s.create_meeting_task && (
                  <label className="text-xs">
                    Prazo da tarefa (minutos)
                    <Input
                      type="number"
                      min={0}
                      max={43200}
                      value={s.meeting_due_minutes ?? 1440}
                      onChange={(e) =>
                        setItems((a) =>
                          a.map((x, j) =>
                            j === i
                              ? {
                                  ...x,
                                  meeting_due_minutes: Number(e.target.value),
                                }
                              : x,
                          ),
                        )
                      }
                    />
                  </label>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={`Subir etapa ${i + 1}`}
                  disabled={!i || busy}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={16} />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={`Descer etapa ${i + 1}`}
                  disabled={i === items.length - 1 || busy}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={16} />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={`Remover etapa ${i + 1}`}
                  disabled={
                    busy ||
                    items.length === 1 ||
                    leads.some((l) => l.stage_id === s.id)
                  }
                  onClick={() => setItems((a) => a.filter((_, j) => j !== i))}
                >
                  <Trash2 size={16} />
                </Button>
              </div>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            disabled={busy || items.length >= 30}
            onClick={() =>
              setItems((a) => [
                ...a,
                {
                  id: "",
                  name: "Nova etapa",
                  color: "#8b5cf6",
                  kind: "open",
                  position: a.length,
                  workspace_id: workspace,
                  pipeline_id: pipeline?.id || "",
                },
              ])
            }
          >
            <Plus size={16} />
            Adicionar etapa
          </Button>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div>
            <Button
              type="submit"
              disabled={
                busy || !name.trim() || items.some((s) => !s.name.trim())
              }
            >
              {busy ? "Salvando…" : "Salvar pipeline"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
