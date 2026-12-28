import { type WorkspaceStage } from "@/lib/clientWorkspaces";
import WorkspaceIntegrations from "./pilot/WorkspaceIntegrations";
// WhatsApp da conta da agência: só a conexão oficial via YCloud.
export default function AgencyWhatsAppSettings({
  workspace,
  stages,
  manage,
}: {
  workspace: string;
  stages: WorkspaceStage[];
  manage: boolean;
}) {
  return (
    <WorkspaceIntegrations
      workspace={workspace}
      stages={stages}
      manage={manage}
      primary
    />
  );
}
