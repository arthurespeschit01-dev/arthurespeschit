import AgencyWorkspaceSettings from "@/components/AgencyWorkspaceSettings";
import { useLocation } from "react-router-dom";
import { AgencyCommercialView } from "@/pages/PilotWorkspaces";
import AgencyCalendar from "@/components/AgencyCalendar";
import AgencyForms from "@/components/AgencyForms";
import { useAgencyWorkspace } from "@/hooks/useAgencyWorkspace";
// Dashboard, CRM e Conversas da agência: os dados da conta principal (conversas + formulários), dentro do layout da Central.
function AccountCrm({ section }: { section: "dashboard" | "crm" | "conversas" }) {
  const context = useAgencyWorkspace();
  if (context.isPending) return <p role="status">Carregando o comercial…</p>;
  if (context.error || !context.data)
    return <p role="alert">Não foi possível abrir o comercial da conta principal.</p>;
  return <AgencyCommercialView key={context.data} workspaceId={context.data} section={section} />;
}
export default function Comercial() {
  const section = useLocation().pathname.split("/")[2];
  // Conversas ligadas ao CRM da conta (etapa, "Adicionar ao CRM", abrir lead).
  if (section === "conversas") return <AccountCrm section="conversas" />;
  if (section === "formularios") return <AgencyForms />;
  if (section === "agendamentos") return <AgencyCalendar />;
  if (section === "funis")
    return <AgencyWorkspaceSettings section="funis" commercial />;
  if (section === "crm") return <AccountCrm section="crm" />;
  return <AccountCrm section="dashboard" />;
}
