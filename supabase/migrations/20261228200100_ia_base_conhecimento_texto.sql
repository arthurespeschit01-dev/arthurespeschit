-- Texto da base de conhecimento para o teste de conversa
do $$declare d text;n text;begin
  d:=pg_get_functiondef('public.agency_workspace_ai_knowledge'::regproc);
  n:=replace(d,'  elsif p_action<>''list'' then raise exception ''Ação inválida.'';end if;',
    '  elsif p_action=''text'' then return to_jsonb(agency_private.workspace_ai_knowledge_text(p_workspace));
  elsif p_action<>''list'' then raise exception ''Ação inválida.'';end if;');
  if n=d then raise exception 'ai_knowledge: trecho não encontrado';end if;
  execute n;
end$$;
