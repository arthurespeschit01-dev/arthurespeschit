-- Exige 2FA (aal2) nas funções que mudam acesso, papéis, MCP e dados, quando chamadas por usuário logado.
-- Chamadas de service_role (workers, cron, MCP) passam direto.
create or replace function agency_private.require_aal2() returns void language plpgsql stable set search_path='' as $f$
begin
  if coalesce(auth.role(),'')='authenticated' and coalesce(auth.jwt()->>'aal','aal1')<>'aal2' then
    raise exception 'Confirme o login com o código de 2 fatores para continuar.' using errcode='42501';
  end if;
end $f$;
revoke all on function agency_private.require_aal2() from public, anon;
grant execute on function agency_private.require_aal2() to authenticated, service_role;

do $$
declare r record; d text; i int; body text;
begin
  for r in select p.oid from pg_proc p
    where p.pronamespace='agency_private'::regnamespace
      and p.proname in ('mcp_manage','manage_workspace_member','set_workspace_member_role','assign_workspace_role','save_workspace_role','workspace_undo_lead','account_calendar','initialize_workspace_owner','accept_workspace_invite')
      and p.prosrc !~ 'require_aal2'
  loop
    d := pg_get_functiondef(r.oid);
    i := strpos(d, '$function$') + length('$function$');
    body := regexp_replace(substr(d, i), '\mbegin\M', 'begin perform agency_private.require_aal2();', 'i');
    execute substr(d, 1, i - 1) || body;
  end loop;
end $$;
