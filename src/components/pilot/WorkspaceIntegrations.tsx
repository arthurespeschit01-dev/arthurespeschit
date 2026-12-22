import WorkspaceWhatsAppOptOut from "./WorkspaceWhatsAppOptOut";
import WorkspaceOfficialWhatsApp from "./WorkspaceOfficialWhatsApp";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type WorkspaceStage } from "@/lib/clientWorkspaces";
import { workspaceOperation, selectClass } from "@/lib/workspaceCommercial";
export default function WorkspaceIntegrations({
  workspace,
  stages,
  manage,
  kind = "whatsapp",
  primary = false,
}: {
  primary?: boolean;
  workspace: string;
  stages: WorkspaceStage[];
  manage: boolean;
  kind?: "whatsapp" | "google" | "webhook";
}) {
  const { user } = useAuth();
  const [pairLink, setPairLink] = useState("");
  const [waTab, setWaTab] = useState<"qr" | "official" | "ycloud">("qr");
  const [ycPhone, setYcPhone] = useState(""), [ycKey, setYcKey] = useState("");
  const [instance, setInstance] = useState(""),
    [token, setToken] = useState(""),
    [stage, setStage] = useState(stages[0]?.id || ""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [qr, setQr] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["workspace-integrations", user?.id, workspace, kind],
    queryFn: () =>
      workspaceOperation<{
        google: {
          configured: boolean;
          connected: boolean;
          redirect_uri: string;
        };
        whatsapp: {
          instance_id: string;
          transport?: "wapi" | "cloud" | "ycloud";
          cloud_phone_id?: string;
          coexistence?: boolean;
          enabled: boolean;
          stage_id: string;
          pipeline_id: string;
        } | null;
        webhook: { url: string; enabled: boolean } | null;
      }>("integration_settings", { workspace_id: workspace }),
    enabled: manage,
    refetchOnMount: "always",
  });
  useEffect(() => {
    if (q.data?.whatsapp?.transport === "cloud") setWaTab("official");
    if (q.data?.whatsapp?.transport === "ycloud") setWaTab("ycloud");
  }, [q.data?.whatsapp?.transport]);
  const status = useQuery({
    queryKey: ["workspace-whatsapp-status", user?.id, workspace],
    enabled: manage && kind === "whatsapp" && !!q.data?.whatsapp?.enabled,
    queryFn: () =>
      workspaceOperation<{ connected: boolean; phone: string | null }>(
        "whatsapp_status",
        { workspace_id: workspace },
      ),
    refetchInterval: qr ? 5000 : 30000,
    retry: 1,
  });
  useEffect(() => {
    if (status.data?.connected) {
      setQr(null);
      setMessage(
        "WhatsApp conectado. O número já pode receber conversas nesta empresa.",
      );
    }
  }, [status.data?.connected]);
  useEffect(() => {
    if (q.data?.whatsapp?.stage_id) setStage(q.data.whatsapp.stage_id);
  }, [q.data?.whatsapp?.stage_id]);
  const act = async (action: string, values: Record<string, unknown> = {}) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const s = stages.find((s) => s.id === stage);
      const r = await workspaceOperation<{
        url?: string;
        qrcode?: string;
        connected?: boolean;
      }>(action, {
        workspace_id: workspace,
        pipeline_id: s?.pipeline_id,
        stage_id: s?.id,
        ...values,
      });
      if (action === "google_connect" && r.url) {
        window.location.assign(r.url);
        return;
      }
      if (action === "generate_whatsapp_pair_link" && r.url) setPairLink(r.url);
      if (["save_whatsapp", "disconnect_whatsapp"].includes(action))
        setPairLink("");
      if (action === "save_ycloud") setYcKey("");
      setQr(r.qrcode || null);
      setToken("");
      setMessage(
        action === "connect_whatsapp"
          ? r.connected
            ? "WhatsApp conectado."
            : "Leia o QR Code para concluir a conexão."
          : "Configuração salva.",
      );
      await q.refetch();
      if (kind === "whatsapp") void status.refetch();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!manage)
    return (
      <p className="text-sm text-muted-foreground">
        Somente administradores podem configurar integrações desta empresa.
      </p>
    );
  return (
    <div className="space-y-5">
      <h2 className="text-xl font-semibold">
        {kind === "whatsapp"
          ? "WhatsApp"
          : kind === "google"
            ? "Google Agenda"
            : "Webhooks externos"}
      </h2>
      <p className="text-sm text-muted-foreground">
        {primary
          ? "Conecte o WhatsApp da Central por QR Code ou pela API oficial da Meta. As conexões das subcontas permanecem separadas."
          : "As credenciais desta subconta ficam separadas das conexões da sua agência. Uma instância já usada em outra integração não será reconfigurada."}
      </p>
      {q.error && <p role="alert">{q.error.message}</p>}
      {kind === "whatsapp" && (
        <>
          <p className="text-sm text-muted-foreground">
            Seus números e o que cada um pode fazer.
          </p>
          <div
            role="tablist"
            aria-label="Modalidade de conexão WhatsApp"
            className="inline-flex rounded-lg bg-muted p-1 gap-1"
          >
            <Button
              role="tab"
              aria-selected={waTab === "qr"}
              variant={waTab === "qr" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setWaTab("qr")}
            >
              WhatsApp por QR Code
            </Button>
            <Button
              role="tab"
              aria-selected={waTab === "official"}
              variant={waTab === "official" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setWaTab("official")}
            >
              API Oficial (Meta)
            </Button>
            <Button
              role="tab"
              aria-selected={waTab === "ycloud"}
              variant={waTab === "ycloud" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setWaTab("ycloud")}
            >
              Oficial via YCloud
            </Button>
          </div>
        </>
      )}
      {kind !== "google" && (
        <label className="block text-sm">
          Etapa de entrada dos novos contatos
          <select
            className={selectClass + " block mt-2"}
            value={stage}
            onChange={(e) => setStage(e.target.value)}
          >
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <span className="block text-xs text-muted-foreground mt-1">
            A etapa é aplicada ao salvar a configuração da integração.
          </span>
        </label>
      )}
      {kind === "whatsapp" && waTab === "official" && (
        <>
          <WorkspaceOfficialWhatsApp
            workspace={workspace}
            connectionVerified={
              q.data?.whatsapp?.transport === "cloud" && status.data?.connected
            }
            statusError={status.error?.message}
            stage={stage}
            pipeline={stages.find((s) => s.id === stage)?.pipeline_id || ""}
            blocked={
              !!q.data?.whatsapp?.enabled &&
              q.data.whatsapp.transport !== "cloud"
            }
            onConnected={async () => {
              await q.refetch();
              await status.refetch();
            }}
          />
          {q.data?.whatsapp?.transport === "cloud" &&
            q.data.whatsapp.enabled && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      `Desativar a conexão oficial ${primary ? "da Central" : "nesta subconta"}? O histórico será preservado.`,
                    )
                  )
                    void act("disconnect_whatsapp");
                }}
              >
                Desconectar API oficial {primary ? "da Central" : "da subconta"}
              </Button>
            )}
        </>
      )}
      {kind === "whatsapp" && waTab === "ycloud" && (
        <section className="border rounded-xl p-4 bg-card space-y-3">
          <h3 className="font-semibold">WhatsApp oficial via YCloud</h3>
          <p className="text-sm text-muted-foreground">
            Conecte o número no painel da YCloud (parceira oficial da Meta). Depois, informe aqui o número e a chave da API. A Central registra o recebimento das mensagens sozinha.
          </p>
          <p className="text-sm">
            {q.data?.whatsapp?.transport === "ycloud"
              ? status.data?.connected
                ? "● Conectado · " + status.data.phone
                : q.data.whatsapp.enabled
                  ? "Aguardando o número ficar ativo na YCloud"
                  : "Conexão desativada"
              : q.data?.whatsapp?.enabled
                ? "Outra conexão está ativa. Desconecte-a antes de usar a YCloud."
                : "Nenhuma conexão YCloud configurada."}
          </p>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void act("save_ycloud", { phone: ycPhone, api_key: ycKey });
            }}
          >
            <Input
              aria-label="Número na YCloud"
              autoComplete="off"
              inputMode="tel"
              placeholder="Número com DDI e DDD, ex.: 5531999999999"
              required
              value={ycPhone}
              onChange={(e) => setYcPhone(e.target.value)}
            />
            <Input
              aria-label="Chave da API YCloud"
              type="password"
              autoComplete="new-password"
              placeholder="Chave da API (não será exibida depois de salvar)"
              required
              value={ycKey}
              onChange={(e) => setYcKey(e.target.value)}
            />
            <Button
              disabled={
                busy ||
                !stage ||
                (!!q.data?.whatsapp?.enabled && q.data.whatsapp.transport !== "ycloud")
              }
            >
              Salvar e conectar
            </Button>
          </form>
          {q.data?.whatsapp?.transport === "ycloud" && q.data.whatsapp.enabled && (
            <div className="flex gap-2 flex-wrap">
              <Button variant="outline" disabled={busy} onClick={() => void status.refetch()}>
                Verificar conexão
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Desativar a conexão YCloud ${primary ? "da Central" : "nesta subconta"}? O histórico será preservado.`))
                    void act("disconnect_whatsapp");
                }}
              >
                Desconectar YCloud
              </Button>
            </div>
          )}
        </section>
      )}
      {kind === "whatsapp" && waTab === "qr" && (
        <section className="border rounded-xl p-4 bg-card space-y-3">
          <h3 className="font-semibold">Conexões · WhatsApp por QR Code</h3>
          {(q.data?.whatsapp?.transport ?? "wapi") !== "wapi" &&
            q.data.whatsapp.enabled && (
              <p className="text-sm">
                Uma conexão oficial está ativa. Desconecte-a na outra aba antes de
                configurar o QR Code.
              </p>
            )}
          <p className="text-sm">
            {status.data?.connected && (q.data?.whatsapp?.transport ?? "wapi") === "wapi"
              ? "● Conectado · " + status.data.phone
              : (q.data?.whatsapp?.transport ?? "wapi") !== "wapi"
                ? "Nenhuma conexão por QR Code ativa"
                : q.data?.whatsapp
                  ? "Aguardando conexão do número"
                  : "1. Configure a instância exclusiva · 2. Leia o QR Code · 3. Comece a atender"}
          </p>
          {status.error && (
            <p role="alert" className="text-destructive text-sm">
              Não foi possível conferir a conexão: {status.error.message}
            </p>
          )}
          <p className="text-sm">
            {q.data?.whatsapp && (q.data.whatsapp.transport ?? "wapi") === "wapi"
              ? `Instância: ${q.data.whatsapp.instance_id} · ${q.data.whatsapp.enabled ? "Recebimento ativado" : "Não conectada"}`
              : "Nenhuma instância configurada."}
          </p>
          <details open={!q.data?.whatsapp}>
            <summary className="text-sm cursor-pointer">
              Configurar instância de WhatsApp
            </summary>
            <form
              className="space-y-3 mt-3"
              onSubmit={(e) => {
                e.preventDefault();
                void act("save_whatsapp", {
                  instance_id: instance.trim(),
                  token,
                });
              }}
            >
              <Input
                aria-label="ID da instância WhatsApp"
                autoComplete="off"
                placeholder="ID de uma instância exclusiva desta empresa"
                required
                value={instance}
                onChange={(e) => setInstance(e.target.value)}
              />
              <Input
                aria-label="Token da instância WhatsApp"
                type="password"
                autoComplete="new-password"
                placeholder="Token (não será exibido depois de salvar)"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <Button
                disabled={
                  busy ||
                  !stage ||
                  (!!q.data?.whatsapp?.enabled &&
                    (q.data.whatsapp.transport ?? "wapi") !== "wapi")
                }
              >
                Salvar instância
              </Button>
            </form>
          </details>
          {q.data?.whatsapp && (q.data.whatsapp.transport ?? "wapi") === "wapi" && (
            <div className="flex gap-2 flex-wrap">
              <Button
                disabled={busy}
                onClick={() => void act("connect_whatsapp")}
              >
                {status.data?.connected
                  ? "Verificar conexão"
                  : "Ler QR Code aqui"}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      `Desativar o recebimento ${primary ? "da Central" : "desta subconta"}? O histórico será preservado.`,
                    )
                  )
                    void act("disconnect_whatsapp");
                }}
              >
                Desconectar {primary ? "da Central" : "da subconta"}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void act("generate_whatsapp_pair_link")}
              >
                Gerar link de conexão
              </Button>
            </div>
          )}
          {pairLink && (
            <div className="rounded-lg border p-3 space-y-2">
              <label className="block text-sm">
                Link de conexão · válido por 15 minutos
                <Input
                  aria-label="Link de conexão WhatsApp"
                  readOnly
                  value={pairLink}
                />
              </label>
              <p className="text-xs text-muted-foreground">
                Envie para quem vai escanear. O link permite somente conectar o
                número e é invalidado ao gerar outro.
              </p>
            </div>
          )}
          <Dialog
            open={!!qr}
            onOpenChange={(open) => {
              if (!open) setQr(null);
            }}
          >
            <DialogContent className="max-w-sm">
              <DialogHeader>
                <DialogTitle>Conectar WhatsApp</DialogTitle>
                <DialogDescription>
                  No celular, abra WhatsApp → Aparelhos conectados → Conectar
                  aparelho. Escaneie este código.
                </DialogDescription>
              </DialogHeader>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              {qr && (
                <img
                  src={qr}
                  alt={`QR Code para conectar o WhatsApp ${primary ? "da Central" : "da subconta"}`}
                  className="w-64 max-w-full mx-auto bg-white p-3 rounded-lg"
                />
              )}
              <p className="text-xs text-muted-foreground" role="status">
                Conferindo a conexão automaticamente. Se o código expirar,
                atualize abaixo.
              </p>
              <Button
                disabled={busy}
                onClick={() => void act("connect_whatsapp")}
              >
                {busy ? "Gerando código…" : "Atualizar QR Code"}
              </Button>
            </DialogContent>
          </Dialog>
          <p className="text-xs text-muted-foreground">
            Os eventos recebidos e os enviados pelo telefone entram nas
            conversas pelo webhook de mensagens e de envio. O histórico anterior
            à ativação não é importado por este módulo.
          </p>
        </section>
      )}
      {kind === "whatsapp" && <WorkspaceWhatsAppOptOut workspace={workspace} />}
      {kind === "google" && (
        <section className="border rounded-xl p-4 bg-card space-y-3">
          <h3 className="font-semibold">Google Agenda</h3>
          <p className="text-sm">
            {q.data?.google?.connected
              ? "Conectada à agenda principal desta empresa."
              : "Nenhuma conta Google conectada nesta empresa."}
          </p>
          <p className="text-xs text-muted-foreground">
            Agendamentos são enviados à agenda principal conectada. Os horários
            ocupados no Google são bloqueados no link público. A atualização do
            Google ocorre em até um minuto.
          </p>
          <div className="flex gap-2 flex-wrap">
            <Button
              disabled={busy || !q.data?.google?.configured}
              onClick={() => void act("google_connect")}
            >
              Conectar Google Agenda
            </Button>
            {q.data?.google?.connected && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void act("google_disconnect")}
              >
                Desconectar Google
              </Button>
            )}
          </div>
          {!q.data?.google?.configured && (
            <p className="text-sm text-muted-foreground">
              A conexão com o Google Agenda ainda não está disponível. Entre em
              contato com o responsável pela sua conta para ativá-la.
            </p>
          )}
        </section>
      )}
      {kind === "webhook" && (
        <section className="border rounded-xl p-4 bg-card space-y-3">
          <h3 className="font-semibold">Webhook externo</h3>
          <p className="text-sm text-muted-foreground">
            Receba contatos de outras fontes e dispare o gatilho “Webhook
            externo”. Mantenha o endereço em segredo.
          </p>
          <div className="flex gap-2 flex-wrap">
            <Button
              disabled={busy || !stage}
              onClick={() => void act("save_webhook", { enabled: true })}
            >
              Ativar nesta etapa
            </Button>
            {q.data?.webhook && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void act("save_webhook", { enabled: false })}
              >
                Desativar
              </Button>
            )}
          </div>
          {q.data?.webhook && (
            <>
              <Input
                aria-label="Endereço do webhook externo"
                readOnly
                value={q.data.webhook.url}
              />
              <p className="text-xs">
                {q.data.webhook.enabled ? "Ativo" : "Desativado"} · POST JSON
                com request_id único por envio:
              </p>
              <pre className="text-xs bg-muted rounded-lg p-3 overflow-x-auto">
                {
                  '{\n  "request_id": "UUID-do-envio",\n  "contact": {"name": "Nome", "phone": "5511999999999", "email": ""}\n}'
                }
              </pre>
            </>
          )}
        </section>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {error && !qr && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
