-- Regra de conversão (frase ou etapa) dispara no máximo uma vez por lead: antes, cada mensagem com a frase
-- ou cada volta à etapa mandava um evento novo à Meta/Google (venda contada em dobro).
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
 if exists(select 1 from public.agency_workspace_action_outbox o where o.workspace_id=new.workspace_id and o.rule_id=rule.id and o.payload->>'lead_id'=l.id::text and o.status<>'cancelled') then continue;end if;
 insert into public.agency_workspace_action_outbox(workspace_id,event_id,rule_id,action,payload) values(new.workspace_id,new.id,rule.id,case when rule.provider='meta' then 'meta_event' else 'google_conversion' end,jsonb_build_object('event_name',rule.event_name,'lead_id',l.id,'phone',l.phone,'email',l.email,'attributes',l.attributes,'value',case when rule.value>0 then rule.value else l.value end)) on conflict(event_id,rule_id) do nothing;
 end loop;return new;
end;$function$;
