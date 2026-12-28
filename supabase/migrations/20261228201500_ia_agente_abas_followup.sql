-- Atendente de IA no formato por abas: quem responde, números ignorados, palavras que chamam a equipe,
-- aviso por e-mail, follow-up automático (dentro das 24h do WhatsApp) e jeito de se apresentar.
alter table agency_private.workspace_ai_agents
  add column if not exists reply_mode text not null default 'new' check (reply_mode in ('new','all','test')),
  add column if not exists ignored_phones text[] not null default '{}',
  add column if not exists handoff_keywords text[] not null default '{}',
  add column if not exists notify_email text check (notify_email is null or notify_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column if not exists followup_minutes int[] not null default '{}',
  add column if not exists disclose_ai boolean not null default true,
  add column if not exists role text not null default 'vender' check (role in ('vender','qualificar','duvidas'));
alter table public.agency_workspace_ai_threads
  add column if not exists followup_at timestamptz,
  add column if not exists followups int not null default 0,
  add column if not exists force_handoff boolean not null default false;

create or replace function agency_private.queue_workspace_agent() returns trigger
language plpgsql security definer set search_path='' as $$
declare ag agency_private.workspace_ai_agents;l public.agency_workspace_leads;v_phone text:=new.payload->>'phone';digits text;kw boolean;begin
  if new.event_type<>'message_received' or new.lead_id is null or coalesce(v_phone,'')='' or v_phone like '%@g.us' then return new;end if;
  select * into ag from agency_private.workspace_ai_agents where workspace_id=new.workspace_id and enabled;
  if ag.workspace_id is null then return new;end if;
  digits:=regexp_replace(v_phone,'\D','','g');
  if digits = any(ag.ignored_phones) then return new;end if;
  if new.payload->>'direction'='saida' then
    if new.payload->>'sender' in ('ai','flow') then return new;end if;
    if new.payload->>'sender' is null and exists(select 1 from public.agency_workspace_message_outbox o where o.workspace_id=new.workspace_id and o.phone=v_phone and (o.provider_id=new.source_id or (o.status='sending' and o.node_id='ai_agent'))) then return new;end if;
    update public.agency_workspace_ai_threads set status='human',human_at=now(),due_at=null,followup_at=null,updated_at=now() where workspace_id=new.workspace_id and lead_id=new.lead_id and status='active';
    return new;
  end if;
  if new.payload->>'direction'<>'entrada' then return new;end if;
  if exists(select 1 from agency_private.workspace_whatsapp_optouts o where o.workspace_id=new.workspace_id and o.phone=v_phone) then return new;end if;
  if (ag.reply_mode='test' or cardinality(ag.test_phones)>0) and not (digits = any(ag.test_phones)) then return new;end if;
  -- enquanto um fluxo da Central conversa com o contato, a IA espera
  if exists(select 1 from public.agency_workspace_flow_runs r join public.agency_workspace_events e on e.id=r.event_id where r.workspace_id=new.workspace_id and e.lead_id=new.lead_id and r.status in ('queued','running','waiting')) then return new;end if;
  kw:=exists(select 1 from unnest(ag.handoff_keywords) k where length(trim(k))>1 and position(agency_private.norm_text(k) in agency_private.norm_text(new.payload->>'message'))>0);
  update public.agency_workspace_ai_threads t set
     status=case when t.status='human' and ag.resume_minutes is not null and t.human_at<now()-make_interval(mins=>ag.resume_minutes) then 'active' else t.status end,
     due_at=case when t.status='active' or (t.status='human' and ag.resume_minutes is not null and t.human_at<now()-make_interval(mins=>ag.resume_minutes)) then now() else t.due_at end,
     force_handoff=t.force_handoff or kw,
     followup_at=null,followups=0,
     last_event_at=now(),account_id=coalesce((new.payload->>'account_id')::uuid,t.account_id),updated_at=now()
   where t.workspace_id=new.workspace_id and t.lead_id=new.lead_id;
  if found then return new;end if;
  select * into l from public.agency_workspace_leads where id=new.lead_id;
  if ag.reply_mode='all' or coalesce((new.payload->>'first_contact')::boolean,false) or l.created_at>now()-interval '15 minutes' then
    insert into public.agency_workspace_ai_threads(workspace_id,lead_id,account_id,phone,due_at,force_handoff)
      values(new.workspace_id,new.lead_id,(new.payload->>'account_id')::uuid,v_phone,now(),kw) on conflict do nothing;
  end if;
  return new;
end$$;

do $$declare d text;n text;begin
  -- salvar os campos novos
  d:=pg_get_functiondef('public.agency_workspace_ai_agent'::regproc);
  n:=replace(d,'      model=coalesce(nullif(v->>''model'',''''),''openai/gpt-5.4-mini''),',
    '      model=coalesce(nullif(v->>''model'',''''),''openai/gpt-5.4-mini''),
      reply_mode=coalesce(nullif(v->>''reply_mode'',''''),''new''),
      role=coalesce(nullif(v->>''role'',''''),''vender''),
      disclose_ai=coalesce((v->>''disclose_ai'')::boolean,true),
      notify_email=nullif(trim(v->>''notify_email''),''''),
      ignored_phones=coalesce((select array_agg(distinct regexp_replace(x,''\D'','''',''g'')) from jsonb_array_elements_text(coalesce(v->''ignored_phones'',''[]'')) x where length(regexp_replace(x,''\D'','''',''g'')) between 10 and 15),''{}''),
      handoff_keywords=coalesce((select array_agg(distinct left(trim(x),60)) from jsonb_array_elements_text(coalesce(v->''handoff_keywords'',''[]'')) x where length(trim(x))>1),''{}''),
      followup_minutes=coalesce((select array_agg(m order by m) from (select distinct (x)::int m from jsonb_array_elements_text(coalesce(v->''followup_minutes'',''[]'')) x where x ~ ''^\d+$'' and (x)::int between 15 and 1380 limit 3) f),''{}''),');
  n:=replace(n,'''instructions'','''',''goal'','''',''model'',''openai/gpt-5.4-mini'');',
    '''instructions'','''',''goal'','''',''model'',''openai/gpt-5.4-mini'',''reply_mode'',''new'',''role'',''vender'',''disclose_ai'',true,''notify_email'',null,''ignored_phones'',''[]''::jsonb,''handoff_keywords'',''[]''::jsonb,''followup_minutes'',''[]''::jsonb);');
  if position('followup_minutes=coalesce' in n)=0 or position('''followup_minutes'',''[]''' in n)=0 then raise exception 'ai_agent: trecho não encontrado';end if;
  execute n;

  -- pegar conversa: também follow-up vencido (dentro de 23h da última mensagem do lead) e passagem forçada
  d:=pg_get_functiondef('public.agency_workspace_claim_agent'::regproc);
  n:=replace(d,'select * into t from public.agency_workspace_ai_threads where workspace_id=p_workspace and status=''active'' and due_at<=now() and processing_at is null order by due_at limit 1 for update skip locked;',
    'update public.agency_workspace_ai_threads set followup_at=null where workspace_id=p_workspace and followup_at<=now() and last_event_at<now()-interval ''23 hours'';
  select * into t from public.agency_workspace_ai_threads where workspace_id=p_workspace and status=''active'' and processing_at is null and (due_at<=now() or followup_at<=now()) order by coalesce(due_at,followup_at) limit 1 for update skip locked;');
  n:=replace(n,'update public.agency_workspace_ai_threads set processing_at=now(),due_at=null,updated_at=now() where workspace_id=t.workspace_id and lead_id=t.lead_id;',
    'update public.agency_workspace_ai_threads set processing_at=now(),due_at=null,followup_at=null,updated_at=now() where workspace_id=t.workspace_id and lead_id=t.lead_id;');
  n:=replace(n,'return jsonb_build_object(''lead_id'',t.lead_id,''last_event_at'',t.last_event_at,''replies'',t.replies,',
    'return jsonb_build_object(''lead_id'',t.lead_id,''last_event_at'',t.last_event_at,''replies'',t.replies,''followup'',t.due_at is null and t.followup_at is not null,''force_handoff'',t.force_handoff,''notify_email'',ag.notify_email,''handoff_message'',ag.handoff_message,''workspace_name'',(select name from public.agency_client_workspaces where id=p_workspace),');
  n:=replace(n,'''instructions'',ag.instructions,''goal'',ag.goal,',
    '''instructions'',ag.instructions,''goal'',ag.goal,''role'',ag.role,''disclose_ai'',ag.disclose_ai,');
  if position('followup_at<=now()) order by' in n)=0 or position('''force_handoff'',t.force_handoff' in n)=0 or position('''disclose_ai'',ag.disclose_ai' in n)=0 then raise exception 'claim_agent: trecho não encontrado';end if;
  execute n;

  -- finalizar: agenda o próximo follow-up; follow-up não conta como resposta para a trava de “mensagem nova”
  d:=pg_get_functiondef('public.agency_workspace_finish_agent'::regproc);
  n:=replace(d,'  update public.agency_workspace_ai_threads set replies=n,status=case',
    '  update public.agency_workspace_ai_threads set
    followups=case when coalesce((p_result->>''followup'')::boolean,false) then followups+1 else followups end,
    followup_at=case when final or reply='''' then null
      when cardinality(ag.followup_minutes)>(case when coalesce((p_result->>''followup'')::boolean,false) then followups+1 else followups end)
      then now()+make_interval(mins=>ag.followup_minutes[(case when coalesce((p_result->>''followup'')::boolean,false) then followups+1 else followups end)+1]) else null end,
    force_handoff=false,
    replies=n,status=case');
  if position('followup_at=case when final' in n)=0 then raise exception 'finish_agent: trecho não encontrado';end if;
  execute n;
end$$;

-- worker da IA também acorda para follow-up vencido
select cron.alter_job(7,command:=replace((select command from cron.job where jobid=7),'(t.due_at<=now() or t.processing_at is not null)','(t.due_at<=now() or t.followup_at<=now() or t.processing_at is not null)'));
