-- Conversão Meta/Google que falhou (failed/uncertain) pode ser enfileirada de novo; só bloqueia a que está na fila, enviando ou enviada.
CREATE OR REPLACE FUNCTION agency_private.queue_workspace_conversion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$declare rule public.agency_workspace_conversion_rules;l public.agency_workspace_leads;begin
 if new.lead_id is null then return new;end if;select * into l from public.agency_workspace_leads where id=new.lead_id and workspace_id=new.workspace_id;
 if l.id is null then return new;end if;
 for rule in select * from public.agency_workspace_conversion_rules where workspace_id=new.workspace_id and enabled and trigger_type=new.event_type loop
 if new.event_type='stage_changed' and rule.stage_id is distinct from l.stage_id then continue;end if;
 if new.event_type='message_received' and (rule.phrase='' or position(lower(rule.phrase) in lower(coalesce(new.payload->>'message','')))=0 or rule.direction<>'both' and rule.direction<>(case when new.payload->>'direction'='entrada' then 'incoming' else 'outgoing' end)) then continue;end if;
 if exists(select 1 from public.agency_workspace_action_outbox o where o.workspace_id=new.workspace_id and o.rule_id=rule.id and o.payload->>'lead_id'=l.id::text and o.status in ('queued','sending','sent')) then continue;end if;
 insert into public.agency_workspace_action_outbox(workspace_id,event_id,rule_id,action,payload) values(new.workspace_id,new.id,rule.id,case when rule.provider='meta' then 'meta_event' else 'google_conversion' end,jsonb_build_object('event_name',rule.event_name,'lead_id',l.id,'phone',l.phone,'email',l.email,'attributes',l.attributes,'value',case when rule.value>0 then rule.value else l.value end)) on conflict(event_id,rule_id) do nothing;
 end loop;return new;
end;$function$;

-- Tarefa "Reunião:" não duplica se o lead já tem uma aberta com o mesmo título.
CREATE OR REPLACE FUNCTION agency_private.workspace_stage_meeting_task()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$declare s public.agency_workspace_stages;begin
 if new.stage_id is not distinct from old.stage_id then return new;end if;
 select * into s from public.agency_workspace_stages where id=new.stage_id and workspace_id=new.workspace_id;
 if s.create_meeting_task and exists(select 1 from public.agency_client_workspaces w  where w.id=new.workspace_id and w.status='active')
 and not exists(select 1 from public.agency_workspace_tasks t where t.workspace_id=new.workspace_id and t.lead_id=new.id and not t.completed and t.title=left('Reunião: '||new.name,200)) then
 insert into public.agency_workspace_tasks(workspace_id,lead_id,title,due_at,assignee_user_id) values(new.workspace_id,new.id,left('Reunião: '||new.name,200),now()+make_interval(mins=>s.meeting_due_minutes),new.assignee_user_id);end if;return new;end;$function$;
