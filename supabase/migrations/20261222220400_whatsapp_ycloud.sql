-- WhatsApp oficial via YCloud (parceiro oficial da Meta): a subconta informa a chave da API e o número
-- já conectado no painel da YCloud. instance_id = número (só dígitos), token = chave, waba_id = conta WhatsApp.
alter table agency_private.workspace_whatsapp drop constraint workspace_whatsapp_transport_check;
alter table agency_private.workspace_whatsapp add constraint workspace_whatsapp_transport_check check (transport = any (array['wapi','cloud','ycloud']));
alter table agency_private.workspace_whatsapp add column if not exists ycloud_secret text;

create or replace function public.agency_workspace_ycloud_save(p_workspace uuid, p_phone text, p_key text, p_waba text, p_pipeline uuid default null, p_stage uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare r jsonb;
begin
  if p_phone !~ '^[0-9]{10,15}$' or coalesce(p_key,'')='' then raise exception 'Informe o número e a chave da YCloud.'; end if;
  insert into agency_private.workspace_whatsapp(workspace_id,instance_id,token,waba_id,transport,enabled,pipeline_id,stage_id)
  values(p_workspace,p_phone,p_key,p_waba,'ycloud',true,p_pipeline,p_stage)
  on conflict(workspace_id) do update set instance_id=excluded.instance_id,token=excluded.token,waba_id=excluded.waba_id,transport='ycloud',enabled=true,
    cloud_phone_id=null,coexistence=false,active_account_id=null,pipeline_id=excluded.pipeline_id,stage_id=excluded.stage_id,
    webhook_secret=case when workspace_whatsapp.instance_id=excluded.instance_id then workspace_whatsapp.webhook_secret else replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','') end;
  select to_jsonb(c) into r from agency_private.workspace_whatsapp c where workspace_id=p_workspace;
  return r;
end $f$;

create or replace function public.agency_workspace_ycloud_secret(p_workspace uuid, p_secret text)
returns void language sql security definer set search_path='' as $f$
  update agency_private.workspace_whatsapp set ycloud_secret=p_secret where workspace_id=p_workspace and transport='ycloud';
$f$;

revoke all on function public.agency_workspace_ycloud_save(uuid,text,text,text,uuid,uuid), public.agency_workspace_ycloud_secret(uuid,text) from public, anon, authenticated;
grant execute on function public.agency_workspace_ycloud_save(uuid,text,text,text,uuid,uuid), public.agency_workspace_ycloud_secret(uuid,text) to service_role;
