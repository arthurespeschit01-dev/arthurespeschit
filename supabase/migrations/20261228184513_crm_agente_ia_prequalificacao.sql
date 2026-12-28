-- Agente de IA de pré-qualificação no WhatsApp das subcontas.
-- 3) Agente de IA de pré-qualificação
create table if not exists agency_private.workspace_ai_agents(
  workspace_id uuid primary key references public.agency_client_workspaces(id) on delete cascade,
  enabled boolean not null default false,
  name text not null default 'Assistente' check (length(name) between 1 and 60),
  company text not null default '' check (length(company)<=8000),
  tone text not null default '' check (length(tone)<=2000),
  questions jsonb not null default '[]' check (jsonb_typeof(questions)='array' and jsonb_array_length(questions)<=15),
  never_do text not null default '' check (length(never_do)<=2000),
  qualify_rule text not null default '' check (length(qualify_rule)<=2000),
  handoff_when text not null default '' check (length(handoff_when)<=2000),
  qualified_stage_id uuid, disqualified_stage_id uuid, handoff_stage_id uuid,
  handoff_message text not null default 'Obrigado! Vou passar seu atendimento para a nossa equipe, que continua com você por aqui.' check (length(handoff_message) between 1 and 1000),
  max_replies int not null default 15 check (max_replies between 1 and 60),
  resume_minutes int check (resume_minutes is null or resume_minutes between 5 and 10080),
  test_phones text[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table agency_private.workspace_ai_agents enable row level security;

create table if not exists public.agency_workspace_ai_threads(
  workspace_id uuid not null references public.agency_client_workspaces(id) on delete cascade,
  lead_id uuid not null references public.agency_workspace_leads(id) on delete cascade,
  account_id uuid not null,
  phone text not null,
  status text not null default 'active' check (status in ('active','human','qualified','disqualified','handoff','limit','error')),
  due_at timestamptz, processing_at timestamptz, last_event_at timestamptz not null default now(),
  replies int not null default 0, summary text, error text, human_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key(workspace_id,lead_id)
);
create index if not exists agency_workspace_ai_threads_due on public.agency_workspace_ai_threads(workspace_id,due_at) where status='active' and due_at is not null;
alter table public.agency_workspace_ai_threads enable row level security;
revoke all on public.agency_workspace_ai_threads from anon,authenticated;
grant select on public.agency_workspace_ai_threads to authenticated;
create policy ai_threads_read on public.agency_workspace_ai_threads for select to authenticated using (agency_private.workspace_permission(workspace_id,'conversations','read'));
create policy exigir_2fa on public.agency_workspace_ai_threads as restrictive for all to authenticated using (coalesce((select auth.jwt()->>'aal'),'aal1')='aal2');

create or replace function agency_private.queue_workspace_agent() returns trigger
language plpgsql security definer set search_path='' as $$
declare ag agency_private.workspace_ai_agents;l public.agency_workspace_leads;v_phone text:=new.payload->>'phone';begin
  if new.event_type<>'message_received' or new.lead_id is null or coalesce(v_phone,'')='' or v_phone like '%@g.us' then return new;end if;
  select * into ag from agency_private.workspace_ai_agents where workspace_id=new.workspace_id and enabled;
  if ag.workspace_id is null then return new;end if;
  if new.payload->>'direction'='saida' then
    if new.payload->>'sender' in ('ai','flow') then return new;end if;
    -- eco do próprio envio da Central chegando antes da confirmação
    if new.payload->>'sender' is null and exists(select 1 from public.agency_workspace_message_outbox o where o.workspace_id=new.workspace_id and o.phone=v_phone and (o.provider_id=new.source_id or (o.status='sending' and o.node_id='ai_agent'))) then return new;end if;
    update public.agency_workspace_ai_threads set status='human',human_at=now(),due_at=null,updated_at=now() where workspace_id=new.workspace_id and lead_id=new.lead_id and status='active';
    return new;
  end if;
  if new.payload->>'direction'<>'entrada' then return new;end if;
  if exists(select 1 from agency_private.workspace_whatsapp_optouts o where o.workspace_id=new.workspace_id and o.phone=v_phone) then return new;end if;
  if cardinality(ag.test_phones)>0 and not (regexp_replace(v_phone,'\D','','g') = any(ag.test_phones)) then return new;end if;
  update public.agency_workspace_ai_threads t set
     status=case when t.status='human' and ag.resume_minutes is not null and t.human_at<now()-make_interval(mins=>ag.resume_minutes) then 'active' else t.status end,
     due_at=case when t.status='active' or (t.status='human' and ag.resume_minutes is not null and t.human_at<now()-make_interval(mins=>ag.resume_minutes)) then now() else t.due_at end,
     last_event_at=now(),account_id=coalesce((new.payload->>'account_id')::uuid,t.account_id),updated_at=now()
   where t.workspace_id=new.workspace_id and t.lead_id=new.lead_id;
  if found then return new;end if;
  -- só começa conversa com lead novo (primeiro contato ou criado agora), nunca com a base antiga
  select * into l from public.agency_workspace_leads where id=new.lead_id;
  if coalesce((new.payload->>'first_contact')::boolean,false) or l.created_at>now()-interval '15 minutes' then
    insert into public.agency_workspace_ai_threads(workspace_id,lead_id,account_id,phone,due_at)
      values(new.workspace_id,new.lead_id,(new.payload->>'account_id')::uuid,v_phone,now()) on conflict do nothing;
  end if;
  return new;
end$$;
drop trigger if exists workspace_ai_agent on public.agency_workspace_events;
create trigger workspace_ai_agent after insert on public.agency_workspace_events for each row execute function agency_private.queue_workspace_agent();

create or replace function public.agency_workspace_ai_agent(p_workspace uuid, p_values jsonb default null) returns jsonb
language plpgsql set search_path='' as $$
declare r agency_private.workspace_ai_agents;v jsonb:=p_values;begin
  if not public.agency_workspace_available(p_workspace) then raise exception 'Subconta indisponível.';end if;
  if v is not null then
    if jsonb_typeof(v->'questions') is distinct from 'array' or jsonb_array_length(v->'questions')>15 or exists(select 1 from jsonb_array_elements(v->'questions') x where jsonb_typeof(x)<>'string' or length(trim(x#>>'{}')) not between 3 and 300) then raise exception 'Informe até 15 perguntas, com 3 a 300 caracteres cada.';end if;
    if exists(select 1 from (values(v->>'qualified_stage_id'),(v->>'disqualified_stage_id'),(v->>'handoff_stage_id')) s(id) where nullif(s.id,'') is not null and not exists(select 1 from public.agency_workspace_stages st where st.workspace_id=p_workspace and st.id::text=s.id)) then raise exception 'Etapa inválida.';end if;
    insert into agency_private.workspace_ai_agents(workspace_id) values(p_workspace) on conflict do nothing;
    update agency_private.workspace_ai_agents set
      enabled=coalesce((v->>'enabled')::boolean,false),
      name=coalesce(nullif(trim(v->>'name'),''),'Assistente'),
      company=coalesce(v->>'company',''),tone=coalesce(v->>'tone',''),
      questions=(select coalesce(jsonb_agg(trim(x)),'[]') from jsonb_array_elements_text(v->'questions') x),
      never_do=coalesce(v->>'never_do',''),qualify_rule=coalesce(v->>'qualify_rule',''),handoff_when=coalesce(v->>'handoff_when',''),
      qualified_stage_id=nullif(v->>'qualified_stage_id','')::uuid,disqualified_stage_id=nullif(v->>'disqualified_stage_id','')::uuid,handoff_stage_id=nullif(v->>'handoff_stage_id','')::uuid,
      handoff_message=coalesce(nullif(trim(v->>'handoff_message'),''),handoff_message),
      max_replies=coalesce((v->>'max_replies')::int,15),
      resume_minutes=nullif(v->>'resume_minutes','')::int,
      test_phones=coalesce((select array_agg(distinct regexp_replace(x,'\D','','g')) from jsonb_array_elements_text(coalesce(v->'test_phones','[]')) x where length(regexp_replace(x,'\D','','g')) between 10 and 15),'{}'),
      updated_at=now()
    where workspace_id=p_workspace;
    select * into r from agency_private.workspace_ai_agents where workspace_id=p_workspace;
    if r.enabled then
      if length(trim(r.company))<20 then raise exception 'Escreva sobre a empresa (pelo menos uma frase) antes de ligar a IA.';end if;
      if jsonb_array_length(r.questions)=0 then raise exception 'Cadastre pelo menos uma pergunta de qualificação.';end if;
      if not exists(select 1 from agency_private.workspace_ai_settings s where s.workspace_id=p_workspace and s.enabled and length(s.api_key)>=20) then raise exception 'Salve e ative a chave do AI Gateway antes de ligar a IA.';end if;
    end if;
  end if;
  select * into r from agency_private.workspace_ai_agents where workspace_id=p_workspace;
  if r.workspace_id is null then return jsonb_build_object('enabled',false,'name','Assistente','company','','tone','','questions','[]'::jsonb,'never_do','','qualify_rule','','handoff_when','','handoff_message','Obrigado! Vou passar seu atendimento para a nossa equipe, que continua com você por aqui.','max_replies',15,'resume_minutes',null,'test_phones','[]'::jsonb);end if;
  return to_jsonb(r)-'workspace_id';
end$$;

create or replace function public.agency_workspace_claim_agent(p_workspace uuid) returns jsonb
language plpgsql set search_path='' as $$
declare t public.agency_workspace_ai_threads;ag agency_private.workspace_ai_agents;s agency_private.workspace_ai_settings;l public.agency_workspace_leads;history jsonb;begin
  -- resposta interrompida volta para a fila; o request_id fixo impede mensagem duplicada
  update public.agency_workspace_ai_threads set processing_at=null,due_at=now() where workspace_id=p_workspace and processing_at<now()-interval '2 minutes';
  if not public.agency_workspace_available(p_workspace) then return null;end if;
  select * into ag from agency_private.workspace_ai_agents where workspace_id=p_workspace and enabled;if ag.workspace_id is null then return null;end if;
  select * into s from agency_private.workspace_ai_settings where workspace_id=p_workspace and enabled and length(api_key)>=20;if s.workspace_id is null then return null;end if;
  if (select count(*) from public.agency_workspace_message_outbox where workspace_id=p_workspace and node_id='ai_agent' and created_at>=(date_trunc('day',now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'))>=s.daily_limit then return null;end if;
  select * into t from public.agency_workspace_ai_threads where workspace_id=p_workspace and status='active' and due_at<=now() and processing_at is null order by due_at limit 1 for update skip locked;
  if t.lead_id is null then return null;end if;
  select * into l from public.agency_workspace_leads where id=t.lead_id;
  update public.agency_workspace_ai_threads set processing_at=now(),due_at=null,updated_at=now() where workspace_id=t.workspace_id and lead_id=t.lead_id;
  select jsonb_agg(jsonb_build_object('de',case when direction='entrada' then 'cliente' else 'empresa' end,'texto',case when kind in ('texto','text') then left(body,1500) else '['||kind||']' end) order by created_at) into history
    from (select direction,body,kind,created_at from public.agency_workspace_messages where workspace_id=p_workspace and account_id=t.account_id and phone=t.phone order by created_at desc limit 30) m;
  return jsonb_build_object('lead_id',t.lead_id,'last_event_at',t.last_event_at,'replies',t.replies,'api_key',s.api_key,'model',s.model,
    'agent',jsonb_build_object('name',ag.name,'company',ag.company,'tone',ag.tone,'questions',ag.questions,'never_do',ag.never_do,'qualify_rule',ag.qualify_rule,'handoff_when',ag.handoff_when,'max_replies',ag.max_replies),
    'lead',jsonb_build_object('name',l.name,'answers',coalesce(l.attributes->'ai'->'answers','[]')),
    'conversation',coalesce(history,'[]'));
end$$;

create or replace function public.agency_workspace_finish_agent(p_workspace uuid,p_lead uuid,p_last_event timestamptz,p_result jsonb,p_error text default null) returns text
language plpgsql set search_path='' as $$
declare t public.agency_workspace_ai_threads;ag agency_private.workspace_ai_agents;l public.agency_workspace_leads;st text;reply text;final boolean;target uuid;temp text;n int;begin
  select * into t from public.agency_workspace_ai_threads where workspace_id=p_workspace and lead_id=p_lead for update;
  if t.lead_id is null or t.processing_at is null then return 'ignored';end if;
  if p_error is not null then
    update public.agency_workspace_ai_threads set status='error',error=left(p_error,500),processing_at=null,updated_at=now() where workspace_id=p_workspace and lead_id=p_lead;return 'error';end if;
  if t.status<>'active' then update public.agency_workspace_ai_threads set processing_at=null where workspace_id=p_workspace and lead_id=p_lead;return 'paused';end if;
  if t.last_event_at>p_last_event then
    update public.agency_workspace_ai_threads set processing_at=null,due_at=now() where workspace_id=p_workspace and lead_id=p_lead;return 'stale';end if;
  select * into ag from agency_private.workspace_ai_agents where workspace_id=p_workspace;
  select * into l from public.agency_workspace_leads where id=p_lead for update;
  st:=coalesce(p_result->>'status','in_progress');if st not in ('in_progress','qualified','disqualified','handoff') then st:='handoff';end if;
  temp:=coalesce(p_result->>'temperature','');if temp not in ('frio','morno','quente') then temp:=null;end if;
  reply:=left(trim(coalesce(p_result->>'reply','')),4000);
  n:=t.replies+case when reply<>'' then 1 else 0 end;
  final:=st<>'in_progress' or n>=ag.max_replies;
  if final and st='in_progress' then st:='handoff';
    reply:=trim(reply||case when reply<>'' then E'\n\n' else '' end||ag.handoff_message);end if;
  if reply<>'' then
    insert into public.agency_workspace_message_outbox(workspace_id,account_id,lead_id,phone,body,node_id,request_id)
      values(p_workspace,t.account_id,p_lead,t.phone,reply,'ai_agent',md5(p_workspace::text||p_lead::text||p_last_event::text)::uuid)
      on conflict(workspace_id,request_id) do nothing;
  end if;
  update public.agency_workspace_leads set
    attributes=coalesce(attributes,'{}')||jsonb_build_object('ai',jsonb_build_object(
      'answers',coalesce(p_result->'answers',attributes->'ai'->'answers','[]'),
      'temperature',coalesce(temp,attributes->'ai'->>'temperature'),
      'summary',coalesce(nullif(p_result->>'summary',''),attributes->'ai'->>'summary'),
      'status',st,'updated_at',now())),
    tags=case when temp is null then tags else array(select x from unnest(coalesce(tags,'{}')) x where x not like 'IA: %')||('IA: '||temp) end
  where id=p_lead;
  if final then
    target:=case st when 'qualified' then ag.qualified_stage_id when 'disqualified' then ag.disqualified_stage_id else ag.handoff_stage_id end;
    if target is not null and target is distinct from l.stage_id then
      update public.agency_workspace_leads set pipeline_id=(select pipeline_id from public.agency_workspace_stages where id=target and workspace_id=p_workspace),stage_id=target
        where id=p_lead and exists(select 1 from public.agency_workspace_stages where id=target and workspace_id=p_workspace);
    end if;
    perform agency_private.emit_workspace_event(p_workspace,'ai_finished',p_lead,null,jsonb_build_object('status',st,'summary',p_result->>'summary','temperature',temp));
  end if;
  update public.agency_workspace_ai_threads set replies=n,status=case when final then (case when n>=ag.max_replies and p_result->>'status'='in_progress' then 'limit' else st end) else 'active' end,
    summary=coalesce(nullif(p_result->>'summary',''),summary),error=null,processing_at=null,updated_at=now()
  where workspace_id=p_workspace and lead_id=p_lead;
  return case when final then st else 'replied' end;
end$$;

create or replace function public.agency_workspace_ai_resume(p_workspace uuid,p_lead uuid) returns void
language plpgsql security definer set search_path='' as $$begin
  perform agency_private.require_aal2();
  if not agency_private.workspace_permission(p_workspace,'conversations','write') then raise exception 'Sem permissão.';end if;
  update public.agency_workspace_ai_threads set status='active',human_at=null,error=null,replies=0,due_at=null,updated_at=now() where workspace_id=p_workspace and lead_id=p_lead;
end$$;
create or replace function public.agency_workspace_ai_pause(p_workspace uuid,p_lead uuid) returns void
language plpgsql security definer set search_path='' as $$begin
  perform agency_private.require_aal2();
  if not agency_private.workspace_permission(p_workspace,'conversations','write') then raise exception 'Sem permissão.';end if;
  update public.agency_workspace_ai_threads set status='human',human_at=now(),due_at=null,updated_at=now() where workspace_id=p_workspace and lead_id=p_lead;
end$$;

revoke all on function public.agency_workspace_ai_agent(uuid,jsonb),public.agency_workspace_claim_agent(uuid),public.agency_workspace_finish_agent(uuid,uuid,timestamptz,jsonb,text) from public,anon,authenticated;
grant execute on function public.agency_workspace_ai_agent(uuid,jsonb),public.agency_workspace_claim_agent(uuid),public.agency_workspace_finish_agent(uuid,uuid,timestamptz,jsonb,text) to service_role;
revoke all on function public.agency_workspace_ai_resume(uuid,uuid),public.agency_workspace_ai_pause(uuid,uuid) from public,anon;
grant execute on function public.agency_workspace_ai_resume(uuid,uuid),public.agency_workspace_ai_pause(uuid,uuid) to authenticated;
revoke execute on function agency_private.queue_workspace_agent(),agency_private.validate_workspace_client() from public,anon,authenticated;

-- Worker da IA também acorda quando há conversa esperando resposta.
select cron.alter_job(7,command:=$c$ select net.http_post(url:='https://dycyskikaljvokaxsxnh.supabase.co/functions/v1/workspace-operations?worker='||c.worker_secret,headers:='{"Content-Type":"application/json"}'::jsonb,body:='{}'::jsonb,timeout_milliseconds:=55000) from agency_private.workspace_whatsapp c join public.agency_client_workspaces w on w.id=c.workspace_id and w.status='active'  where c.enabled and (exists(select 1 from public.agency_workspace_ai_checks a where a.workspace_id=c.workspace_id and a.status in ('queued','processing')) or exists(select 1 from public.agency_workspace_ai_threads t where t.workspace_id=c.workspace_id and t.status='active' and (t.due_at<=now() or t.processing_at is not null))); $c$);
