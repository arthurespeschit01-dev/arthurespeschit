-- service_role (funções da Central) precisa ler e gravar a configuração da IA e as conversas
grant select,insert,update on agency_private.workspace_ai_agents to service_role;
grant select,insert,update on public.agency_workspace_ai_threads to service_role;
