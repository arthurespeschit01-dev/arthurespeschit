-- service_role precisa executar a leitura da base de conhecimento (atendimento e teste da IA)
grant execute on function agency_private.workspace_ai_knowledge_text(uuid) to service_role;
grant usage on schema agency_private to service_role;
