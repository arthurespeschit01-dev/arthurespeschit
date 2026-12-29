import AgencyWorkspaceSettings from "@/components/AgencyWorkspaceSettings";
import AgencyWhatsAppInbox from "@/components/AgencyWhatsAppInbox";
import { Navigate, useLocation } from "react-router-dom";
import AgencyCalendar from "@/components/AgencyCalendar";
import AgencyForms from "@/components/AgencyForms";
import { useAgencyWorkspace } from "@/hooks/useAgencyWorkspace";
// Dashboard e CRM da agência usam o CRM da conta principal: leads de conversas e de formulários juntos.
function AccountCrm({ section }: { section: "dashboard" | "crm" }) {
  const context = useAgencyWorkspace();
  if (context.isPending) return <p role="status">Carregando o comercial…</p>;
  if (context.error || !context.data)
    return <p role="alert">Não foi possível abrir o comercial da conta principal.</p>;
  return <Navigate to={`/conta/${context.data}/${section}`} replace />;
}
export default function Comercial() {
  const section = useLocation().pathname.split("/")[2];
  if (section === "conversas") return <AgencyWhatsAppInbox />;
  if (section === "formularios") return <AgencyForms />;
  if (section === "agendamentos") return <AgencyCalendar />;
  if (section === "funis")
    return <AgencyWorkspaceSettings section="funis" commercial />;
  if (section === "crm") return <AccountCrm section="crm" />;
  return <AccountCrm section="dashboard" />;
}
