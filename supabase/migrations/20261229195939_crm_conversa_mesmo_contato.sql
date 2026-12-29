-- Conversas e leads ligados ao contato (telefone com e sem o 9 = mesmo contato, via contact_key).
-- 1) ingest: direção anterior e primeiro contato pela chave do contato; o lead sobe no CRM a cada mensagem.
-- 2) finish: primeiro contato pela chave; o lead sobe no CRM quando a equipe responde.
-- 3) métricas de conversas agrupadas pela chave do contato.
-- 4) mensagens antigas do contato se ligam ao lead criado depois.
-- (O updated_at do lead já é atualizado em todo update pelo gatilho pilot_lead_identity.)

CREATE OR REPLACE FUNCTION public.agency_workspace_ingest_message(p_workspace uuid, p_account uuid, p_event jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$declare c agency_private.workspace_whatsapp;l uuid;m uuid;first_contact boolean;starts_burst boolean;attrs jsonb;ref text;previous_direction text;link public.agency_workspace_tracking_links;target public.agency_workspace_stages;ad agency_private.workspace_ad_destinations;capture boolean:=null;begin
 select * into c from agency_private.workspace_whatsapp where workspace_id=p_workspace and enabled and active_account_id=p_account for update;if c.workspace_id is null then raise exception 'Conexão inativa.';end if;
 if not exists(select 1 from public.agency_client_workspaces w  where w.id=p_workspace and w.status='active') then raise exception 'Subconta indisponível.';end if;
 select id into m from public.agency_workspace_messages where account_id=p_account and provider_id=p_event->>'providerId';if m is not null then return m;end if;
 select direction into previous_direction from public.agency_workspace_messages where workspace_id=p_workspace and account_id=p_account and agency_private.contact_key(phone,'')=agency_private.contact_key(p_event->>'phone','') and created_at<=coalesce((p_event->>'createdAt')::timestamptz,now()) order by created_at desc limit 1;starts_burst:=(p_event->>'direction'='entrada' and (previous_direction is null or previous_direction='saida'));
 first_contact:=not exists(select 1 from public.agency_workspace_messages where workspace_id=p_workspace and account_id=p_account and agency_private.contact_key(phone,'')=agency_private.contact_key(p_event->>'phone',''));
 attrs:=coalesce(p_event->'attribution','{}');ref:=coalesce(nullif(attrs->>'cg_ref',''),(regexp_match(coalesce(p_event->>'body',''),'(?i)CG-([a-f0-9]{16})'))[1]);
 select t.* into link from public.agency_workspace_tracking_links t join public.agency_workspace_tracking_clicks x on x.link_id=t.id and x.workspace_id=t.workspace_id where x.workspace_id=p_workspace and (x.click_ref=lower(ref) or x.id::text=attrs->>'cg_click') and t.enabled limit 1;
 if link.id is not null then capture:=link.capture_lead;select * into target from public.agency_workspace_stages where workspace_id=p_workspace and id=link.stage_id;
 elsif attrs->>'utm_source'='meta' or coalesce(attrs->>'ctwa_clid','')<>'' then select * into ad from agency_private.workspace_ad_destinations where workspace_id=p_workspace;capture:=coalesce(ad.create_leads,true);select * into target from public.agency_workspace_stages where workspace_id=p_workspace and id=ad.stage_id;end if;
 if capture is null then capture:=p_event->>'direction'='entrada' and agency_private.whatsapp_lead_allowed(p_workspace,p_event->>'body');end if;
 if not coalesce((p_event->>'isGroup')::boolean,false) then if capture then l:=agency_private.capture_contact(p_workspace,coalesce(target.pipeline_id,c.pipeline_id),coalesce(target.id,c.stage_id),coalesce(nullif(p_event->>'contactName',''),p_event->>'phone'),p_event->>'phone','','whatsapp',p_event->>'providerId');else select id into l from public.agency_workspace_leads where workspace_id=p_workspace and agency_private.contact_key(phone,email)=agency_private.contact_key(p_event->>'phone','') limit 1;end if;end if;
 attrs:=coalesce(p_event->'attribution','{}');ref:=(regexp_match(coalesce(p_event->>'body',''),'(?i)CG-([a-f0-9]{16})'))[1];if ref is not null then attrs:=attrs||jsonb_build_object('cg_ref',lower(ref));end if;
 if l is not null then perform agency_private.attach_workspace_click(p_workspace,l,attrs);select attributes into attrs from public.agency_workspace_leads where id=l and workspace_id=p_workspace;end if;
 insert into public.agency_workspace_messages(workspace_id,account_id,provider_id,phone,contact_name,is_group,sender_name,direction,body,kind,lead_id,created_at) values(p_workspace,p_account,p_event->>'providerId',p_event->>'phone',p_event->>'contactName',coalesce((p_event->>'isGroup')::boolean,false),p_event->>'senderName',p_event->>'direction',p_event->>'body',coalesce(p_event->>'kind','texto'),l,coalesce((p_event->>'createdAt')::timestamptz,now())) returning id into m;
 if l is not null then update public.agency_workspace_leads set updated_at=now() where id=l and workspace_id=p_workspace;end if;
 if link.id is not null then update public.agency_workspace_tracking_clicks set conversation_at=coalesce(conversation_at,coalesce((p_event->>'createdAt')::timestamptz,now())),account_id=p_account where workspace_id=p_workspace and link_id=link.id and (click_ref=lower(ref) or id::text=attrs->>'cg_click');end if;
 perform agency_private.emit_workspace_event(p_workspace,'message_received',l,p_event->>'providerId',jsonb_build_object('message',case when p_event->>'body' in ('[imagem]','[audio]','[video]','[documento]') then '' else p_event->>'body' end,'kind',coalesce(p_event->>'kind','texto'),'direction',p_event->>'direction','first_contact',first_contact,'starts_burst',starts_burst,'account_id',p_account,'phone',p_event->>'phone','message_at',coalesce(p_event->>'createdAt',now()::text),'message_id',m,'attribution',attrs));return m;
end;$function$;

CREATE OR REPLACE FUNCTION public.agency_workspace_finish_message(p_id uuid, p_status text, p_provider text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$declare m public.agency_workspace_message_outbox;c agency_private.workspace_whatsapp;first_contact boolean;begin
 if p_status not in ('sent','failed','uncertain') then raise exception 'Status inválido.';end if;
 select * into m from public.agency_workspace_message_outbox where id=p_id and status='sending' for update;if m.id is null then return;end if;
 if p_status='sent' and coalesce(p_provider,'')='' then raise exception 'Confirmação ausente.';end if;
 if p_status='sent' then
 select * into c from agency_private.workspace_whatsapp where workspace_id=m.workspace_id;
 if m.lead_id is null and m.phone not like '%@g.us' then select id into m.lead_id from public.agency_workspace_leads where workspace_id=m.workspace_id and agency_private.contact_key(phone,email)=agency_private.contact_key(m.phone,'') limit 1;if m.lead_id is null and not agency_private.whatsapp_lead_filter_on(m.workspace_id) then m.lead_id:=agency_private.capture_contact(m.workspace_id,c.pipeline_id,c.stage_id,m.phone,m.phone,'','whatsapp',p_provider);end if;end if;
 first_contact:=not exists(select 1 from public.agency_workspace_messages where workspace_id=m.workspace_id and account_id=m.account_id and agency_private.contact_key(phone,'')=agency_private.contact_key(m.phone,''));
 perform agency_private.emit_workspace_event(m.workspace_id,'message_received',m.lead_id,p_provider,jsonb_build_object('message',m.body,'direction','saida','sender',case when m.node_id='ai_agent' then 'ai' when m.run_id is not null then 'flow' else 'team' end,'first_contact',first_contact,'account_id',m.account_id,'phone',m.phone,'message_at',now(),'attribution',coalesce((select attributes from public.agency_workspace_leads where id=m.lead_id and workspace_id=m.workspace_id),'{}')));
 insert into public.agency_workspace_messages(workspace_id,account_id,provider_id,phone,direction,body,lead_id,is_group,media_path) values(m.workspace_id,m.account_id,p_provider,m.phone,'saida',m.body,m.lead_id,m.phone like '%@g.us',m.media_path) on conflict(account_id,provider_id) do nothing;
 if m.lead_id is not null then update public.agency_workspace_leads set updated_at=now() where id=m.lead_id and workspace_id=m.workspace_id;end if;end if;
 update public.agency_workspace_message_outbox set status=p_status,provider_id=p_provider,error=case when p_status='failed' then 'O provedor recusou o envio.' when p_status='uncertain' then 'Envio não confirmado. Confira o WhatsApp antes de reenviar.' else null end,updated_at=now() where id=m.id;
 if m.run_id is not null then update public.agency_workspace_flow_steps set status=case when p_status='sent' then 'completed' else 'failed' end,detail=case when p_status='sent' then null else 'Envio não confirmado pelo provedor.' end where run_id=m.run_id and node_id=m.node_id;
 update public.agency_workspace_flow_runs set status=case when p_status='sent' then 'queued' else 'failed' end,next_run_at=now(),error=case when p_status='sent' then null else 'Confira o envio da mensagem no WhatsApp.' end where id=m.run_id and status='waiting';end if;
end;$function$;

CREATE OR REPLACE FUNCTION public.agency_workspace_conversation_metrics(p_workspace uuid, p_from timestamp with time zone, p_until timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$declare result jsonb;begin
 if not agency_private.workspace_permission(p_workspace,'conversations','read') or not agency_private.workspace_permission(p_workspace,'crm','read') then raise exception 'Sem acesso aos indicadores de conversas.' using errcode='42501';end if;
 if p_from is null or p_until is null or p_from>=p_until or p_until-p_from>interval '366 days' then raise exception 'Escolha um período de até 366 dias.';end if;
 with firsts as (
 select distinct on(account_id,agency_private.contact_key(phone,'')) account_id,phone,agency_private.contact_key(phone,'') k,lead_id,created_at from public.agency_workspace_messages where workspace_id=p_workspace and not is_group and direction='entrada' and created_at<p_until order by account_id,agency_private.contact_key(phone,''),created_at,id
 ), cohort as (
 select f.*,l.id matched_lead,l.value,l.stage_id,l.attributes,
 (select min(m.created_at) from public.agency_workspace_messages m where m.workspace_id=p_workspace and m.account_id=f.account_id and agency_private.contact_key(m.phone,'')=f.k and m.direction='saida' and m.created_at>=f.created_at and m.created_at<p_until) answered_at,
 (select m.direction from public.agency_workspace_messages m where m.workspace_id=p_workspace and m.account_id=f.account_id and agency_private.contact_key(m.phone,'')=f.k and m.created_at<p_until order by m.created_at desc,m.id desc limit 1) latest_direction
 from firsts f left join lateral (select a.* from public.agency_workspace_leads a where a.workspace_id=p_workspace and (a.id=f.lead_id or agency_private.contact_key(a.phone,a.email)=f.k) order by (a.id=f.lead_id) desc nulls last,a.created_at limit 1) l on true where f.created_at>=p_from
 ), classified as (
 select *,case when coalesce(attributes->>'ctwa_clid','')<>'' or coalesce(attributes->>'meta_lead_id','')<>'' or coalesce(attributes->>'meta_ad_id','')<>'' then 'meta' when coalesce(nullif(attributes->>'gclid',''),nullif(attributes->>'gbraid',''),nullif(attributes->>'wbraid',''),'')<>'' then 'google' when lower(coalesce(attributes->>'utm_source','')) in ('meta','facebook','instagram','fb','ig') and coalesce(attributes->>'fbclid','')<>'' then 'meta' else 'other' end channel from cohort
 ), sales as (
 select distinct c.matched_lead,c.value from classified c join public.agency_workspace_stages s on s.id=c.stage_id and s.workspace_id=p_workspace where s.kind='won'
 ) select jsonb_build_object('conversations',count(*),'meta',count(*) filter(where channel='meta'),'google',count(*) filter(where channel='google'),'other',count(*) filter(where channel='other'),'waiting',count(*) filter(where latest_direction='entrada'),'never_answered',count(*) filter(where answered_at is null),'answered',count(*) filter(where answered_at is not null),'avg_seconds',avg(extract(epoch from answered_at-created_at)),'median_seconds',percentile_cont(0.5) within group(order by extract(epoch from answered_at-created_at)),'opportunities',(select count(distinct matched_lead) from classified),'won',(select count(*) from sales),'won_value',(select coalesce(sum(value),0) from sales),'daily',(select coalesce(jsonb_agg(to_jsonb(d)),'[]') from (select (created_at at time zone 'America/Sao_Paulo')::date as "day",count(*) filter(where channel='meta') meta,count(*) filter(where channel='google') google,count(*) filter(where channel='other') other from classified group by 1 order by 1) d)) into result from classified;
 return result;end;$function$;

-- Mensagens que chegaram antes do lead existir passam a apontar para ele.
CREATE OR REPLACE FUNCTION agency_private.link_lead_messages()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$begin
 if agency_private.contact_key(new.phone,'') is not null then
  update public.agency_workspace_messages set lead_id=new.id where workspace_id=new.workspace_id and lead_id is null and not is_group and agency_private.contact_key(phone,'')=agency_private.contact_key(new.phone,'');
 end if;return new;end;$function$;
revoke all on function agency_private.link_lead_messages() from public;
drop trigger if exists workspace_lead_link_messages on public.agency_workspace_leads;
create trigger workspace_lead_link_messages after insert or update of phone on public.agency_workspace_leads for each row execute function agency_private.link_lead_messages();

-- Uma vez: liga as mensagens antigas que ficaram sem lead (só preenche lead_id nulo).
update public.agency_workspace_messages m set lead_id=(select l.id from public.agency_workspace_leads l where l.workspace_id=m.workspace_id and agency_private.contact_key(l.phone,'')=agency_private.contact_key(m.phone,'') order by l.created_at limit 1)
where m.lead_id is null and not m.is_group and exists(select 1 from public.agency_workspace_leads l where l.workspace_id=m.workspace_id and agency_private.contact_key(l.phone,'')=agency_private.contact_key(m.phone,''));
