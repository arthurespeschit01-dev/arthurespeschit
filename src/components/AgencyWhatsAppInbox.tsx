import { Link } from "react-router-dom";
import { useAgencyWorkspace } from "@/hooks/useAgencyWorkspace";
import { Button } from "@/components/ui/button";
import WorkspaceConversations from "./pilot/WorkspaceConversations";
// Conexão anterior (W-API) saiu da tela em 29/12/2026: só o número conectado pela YCloud.
export default function AgencyWhatsAppInbox() {
  const context = useAgencyWorkspace();
  if (context.error)
    return (
      <div role="alert" className="space-y-3">
        <p>Não foi possível abrir as conversas. Tente novamente.</p>
        <Button onClick={() => void context.refetch()}>Tentar novamente</Button>
      </div>
    );
  if (context.isPending) return <p role="status">Carregando WhatsApp da Central…</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h1 className="text-2xl font-bold">WhatsApp da Central</h1>
        <Button asChild variant="outline">
          <Link to="/configuracoes/whatsapp">Configurar WhatsApp</Link>
        </Button>
      </div>
      <WorkspaceConversations key={context.data} workspace={context.data!} write />
    </div>
  );
}
