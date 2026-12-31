import { useLoginAccess } from "@/hooks/useLoginAccess";
import WorkspaceCrmTools from "@/components/pilot/WorkspaceCrmTools";
import WorkspaceNavigation from "@/components/pilot/WorkspaceNavigation";
import WorkspaceCommercial from "@/components/pilot/WorkspaceCommercial";
import { useEffect, useState } from "react";
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
  useLocation,
} from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useWorkspaceAccess } from "@/hooks/useWorkspaceAccess";
import ThemeToggle from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Plus,
  MoreHorizontal,
  ArrowLeft,
  LayoutDashboard,
  Columns3,
  Settings,
  Building2,
} from "lucide-react";
import {
  workspaceDb,
  workspaceData,
  workspaceList,
  workspaceKey,
  workspaceError,
  money,
  requireRows,
  type ClientWorkspace,
  type WorkspaceLead,
} from "@/lib/clientWorkspaces";
import {
  WorkspaceDialog,
  LeadDialog,
  PipelineDialog,
  closeLead,
} from "@/components/pilot/WorkspaceDialogs";
import {
  filterLeads,
  initials,
  leadSummary,
  relativeTime,
  sourceLabels,
  whatsappDigits, stageColor, messageLabel } from "@/lib/workspaceCrm";
import type { TeamMember } from "@/lib/workspaceCommercial";
function Menu({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label}>
          <MoreHorizontal size={18} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}
function WorkspaceGate({ children }: { children: React.ReactNode }) {
  const access = useWorkspaceAccess();
  if (access.isPending)
    return (
      <p role="status" className="p-8 text-muted-foreground">
        Verificando acesso às subcontas…
      </p>
    );
  if (access.isError)
    return (
      <div className="p-8 space-y-3">
        <p role="alert">Não foi possível verificar seu acesso.</p>
        <Button onClick={() => void access.refetch()}>Tentar novamente</Button>
        <Button asChild variant="outline">
          <Link to="/">Voltar à Central</Link>
        </Button>
      </div>
    );
  if (!access.data) return <Navigate to="/" replace />;
  return <>{children}</>;
}
export default function PilotWorkspaces() {
  const location = useLocation();
  const access = useLoginAccess();
  const {signOut} = useAuth();
  return (
    <WorkspaceGate>
      <div className="min-h-dvh bg-background text-foreground">
        <header className="min-h-16 border-b flex items-center justify-between gap-3 px-4 sm:px-6 py-3">
          <div className="flex gap-3 items-center min-w-0">
            <img
              className="w-9 h-9 shrink-0"
              src="/favicon.svg?v=cg-transparent-3"
              alt="Central do Gestor"
            />
            <div className="min-w-0">
              <p className="font-semibold truncate">Central do Gestor</p>
              <p className="text-xs text-muted-foreground">
                {location.pathname.startsWith("/conta/")
                  ? "Conta principal"
                  : "Subcontas de clientes"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            {access.data?.central_allowed ? <Button variant="outline" asChild>
              <Link to="/">
                <ArrowLeft size={16} />
                <span className="hidden sm:inline">Voltar à Central</span>
              </Link>
            </Button> : <Button variant="outline" onClick={()=>void signOut()}>Sair</Button>}
          </div>
        </header>
        <Routes>
          <Route path="/" element={<WorkspaceList />} />
          <Route path=":workspaceId/*" element={<WorkspaceRoute />} />
          <Route path="*" element={<Navigate to="/subcontas" replace />} />
        </Routes>
      </div>
    </WorkspaceGate>
  );
}
function WorkspaceList() {
  const { user } = useAuth(),
    client = useQueryClient(),
    navigate = useNavigate();
  const query = useQuery({
    queryKey: workspaceKey(user?.id),
    queryFn: workspaceList,
    refetchOnMount: "always",
  });
  const sharedAccounts = useQuery({
    queryKey: ["shared-agency-accounts", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const r = await workspaceDb
        .from("agency_client_workspaces")
        .select("id,name")
        .eq("account_kind", "agency")
        .neq("owner_user_id", user!.id);
      if (r.error) throw r.error;
      return r.data as { id: string; name: string }[];
    },
  });
  const identity = useQuery({
    queryKey: ["workspace-identity", user?.id],
    queryFn: async () => {
      const r = await workspaceDb.rpc("agency_workspace_identity");
      if (r.error) throw r.error;
      return r.data as { can_create: boolean };
    },
  });
  const [dialog, setDialog] = useState<ClientWorkspace | "new" | null>(null),
    [filter, setFilter] = useState("active"),
    [search, setSearch] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const refresh = () =>
    void client.invalidateQueries({
      queryKey: ["pilot-client-workspaces", user?.id],
    });
  const change = async (w: ClientWorkspace, remove = false) => {
    if (
      remove &&
      !window.confirm(
        `Excluir a subconta “${w.name}” e todos os leads e pipelines dela? Os dados da agência serão preservados.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const r = remove
        ? await workspaceDb
            .from("agency_client_workspaces")
            .delete()
            .eq("id", w.id)
        : await workspaceDb
            .from("agency_client_workspaces")
            .update({ status: w.status === "active" ? "archived" : "active" })
            .eq("id", w.id);
      if (r.error) throw r.error;
      refresh();
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
      <div className="flex flex-wrap gap-3 justify-between items-start">
        <div>
          <h1 className="text-2xl font-bold">Subcontas de clientes</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Cada empresa tem seu próprio CRM. Selecione uma subconta para
            trabalhar.
          </p>
        </div>
        {identity.data?.can_create && (
          <Button onClick={() => setDialog("new")}>
            <Plus size={16} />
            Nova subconta
          </Button>
        )}
      </div>
      {!!sharedAccounts.data?.length && (
        <section className="border rounded-xl p-4 space-y-2">
          <h2 className="font-semibold">Contas da equipe</h2>
          {sharedAccounts.data.map((w) => (
            <Button key={w.id} asChild variant="outline">
              <Link to={`/conta/${w.id}`}>{w.name}</Link>
            </Button>
          ))}
        </section>
      )}
      <div className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
        Gerencie as subcontas dos seus clientes e acesse as empresas para as
        quais você foi convidado. Nenhum cliente, tarefa ou conversa da agência
        é copiado para as subcontas.
      </div>
      <div className="flex gap-3 flex-wrap">
        <Input
          aria-label="Buscar subcontas"
          placeholder="Buscar empresa…"
          className="sm:max-w-sm"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Status das subcontas"
          className="h-10 rounded-md border bg-background px-3 text-sm"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="active">Ativas</option>
          <option value="archived">Arquivadas</option>
          <option value="all">Todas</option>
        </select>
      </div>
      {(error || query.error) && (
        <p role="alert" className="text-sm text-destructive">
          {error || workspaceError(query.error)}
        </p>
      )}
      {query.isPending ? (
        <p role="status">Carregando subcontas…</p>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {query.data
            ?.filter(
              (w) =>
                (filter === "all" || w.status === filter) &&
                w.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
            )
            .map((w) => (
              <article
                key={w.id}
                className="border rounded-xl bg-card p-4 flex flex-col gap-3"
              >
                <div className="flex gap-2 justify-between items-start">
                  <Building2 className="text-primary shrink-0" size={28} />
                  {w.owner_user_id === user?.id && (
                    <Menu label={`Opções da subconta ${w.name}`}>
                      <DropdownMenuItem
                        disabled={busy}
                        onSelect={() => setDialog(w)}
                      >
                        Editar subconta
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={busy}
                        onSelect={() => void change(w)}
                      >
                        {w.status === "active" ? "Arquivar" : "Reativar"}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={busy}
                        className="text-destructive"
                        onSelect={() => void change(w, true)}
                      >
                        Excluir subconta
                      </DropdownMenuItem>
                    </Menu>
                  )}
                </div>
                <h2 className="font-semibold break-words">{w.name}</h2>
                <p className="text-xs text-muted-foreground">
                  {w.status === "active"
                    ? "Ativa"
                    : "Arquivada · somente leitura"}
                </p>
                <p className="text-sm text-muted-foreground break-words flex-1">
                  {w.description || "CRM independente para esta empresa."}
                </p>
                <Button variant="outline" asChild>
                  <Link to={`/subcontas/${w.id}`}>Abrir subconta</Link>
                </Button>
              </article>
            ))}
        </div>
      )}
      {!query.isPending && !query.data?.length && (
        <div className="border border-dashed rounded-xl p-8 text-center">
          <h2 className="font-semibold">Sua primeira subconta começa aqui</h2>
          <p className="text-muted-foreground text-sm mt-2">
            Crie uma empresa para testar o CRM separado da sua operação
            principal.
          </p>
        </div>
      )}
      {dialog && (
        <WorkspaceDialog
          workspace={dialog === "new" ? undefined : dialog}
          onClose={() => setDialog(null)}
          onSaved={refresh}
          onCreated={(id) => navigate(`/subcontas/${id}`)}
        />
      )}
    </main>
  );
}
function WorkspaceRoute() {
  const { workspaceId } = useParams();
  return <WorkspaceView key={workspaceId} />;
}
// CRM/Dashboard da agência dentro do layout da própria Central (menu Comercial), sem cara de subconta.
export function AgencyCommercialView({ workspaceId, section }: { workspaceId: string; section: "crm" | "dashboard" | "conversas" }) {
  return <WorkspaceView embedded={{ workspaceId, section }} />;
}
function WorkspaceView({ embedded }: { embedded?: { workspaceId: string; section: string } } = {}) {
  const params = useParams(),
    workspaceId = embedded?.workspaceId || params.workspaceId || "",
    { user } = useAuth(),
    location = useLocation(),
    navigate = useNavigate(),
    client = useQueryClient();
  const query = useQuery({
      queryKey: workspaceKey(user?.id, workspaceId),
      queryFn: () => workspaceData(workspaceId),
      refetchInterval: 10000,
      refetchOnWindowFocus: true,
      refetchOnMount: "always",
    }),
    all = useQuery({
      queryKey: workspaceKey(user?.id),
      queryFn: workspaceList,
      refetchOnMount: "always",
    });
  const [pipelineId, setPipelineId] = useState(""),
    [crmView, setCrmView] = useState("kanban"),
    [leadDialog, setLeadDialog] = useState<WorkspaceLead | "new" | null>(null),
    [pipelineDialog, setPipelineDialog] = useState<"new" | "edit" | null>(null),
    [workspaceDialog, setWorkspaceDialog] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState({ source: "", tag: "", assignee: "", mine: false }),
    [days, setDays] = useState(30);
  // Última mensagem de cada lead, para o card mostrar quem está esperando resposta.
  const lastMessages = useQuery({
    queryKey: ["workspace-last-messages", workspaceId],
    refetchInterval: 15000,
    queryFn: async () => {
      const r = await workspaceDb
        .from("agency_workspace_messages")
        .select("lead_id,body,direction,created_at")
        .eq("workspace_id", workspaceId)
        .not("lead_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(500);
      if (r.error) throw r.error;
      const last = new Map<string, { body: string; direction: string; created_at: string }>();
      for (const m of r.data as { lead_id: string; body: string; direction: string; created_at: string }[])
        if (!last.has(m.lead_id)) last.set(m.lead_id, m);
      return last;
    },
  });
  const members = useQuery({
    queryKey: ["workspace-members", user?.id, workspaceId],
    queryFn: async () => {
      const r = await workspaceDb
        .from("agency_workspace_members")
        .select("user_id,display_name,email,role")
        .eq("workspace_id", workspaceId);
      if (r.error) throw r.error;
      return r.data as TeamMember[];
    },
  });
  const refresh = () =>
    void client.invalidateQueries({
      queryKey: ["pilot-client-workspaces", user?.id],
    });
  const data = query.data,
    w = data?.workspace;
  const pipeline =
      data?.pipelines.find((p) => p.id === pipelineId) ||
      data?.pipelines.find((p) => p.is_default) ||
      data?.pipelines[0],
    stages = data?.stages.filter((s) => s.pipeline_id === pipeline?.id) || [],
    leads = data?.leads.filter((l) => l.pipeline_id === pipeline?.id) || [],
    shown = filterLeads(leads, {
      search,
      source: filter.source,
      tag: filter.tag,
      assignee: filter.assignee,
      mine: filter.mine ? user?.id : null,
    }),
    team = members.data || [];
  // ?lead=<id> (vindo da conversa) abre a ficha do lead na pipeline dele.
  const leadParam = new URLSearchParams(location.search).get("lead");
  useEffect(() => {
    const target = leadParam && data?.leads.find((l) => l.id === leadParam);
    if (!target) return;
    setPipelineId(target.pipeline_id);
    setLeadDialog(target);
    navigate(location.pathname, { replace: true });
  }, [leadParam, data?.leads, location.pathname, navigate]);
  const base = embedded ? "/comercial" : `/${w?.account_kind === "agency" ? "conta" : "subcontas"}/${workspaceId}`,
    section = embedded
      ? embedded.section
      : location.pathname.split("/").pop() === workspaceId
        ? "inicio"
        : location.pathname.endsWith("/crm")
          ? "crm"
          : location.pathname.endsWith("/configuracoes")
            ? "settings"
            : location.pathname.split("/").pop() || "dashboard";
  const module =
    (
      {
        crm: "crm",
        dashboard: "crm",
        formularios: "forms",
        agendamentos: "calendar",
        funis: "flows",
        conversas: "conversations",
        equipe: "team",
        settings: "settings",
        geral: "settings",
        whatsapp: "settings",
        "google-agenda": "settings",
        webhooks: "settings",
        rastreamento: "settings",
        canais: "settings",
        creditos: "settings",
        "agentes-ia": "settings",
      } as Record<string, string>
    )[section] || "tasks";
  const scoped =
    section === "inicio" ? undefined : data?.permissions.modules?.[module];
  const enabled =
    !!w &&
    w.status === "active" &&
    (scoped?.write ?? !!data?.permissions.can_write);
  const manage =
    w?.status === "active" &&
    (scoped?.manage ?? !!data?.permissions.can_manage);
  const crmWrite =
    w?.status === "active" &&
    (data?.permissions.modules?.crm?.write ?? !!data?.permissions.can_write);
  const operation = async (action: () => PromiseLike<{ error: unknown }>) => {
    setBusy(true);
    setError("");
    try {
      const r = await action();
      if (r.error) throw r.error;
      refresh();
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      setBusy(false);
    }
  };
  const moveLead = (lead: WorkspaceLead, stage: string) =>
    void operation(async () =>
      requireRows(
        await workspaceDb
          .from("agency_workspace_leads")
          .update({ stage_id: stage })
          .eq("id", lead.id)
          .eq("workspace_id", workspaceId)
          .select("id"),
      ),
    );
  const close = (lead: WorkspaceLead, kind: "won" | "lost") =>
    void operation(async () => {
      await closeLead(lead, data?.stages || [], kind);
      return { error: null };
    });
  if (query.isPending)
    return (
      <p role="status" className="p-8">
        Carregando subconta…
      </p>
    );
  if (query.error)
    return (
      <p role="alert" className="p-8 text-destructive">
        {workspaceError(query.error)}
      </p>
    );
  if (!w)
    return (
      <div className="p-8 space-y-3">
        <p>Subconta não encontrada ou sem acesso.</p>
        <Button asChild>
          <Link to="/subcontas">Voltar às subcontas</Link>
        </Button>
      </div>
    );
  if (
    w.account_kind === "agency" &&
    location.pathname.startsWith("/subcontas/")
  )
    return (
      <Navigate
        to={
          location.pathname.replace("/subcontas/", "/conta/") +
          location.search +
          location.hash
        }
        replace
      />
    );
  const summary = leadSummary(leads, stages, Date.now() - days * 86400000);
  return (
    <div className={embedded ? "" : "lg:grid lg:grid-cols-[220px_minmax(0,1fr)] min-h-[calc(100dvh-4rem)]"}>
      {!embedded && (
      <aside className="border-b lg:border-b-0 lg:border-r p-4 space-y-4 bg-sidebar">
        <label className="block text-xs text-muted-foreground">
          Empresa
          <select
            aria-label="Alternar subconta"
            className="w-full mt-2 h-11 rounded-md border bg-background px-2 text-sm text-foreground"
            value={workspaceId}
            onChange={(e) => {
              setPipelineId("");
              setSearch("");
              setLeadDialog(null);
              setPipelineDialog(null);
              navigate(
                `/${e.target.value === w.id && w.account_kind === "agency" ? "conta" : "subcontas"}/${e.target.value}`,
              );
            }}
          >
            {w.account_kind === "agency" && (
              <option value={w.id}>{w.name} · Conta principal</option>
            )}
            {all.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.status === "archived" ? " (arquivada)" : ""}
              </option>
            ))}
          </select>
        </label>
        <WorkspaceNavigation
          base={base}
          section={section}
          permissions={data?.permissions.modules}
        />
        <Button variant="ghost" asChild className="w-full justify-start">
          <Link to="/subcontas">
            <ArrowLeft size={16} />
            Todas as subcontas
          </Link>
        </Button>
      </aside>
      )}
      <main className={embedded ? "min-w-0 space-y-5" : "p-4 sm:p-6 min-w-0 space-y-5"}>
        <div>
          <h1 className="text-2xl font-bold break-words">
            {embedded ? ({ crm: "CRM", conversas: "Conversas" } as Record<string, string>)[section] || "Dashboard comercial" : w.name}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {section === "crm"
              ? "CRM da empresa"
              : embedded && section === "conversas"
                ? "WhatsApp da empresa"
              : section === "settings"
                ? "Configurações da subconta"
                : (
                    {
                      inicio: "Visão geral da empresa",
                      geral: "Configurações da empresa",
                      whatsapp: "Conexão e recebimento do WhatsApp",
                      "google-agenda": "Conexão do calendário da empresa",
                      webhooks: "Entradas externas e mapeamentos",
                      rastreamento: "Atribuição e conversões de anúncios",
                      canais: "Contas de envio da empresa",
                      creditos: "Consumo e limites de envio",
                      "agentes-ia": "Agentes de IA",
                      formularios: "Formulários e respostas",
                      agendamentos: "Agenda da empresa",
                      funis: "Funis e automações",
                      equipe: "Pessoas e permissões",
                      integracoes: "Integrações",
                      conversas: "Conversas",
                    } as Record<string, string>
                  )[section] || "Dashboard da empresa"}
          </p>
        </div>
        {w.status === "archived" && (
          <p className="border rounded-lg p-3 text-sm text-muted-foreground">
            Subconta arquivada. Os dados continuam disponíveis para consulta.
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {scoped && !scoped.read ? (
          <p className="border rounded-xl p-4">
            Sua função não tem acesso a este módulo.
          </p>
        ) : (
          <>
            {["crm", "dashboard"].includes(section) && (
              <div className="flex flex-wrap gap-2 items-center">
                <select
                  aria-label="Pipeline da subconta"
                  className="h-11 border rounded-md bg-background px-3 text-sm min-w-0 max-w-full"
                  value={pipeline?.id || ""}
                  onChange={(e) => setPipelineId(e.target.value)}
                >
                  {data?.pipelines.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.is_default ? " · Padrão" : ""}
                    </option>
                  ))}
                </select>
                <Menu label="Opções da pipeline">
                  <DropdownMenuItem
                    disabled={!manage || busy}
                    onSelect={() => setPipelineDialog("new")}
                  >
                    Nova pipeline
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!manage || !pipeline || busy}
                    onSelect={() => setPipelineDialog("edit")}
                  >
                    Configurar pipeline
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={
                      !manage || !pipeline || pipeline.is_default || busy
                    }
                    onSelect={() =>
                      pipeline &&
                      void operation(() =>
                        workspaceDb.rpc("agency_workspace_default_pipeline", {
                          p_workspace: workspaceId,
                          p_pipeline: pipeline.id,
                        }),
                      )
                    }
                  >
                    Definir como origem padrão
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="text-destructive"
                    disabled={!manage || !pipeline || !!leads.length || busy}
                    onSelect={() => {
                      if (
                        pipeline &&
                        window.confirm(`Excluir a pipeline “${pipeline.name}”?`)
                      )
                        void operation(() =>
                          workspaceDb
                            .from("agency_workspace_pipelines")
                            .delete()
                            .eq("id", pipeline.id)
                            .eq("workspace_id", workspaceId),
                        );
                    }}
                  >
                    Excluir pipeline vazia
                  </DropdownMenuItem>
                </Menu>
                {section === "crm" && (
                  <Button
                    disabled={!enabled || !stages.length || busy}
                    onClick={() => setLeadDialog("new")}
                  >
                    <Plus size={16} />
                    Novo lead
                  </Button>
                )}
              </div>
            )}
            {section === "dashboard" && (
              <>
                <section className="border rounded-xl bg-card p-4 space-y-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <h2 className="font-semibold">Leads</h2>
                    <select
                      aria-label="Período dos leads"
                      className="h-10 rounded-md border bg-background px-3 text-sm"
                      value={days}
                      onChange={(e) => setDays(Number(e.target.value))}
                    >
                      {[7, 30, 90].map((n) => (
                        <option key={n} value={n}>
                          Últimos {n} dias
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 xl:grid-cols-6 gap-3">
                    {[
                      ["Novos no período", summary.fresh],
                      ["Em aberto", summary.open],
                      ["Ganhos", summary.won],
                      ["Perdidos", summary.lost],
                      ["Valor em aberto", money(summary.openValue)],
                      ["Valor ganho", money(summary.wonValue)],
                    ].map(([label, value]) => (
                      <div key={label} className="border rounded-lg p-3">
                        <p className="text-xs text-muted-foreground">{label}</p>
                        <p className="text-xl font-bold mt-1 break-words">{value}</p>
                      </div>
                    ))}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Novos por origem:{" "}
                    {Object.entries(summary.bySource)
                      .map(([k, n]) => `${sourceLabels[k] || k} ${n}`)
                      .join(" · ") || "nenhum"}
                  </p>
                </section>
                <section className="border rounded-xl bg-card p-4 space-y-4">
                  <h2 className="font-semibold">Distribuição por etapa</h2>
                  {stages
                    .filter((s) => s.show_on_dashboard !== false)
                    .map((s) => {
                      const count = leads.filter(
                        (l) => l.stage_id === s.id,
                      ).length;
                      return (
                        <div key={s.id} className="space-y-2">
                          <div className="flex justify-between gap-3 text-sm">
                            <span className="break-words">{s.name}</span>
                            <span className="font-semibold">{count}</span>
                          </div>
                          <div className="h-2 rounded-full bg-secondary overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                background: s.color,
                                width: `${leads.length ? (count / leads.length) * 100 : 0}%`,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  {!leads.length && (
                    <p className="text-sm text-muted-foreground">
                      Os indicadores serão atualizados quando você cadastrar e
                      movimentar leads neste CRM.
                    </p>
                  )}
                </section>
                <p className="text-xs text-muted-foreground">
                  Os números refletem os leads e as etapas desta pipeline,
                  de todas as origens (WhatsApp, formulário, manual).
                </p>
              </>
            )}
            {!["settings", "crm"].includes(section) && (
              <WorkspaceCommercial
                key={workspaceId + section}
                workspace={workspaceId}
                primary={w.account_kind === "agency"}
                owner={w.owner_user_id}
                section={section}
                stages={data?.stages || []}
                pipelines={data?.pipelines || []}
                leads={data?.leads || []}
                crmWrite={!!crmWrite}
                base={base}
                manage={manage}
                write={enabled}
              />
            )}
            {section === "crm" && (
              <>
                <WorkspaceCrmTools
                  workspace={workspaceId}
                  leads={shown}
                  stages={data?.stages || []}
                  write={enabled}
                  selectLead={setLeadDialog}
                  view={crmView}
                  onViewChange={setCrmView}
                />
                <div className="flex flex-wrap gap-2 items-center">
                  <Input
                    aria-label="Buscar leads"
                    placeholder="Buscar por nome, telefone ou e-mail…"
                    className="max-w-sm"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <select
                    aria-label="Filtrar por origem"
                    className="h-10 rounded-md border bg-background px-2 text-sm"
                    value={filter.source}
                    onChange={(e) => setFilter((f) => ({ ...f, source: e.target.value }))}
                  >
                    <option value="">Todas as origens</option>
                    {Object.entries(sourceLabels).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filtrar por etiqueta"
                    className="h-10 rounded-md border bg-background px-2 text-sm"
                    value={filter.tag}
                    onChange={(e) => setFilter((f) => ({ ...f, tag: e.target.value }))}
                  >
                    <option value="">Todas as etiquetas</option>
                    {[...new Set(leads.flatMap((l) => l.tags || []))].sort().map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filtrar por responsável"
                    className="h-10 rounded-md border bg-background px-2 text-sm"
                    value={filter.assignee}
                    onChange={(e) => setFilter((f) => ({ ...f, assignee: e.target.value }))}
                  >
                    <option value="">Todos os responsáveis</option>
                    {team.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.display_name || m.email}
                      </option>
                    ))}
                  </select>
                  <label className="text-sm flex gap-2 items-center">
                    <input
                      type="checkbox"
                      checked={filter.mine}
                      onChange={(e) => setFilter((f) => ({ ...f, mine: e.target.checked }))}
                    />
                    Só meus
                  </label>
                </div>
                {!pipeline && (
                  <Button
                    disabled={!enabled}
                    onClick={() => setPipelineDialog("new")}
                  >
                    Criar primeira pipeline
                  </Button>
                )}
                <div
                  className={
                    (crmView !== "kanban" ? "hidden " : "") +
                    "flex gap-3 overflow-x-auto pb-2 items-stretch h-[calc(100dvh-17rem)] min-h-[420px] snap-x snap-mandatory md:snap-none"
                  }
                  aria-label="Pipeline da empresa"
                >
                  {stages.map((s, si) => (
                    <section
                      key={s.id}
                      className="w-[300px] shrink-0 max-w-[85vw] snap-start rounded-lg border bg-card/60 flex flex-col min-h-0"
                      style={{ backgroundImage: `linear-gradient(to bottom, ${stageColor(s, si)}1f, transparent 140px)` }}
                      onDragOver={(e) => enabled && e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const l = leads.find(
                          (l) => l.id === e.dataTransfer.getData("text/plain"),
                        );
                        if (l?.stage_id === s.id) return;
                        if (enabled && l) moveLead(l, s.id);
                      }}
                    >
                      <header
                        className="border-t-2 rounded-t-lg px-3 py-2.5 flex items-center justify-between gap-2"
                        style={{ borderColor: stageColor(s, si) }}
                      >
                        <h2 className="font-semibold text-sm break-words flex items-center gap-2">
                          <span className="h-2 w-2 rounded-full shrink-0" style={{ background: stageColor(s, si) }} />
                          {s.name}
                          <span className="rounded-full bg-background/60 px-1.5 text-[11px] font-medium text-muted-foreground">
                            {shown.filter((l) => l.stage_id === s.id).length}
                          </span>
                        </h2>
                        <span className="text-xs text-muted-foreground text-right">
                          <span className="block">
                            {money(
                              shown
                                .filter((l) => l.stage_id === s.id)
                                .reduce((sum, l) => sum + Number(l.value || 0), 0),
                            )}
                          </span>
                        </span>
                      </header>
                      <div className="p-2 space-y-2 flex-1 min-h-0 overflow-y-auto">
                        {shown
                          .filter((l) => l.stage_id === s.id)
                          .map((l) => (
                            <article
                              key={l.id}
                              draggable={enabled && !busy}
                              onDragStart={(e) =>
                                e.dataTransfer.setData("text/plain", l.id)
                              }
                              onClick={(e) => {
                                if (!(e.target as HTMLElement).closest("button,select,a,[role=menuitem]")) setLeadDialog(l);
                              }}
                              className="rounded-md border bg-card p-3 space-y-2 cursor-pointer shadow-sm hover:border-primary/50 hover:-translate-y-px hover:shadow-md transition"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <button
                                  className="text-left text-sm font-semibold break-words min-w-0"
                                  onClick={() => setLeadDialog(l)}
                                >
                                  {l.name}
                                </button>
                                <Menu label={`Opções do lead ${l.name}`}>
                                  <DropdownMenuItem
                                    disabled={busy}
                                    onSelect={() => setLeadDialog(l)}
                                  >
                                    {enabled ? "Editar lead" : "Ver lead"}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={!l.phone}
                                    onSelect={() =>
                                      navigate(`${base}/conversas?phone=${whatsappDigits(l.phone)}`)
                                    }
                                  >
                                    Abrir conversa
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={!enabled || busy}
                                    onSelect={() => close(l, "won")}
                                  >
                                    Marcar como ganho
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={!enabled || busy}
                                    onSelect={() => close(l, "lost")}
                                  >
                                    Marcar como perdido
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={!manage || busy}
                                    className="text-destructive"
                                    onSelect={() => {
                                      if (
                                        window.confirm(
                                          `Excluir o lead “${l.name}” desta subconta?`,
                                        )
                                      )
                                        void operation(async () =>
                                          requireRows(
                                            await workspaceDb
                                              .from("agency_workspace_leads")
                                              .delete()
                                              .eq("id", l.id)
                                              .eq("workspace_id", workspaceId)
                                              .select("id"),
                                          ),
                                        );
                                    }}
                                  >
                                    Excluir lead
                                  </DropdownMenuItem>
                                </Menu>
                              </div>
                              <p className="text-xs text-muted-foreground flex justify-between gap-2">
                                <span className="break-all">{l.phone}</span>
                                {Number(l.value) > 0 && <span className="text-foreground font-medium shrink-0">{money(l.value)}</span>}
                              </p>
                              {(() => {
                                const m = lastMessages.data?.get(l.id);
                                if (!m) return null;
                                const waiting = m.direction !== "saida";
                                return (
                                  <p className={`text-xs truncate flex items-center gap-1.5 ${waiting ? "text-foreground" : "text-muted-foreground"}`} title={waiting ? "Aguardando sua resposta" : undefined}>
                                    {waiting && <span className="h-1.5 w-1.5 rounded-full bg-primary shrink-0" />}
                                    <span className="truncate">{waiting ? "" : "Você: "}{messageLabel(m.body)}</span>
                                  </p>
                                );
                              })()}
                              <p className="text-xs text-muted-foreground flex flex-wrap gap-x-2 items-center">
                                <span>{sourceLabels[l.source_type || "manual"] || l.source_type}</span>
                                {l.updated_at && <span>· {relativeTime(l.updated_at)}</span>}
                                {l.assignee_user_id && (
                                  <span
                                    className="ml-auto rounded-full bg-primary/15 text-foreground px-1.5 py-0.5 text-[10px] font-semibold"
                                    title={team.find((m) => m.user_id === l.assignee_user_id)?.display_name || "Responsável"}
                                  >
                                    {initials(
                                      team.find((m) => m.user_id === l.assignee_user_id)?.display_name ||
                                        team.find((m) => m.user_id === l.assignee_user_id)?.email ||
                                        "?",
                                    )}
                                  </span>
                                )}
                              </p>
                              {stages.find((x) => x.id === l.stage_id)?.kind === "lost" &&
                                !!l.attributes?.lost_reason && (
                                  <p className="text-xs text-destructive break-words">
                                    Motivo: {String(l.attributes.lost_reason)}
                                  </p>
                                )}
                              {!!l.tags?.length && (
                                <div className="flex flex-wrap gap-1">
                                  {l.tags.map((t) => (
                                    <span
                                      className="text-xs bg-primary/10 text-foreground px-2 py-1 rounded"
                                      key={t}
                                    >
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <select
                                aria-label={`Etapa de ${l.name}`}
                                className="md:hidden w-full h-10 rounded-md border bg-background px-2 text-xs"
                                value={l.stage_id}
                                disabled={!enabled || busy}
                                onChange={(e) => moveLead(l, e.target.value)}
                              >
                                {stages.map((stage) => (
                                  <option key={stage.id} value={stage.id}>
                                    {stage.name}
                                  </option>
                                ))}
                              </select>
                            </article>
                          ))}
                      </div>
                    </section>
                  ))}
                </div>
              </>
            )}
            {section === "settings" && (
              <>
                <section className="border rounded-xl p-4 space-y-3 bg-card">
                  <h2 className="font-semibold">Empresa</h2>
                  <p className="text-sm text-muted-foreground break-words">
                    {w.description || "Nenhuma descrição cadastrada."}
                  </p>
                  <Button
                    variant="outline"
                    disabled={!manage}
                    onClick={() => setWorkspaceDialog(true)}
                  >
                    Editar subconta
                  </Button>
                </section>
              </>
            )}
            {workspaceDialog && (
              <WorkspaceDialog
                workspace={w}
                onClose={() => setWorkspaceDialog(false)}
                onSaved={refresh}
              />
            )}
            {leadDialog && pipeline && (
              <LeadDialog
                key={leadDialog === "new" ? "new" : leadDialog.id}
                workspace={workspaceId}
                pipeline={pipeline.id}
                pipelines={data?.pipelines || []}
                stages={data?.stages || []}
                lead={leadDialog === "new" ? undefined : leadDialog}
                leads={data?.leads || []}
                members={team}
                readOnly={!crmWrite}
                base={base}
                onOpenLead={(l) => {
                  setPipelineId(l.pipeline_id);
                  setLeadDialog(l);
                }}
                onClose={() => setLeadDialog(null)}
                onSaved={refresh}
              />
            )}
            {pipelineDialog && (
              <PipelineDialog
                workspace={workspaceId}
                pipeline={pipelineDialog === "edit" ? pipeline : undefined}
                stages={pipelineDialog === "edit" ? stages : []}
                leads={leads}
                onClose={() => setPipelineDialog(null)}
                onSaved={refresh}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
