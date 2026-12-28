-- CRM pronto para o 1º cliente: filtro de entrada de lead no WhatsApp,
-- cliente ↔ subconta, ponte do formulário da agência e agente de IA de pré-qualificação.

-- 1) Filtro de entrada: só vira lead novo quem veio de anúncio, link rastreado ou frase de entrada.
alter table agency_private.workspace_whatsapp_preferences
  add column if not exists lead_filter boolean not null default true,
  add column if not exists lead_phrases jsonb;

create or replace function agency_private.norm_text(t text) returns text
language sql immutable set search_path='' as $$
  select regexp_replace(lower(translate(coalesce(t,''),
    'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç',
    'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc')),'\s+',' ','g')
$$;

create or replace function agency_private.default_lead_phrases() returns jsonb
language sql immutable set search_path='' as $$
  select '["vim pelo site","vim pelo anúncio","vim pelo instagram","vim pelo facebook","vim pelo google"]'::jsonb
$$;

create or replace function agency_private.whatsapp_lead_filter_on(p_workspace uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((select lead_filter from agency_private.workspace_whatsapp_preferences where workspace_id=p_workspace),true)
$$;

create or replace function agency_private.whatsapp_lead_allowed(p_workspace uuid, p_body text) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare r agency_private.workspace_whatsapp_preferences;b text:=agency_private.norm_text(p_body);begin
  select * into r from agency_private.workspace_whatsapp_preferences where workspace_id=p_workspace;
  if r.workspace_id is not null and not r.lead_filter then return true;end if;
  return exists(select 1 from jsonb_array_elements_text(coalesce(r.lead_phrases,agency_private.default_lead_phrases())) x
    where length(trim(x))>0 and position(agency_private.norm_text(trim(x)) in b)>0);
end$$;

do $$declare d text;n text;begin
  d:=pg_get_functiondef('public.agency_workspace_ingest_message'::regproc);
  n:=replace(d,'capture boolean:=true;','capture boolean:=null;');
  n:=replace(n,' if not coalesce((p_event->>''isGroup'')::boolean,false) then if capture then',
    ' if capture is null then capture:=p_event->>''direction''=''entrada'' and agency_private.whatsapp_lead_allowed(p_workspace,p_event->>''body'');end if;'
    ||E'\n'||' if not coalesce((p_event->>''isGroup'')::boolean,false) then if capture then');
  if n=d or position('whatsapp_lead_allowed' in n)=0 or position('capture boolean:=null' in n)=0 then raise exception 'ingest_message: trecho não encontrado';end if;
  execute n;

  d:=pg_get_functiondef('public.agency_workspace_finish_message'::regproc);
  n:=replace(d,'if m.lead_id is null and m.phone not like ''%@g.us'' then m.lead_id:=agency_private.capture_contact(m.workspace_id,c.pipeline_id,c.stage_id,m.phone,m.phone,'''',''whatsapp'',p_provider);end if;',
    'if m.lead_id is null and m.phone not like ''%@g.us'' then select id into m.lead_id from public.agency_workspace_leads where workspace_id=m.workspace_id and agency_private.contact_key(phone,email)=agency_private.contact_key(m.phone,'''') limit 1;if m.lead_id is null and not agency_private.whatsapp_lead_filter_on(m.workspace_id) then m.lead_id:=agency_private.capture_contact(m.workspace_id,c.pipeline_id,c.stage_id,m.phone,m.phone,'''',''whatsapp'',p_provider);end if;end if;');
  n:=replace(n,'''direction'',''saida'',''first_contact''',
    '''direction'',''saida'',''sender'',case when m.node_id=''ai_agent'' then ''ai'' when m.run_id is not null then ''flow'' else ''team'' end,''first_contact''');
  if position('whatsapp_lead_filter_on' in n)=0 or position('''sender''' in n)=0 then raise exception 'finish_message: trecho não encontrado';end if;
  execute n;

  d:=pg_get_functiondef('public.agency_workspace_whatsapp_preferences'::regproc);
  n:=replace(d,'insert into agency_private.workspace_whatsapp_preferences(workspace_id,optout_enabled,phrases) values(p_workspace,(p_values->>''optout_enabled'')::boolean,p_values->''phrases'') on conflict(workspace_id) do update set optout_enabled=excluded.optout_enabled,phrases=excluded.phrases;',
    'if p_values ? ''lead_phrases'' and (jsonb_typeof(p_values->''lead_phrases'') is distinct from ''array'' or jsonb_array_length(p_values->''lead_phrases'')>50 or exists(select 1 from jsonb_array_elements(p_values->''lead_phrases'') x where jsonb_typeof(x)<>''string'' or length(trim(x#>>''{}'')) not between 3 and 100)) then raise exception ''Informe até 50 frases de entrada, com 3 a 100 caracteres cada.'';end if;'
    ||'insert into agency_private.workspace_whatsapp_preferences(workspace_id,optout_enabled,phrases,lead_filter,lead_phrases) values(p_workspace,(p_values->>''optout_enabled'')::boolean,p_values->''phrases'',coalesce((p_values->>''lead_filter'')::boolean,true),p_values->''lead_phrases'') on conflict(workspace_id) do update set optout_enabled=excluded.optout_enabled,phrases=excluded.phrases,lead_filter=excluded.lead_filter,lead_phrases=coalesce(excluded.lead_phrases,agency_private.workspace_whatsapp_preferences.lead_phrases);');
  n:=replace(n,'return jsonb_build_object(''optout_enabled'',r.optout_enabled,''phrases'',r.phrases);',
    'return jsonb_build_object(''optout_enabled'',r.optout_enabled,''phrases'',r.phrases,''lead_filter'',coalesce(r.lead_filter,true),''lead_phrases'',coalesce(r.lead_phrases,agency_private.default_lead_phrases()));');
  if position('lead_filter' in n)=0 or position('''lead_phrases'',coalesce' in n)=0 then raise exception 'whatsapp_preferences: trecho não encontrado';end if;
  execute n;

  -- Formulário antigo da agência: espelha o card no CRM da agência (a ponte sai cedo dentro de trigger).
  d:=pg_get_functiondef('public.agency_import_form_lead'::regproc);
  if position('sync_agency_account_crm' in d)=0 then
    n:=replace(d,'returning id into v_card;'||E'\n'||' return v_card;','returning id into v_card;'||E'\n'||' perform agency_private.sync_agency_account_crm(r.user_id);'||E'\n'||' return v_card;');
    if n=d then raise exception 'import_form_lead: trecho não encontrado';end if;
    execute n;
  end if;
end$$;

-- 2) Cliente da agência ↔ subconta
alter table public.agency_client_workspaces add column if not exists client_id uuid unique references public.clients(id) on delete set null;
grant select(client_id),update(client_id) on public.agency_client_workspaces to authenticated;
create or replace function agency_private.validate_workspace_client() returns trigger
language plpgsql security definer set search_path='' as $$begin
  if new.client_id is distinct from old.client_id and auth.uid() is not null and auth.uid()<>new.owner_user_id then
    raise exception 'Só o dono da agência vincula o cliente.';end if;
  if new.client_id is not null and new.client_id is distinct from old.client_id
     and not exists(select 1 from public.clients c where c.id=new.client_id and c.user_id=new.owner_user_id) then
    raise exception 'Cliente inválido para esta subconta.';end if;
  return new;end$$;
drop trigger if exists workspace_client_guard on public.agency_client_workspaces;
create trigger workspace_client_guard before insert or update of client_id on public.agency_client_workspaces
  for each row execute function agency_private.validate_workspace_client();

