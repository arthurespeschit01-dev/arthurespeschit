-- Conta da agência: card de formulário (base antiga) chega à base nova com origem 'form'.
-- bridge_agency_crm saía por pg_trigger_depth()>1, então cards criados dentro de gatilhos não sincronizavam.
-- Agora a guarda é uma flag própria (agency.workspace_bridge), ligada só enquanto a ponte nova→antiga escreve.

CREATE OR REPLACE FUNCTION agency_private.bridge_agency_crm()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$declare u uuid;begin
 -- Ignora só o eco da ponte nova→antiga (flag própria): por profundidade de gatilho, o card criado pelo formulário não chegava à base nova.
 if current_setting('agency.workspace_bridge',true)='true' then return coalesce(new,old);end if;
 u:=case when tg_op='DELETE' then old.user_id else new.user_id end;
 if tg_op='DELETE' then
  if tg_table_name='agency_pipeline_cards' then delete from public.agency_workspace_leads where id=old.id and workspace_id=(select workspace_id from agency_private.agency_account_workspaces where owner_user_id=u);
  elsif tg_table_name='agency_pipeline_stages' then delete from public.agency_workspace_stages where id=old.id and workspace_id=(select workspace_id from agency_private.agency_account_workspaces where owner_user_id=u);
  elsif tg_table_name='agency_pipelines' then delete from public.agency_workspace_pipelines where id=old.id and workspace_id=(select workspace_id from agency_private.agency_account_workspaces where owner_user_id=u);end if;
 else perform agency_private.sync_agency_account_crm(u);end if;
 return coalesce(new,old);end;$function$;

CREATE OR REPLACE FUNCTION agency_private.bridge_workspace_agency_crm()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$declare u uuid;w uuid;prior text;begin
 if pg_trigger_depth()>1 or current_setting('agency.primary_import',true)='true' then return coalesce(new,old);end if;
 w:=case when tg_op='DELETE' then old.workspace_id else new.workspace_id end;
 select owner_user_id into u from agency_private.agency_account_workspaces where workspace_id=w;
 if u is null then return coalesce(new,old);end if;
 prior:=current_setting('agency.workspace_bridge',true);
 perform set_config('agency.workspace_bridge','true',true);
 if tg_table_name='agency_workspace_pipelines' then
  if tg_op='DELETE' then delete from public.agency_pipelines where id=old.id and user_id=u and area='comercial';
  else
   if length(new.name)>100 then raise exception 'Informe entre 1 e 100 caracteres para o funil da Central.';end if;
   insert into public.agency_pipelines(id,user_id,area,name) values(new.id,u,'comercial',new.name)
   on conflict(id) do update set name=excluded.name where agency_pipelines.user_id=u and agency_pipelines.area='comercial';
  end if;
 elsif tg_table_name='agency_workspace_stages' then
  if tg_op='DELETE' then delete from public.agency_pipeline_stages s where s.id=old.id and s.user_id=u and exists(select 1 from public.agency_pipelines p where p.id=s.pipeline_id and p.user_id=u and p.area='comercial');
  else
   if length(new.name)>80 then raise exception 'Informe entre 1 e 80 caracteres para a etapa da Central.';end if;
   if not exists(select 1 from public.agency_pipelines where id=new.pipeline_id and user_id=u and area='comercial') then raise exception 'Funil da conta inválido.';end if;
   insert into public.agency_pipeline_stages(id,user_id,pipeline_id,name,color,position,outcome) values(new.id,u,new.pipeline_id,new.name,new.color,new.position,case new.kind when 'won' then 'won' when 'lost' then 'lost' else 'in_progress' end)
   on conflict(id) do update set name=excluded.name,color=excluded.color,position=excluded.position,outcome=case when new.kind='open' and agency_pipeline_stages.outcome='completed' then 'completed' else excluded.outcome end where agency_pipeline_stages.user_id=u and agency_pipeline_stages.pipeline_id=new.pipeline_id;
  end if;
 elsif tg_table_name='agency_workspace_leads' then
  if tg_op='DELETE' then delete from public.agency_pipeline_cards where id=old.id and user_id=u;
  else
   insert into public.agency_pipelines(id,user_id,area,name) select id,u,'comercial',left(name,100) from public.agency_workspace_pipelines where id=new.pipeline_id and workspace_id=w on conflict(id) do nothing;
   insert into public.agency_pipeline_stages(id,user_id,pipeline_id,name,color,position,outcome) select id,u,pipeline_id,left(name,80),color,position,case kind when 'won' then 'won' when 'lost' then 'lost' else 'in_progress' end from public.agency_workspace_stages where id=new.stage_id and workspace_id=w on conflict(id) do nothing;
   if not exists(select 1 from public.agency_pipeline_stages s join public.agency_pipelines p on p.id=s.pipeline_id and p.user_id=s.user_id where s.id=new.stage_id and s.pipeline_id=new.pipeline_id and s.user_id=u and p.area='comercial') then raise exception 'Funil da conta inválido.';end if;
   insert into public.agency_pipeline_cards(id,user_id,pipeline_id,stage_id,title,phone,notes,value) values(new.id,u,new.pipeline_id,new.stage_id,new.name,new.phone,new.notes,new.value)
   on conflict(id) do update set pipeline_id=excluded.pipeline_id,stage_id=excluded.stage_id,title=excluded.title,phone=excluded.phone,notes=excluded.notes,value=excluded.value where agency_pipeline_cards.user_id=u and (agency_pipeline_cards.pipeline_id,agency_pipeline_cards.stage_id,agency_pipeline_cards.title,agency_pipeline_cards.phone,agency_pipeline_cards.notes,agency_pipeline_cards.value) is distinct from (excluded.pipeline_id,excluded.stage_id,excluded.title,excluded.phone,excluded.notes,excluded.value);
  end if;
 end if;
 perform set_config('agency.workspace_bridge',coalesce(prior,''),true);
 return coalesce(new,old);end;$function$;

CREATE OR REPLACE FUNCTION agency_private.sync_agency_account_crm(p_owner uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$declare w uuid;prior text;begin
 select workspace_id into w from agency_private.agency_account_workspaces where owner_user_id=p_owner;
 if w is null then return;end if;
 prior:=current_setting('agency.primary_import',true);
 perform set_config('agency.primary_import','true',true);
 set constraints all deferred;
 insert into public.agency_workspace_pipelines(id,workspace_id,name) select id,w,name from public.agency_pipelines where user_id=p_owner and area='comercial'
 on conflict(id) do update set name=excluded.name where agency_workspace_pipelines.workspace_id=w and agency_workspace_pipelines.name is distinct from excluded.name;
 insert into public.agency_workspace_stages(id,workspace_id,pipeline_id,name,position,color,kind)
 select s.id,w,s.pipeline_id,s.name,s.position,s.color,case public.agency_stage_outcome(s.outcome,s.name) when 'won' then 'won' when 'lost' then 'lost' else 'open' end
 from public.agency_pipeline_stages s join public.agency_pipelines p on p.id=s.pipeline_id and p.user_id=s.user_id where s.user_id=p_owner and p.area='comercial'
 on conflict(id) do update set name=excluded.name,position=excluded.position,color=excluded.color,kind=excluded.kind where agency_workspace_stages.workspace_id=w;
 insert into public.agency_workspace_leads(id,workspace_id,pipeline_id,stage_id,name,phone,notes,value,source_type,source_id)
 select c.id,w,c.pipeline_id,c.stage_id,c.title,c.phone,c.notes,c.value,case when c.source_type in ('form','whatsapp') then c.source_type else 'manual' end,case when c.source_type='form' then c.form_response_id::text end from public.agency_pipeline_cards c join public.agency_pipelines p on p.id=c.pipeline_id and p.user_id=c.user_id where c.user_id=p_owner and p.area='comercial'
 on conflict(id) do update set pipeline_id=excluded.pipeline_id,stage_id=excluded.stage_id,name=excluded.name,phone=excluded.phone,notes=excluded.notes,value=excluded.value,
  source_type=case when excluded.source_type='form' and agency_workspace_leads.source_type='manual' then 'form' else agency_workspace_leads.source_type end,
  source_id=coalesce(agency_workspace_leads.source_id,excluded.source_id)
 where agency_workspace_leads.workspace_id=w and ((agency_workspace_leads.pipeline_id,agency_workspace_leads.stage_id,agency_workspace_leads.name,agency_workspace_leads.phone,agency_workspace_leads.notes,agency_workspace_leads.value) is distinct from (excluded.pipeline_id,excluded.stage_id,excluded.name,excluded.phone,excluded.notes,excluded.value) or (excluded.source_type='form' and agency_workspace_leads.source_type='manual'));
 perform set_config('agency.primary_import',coalesce(prior,''),true);
end;$function$;

-- Uma vez: corrige a origem dos leads de formulário que entraram como 'manual' (não apaga nada).
select agency_private.sync_agency_account_crm(owner_user_id) from agency_private.agency_account_workspaces;
