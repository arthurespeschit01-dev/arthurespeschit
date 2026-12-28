-- Atendente de IA como vendedora: instruções livres, objetivo, modelo e base de conhecimento por subconta.
alter table agency_private.workspace_ai_agents
  add column if not exists instructions text not null default '' check (length(instructions)<=20000),
  add column if not exists goal text not null default '' check (length(goal)<=2000),
  add column if not exists model text not null default 'openai/gpt-5.4-mini' check (model ~ '^[a-z0-9-]+/[a-z0-9.-]+$');

create table if not exists agency_private.workspace_ai_knowledge(
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.agency_client_workspaces(id) on delete cascade,
  title text not null check (length(title) between 1 and 200),
  kind text not null check (kind in ('texto','arquivo','site')),
  source text,
  content text not null check (length(content) between 1 and 200000),
  created_at timestamptz not null default now()
);
create index if not exists workspace_ai_knowledge_ws on agency_private.workspace_ai_knowledge(workspace_id,created_at);
alter table agency_private.workspace_ai_knowledge enable row level security;
grant select,insert,delete on agency_private.workspace_ai_knowledge to service_role;

-- Lista, adiciona e remove itens da base (chamada só pela função da Central, que já confere a permissão).
create or replace function public.agency_workspace_ai_knowledge(p_workspace uuid,p_action text,p_values jsonb default '{}') returns jsonb
language plpgsql set search_path='' as $$
declare total bigint;begin
  if not public.agency_workspace_available(p_workspace) then raise exception 'Subconta indisponível.';end if;
  if p_action='add' then
    if (select count(*) from agency_private.workspace_ai_knowledge where workspace_id=p_workspace)>=50 then raise exception 'Limite de 50 itens na base de conhecimento.';end if;
    select coalesce(sum(length(content)),0) into total from agency_private.workspace_ai_knowledge where workspace_id=p_workspace;
    if total+length(coalesce(p_values->>'content',''))>400000 then raise exception 'A base de conhecimento passou do limite (400 mil caracteres). Remova itens antigos.';end if;
    insert into agency_private.workspace_ai_knowledge(workspace_id,title,kind,source,content)
      values(p_workspace,left(coalesce(nullif(trim(p_values->>'title'),''),'Sem título'),200),p_values->>'kind',left(p_values->>'source',500),p_values->>'content');
  elsif p_action='delete' then
    delete from agency_private.workspace_ai_knowledge where workspace_id=p_workspace and id=(p_values->>'id')::uuid;
  elsif p_action<>'list' then raise exception 'Ação inválida.';end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'kind',kind,'source',source,'chars',length(content),'created_at',created_at) order by created_at)
    from agency_private.workspace_ai_knowledge where workspace_id=p_workspace),'[]');
end$$;
revoke all on function public.agency_workspace_ai_knowledge(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.agency_workspace_ai_knowledge(uuid,text,jsonb) to service_role;

-- Base de conhecimento em texto para o atendimento (limite para caber no contexto do modelo).
create or replace function agency_private.workspace_ai_knowledge_text(p_workspace uuid) returns text
language sql stable security definer set search_path='' as $$
  select left(coalesce(string_agg('### '||title||E'\n'||content,E'\n\n' order by created_at),''),150000)
  from agency_private.workspace_ai_knowledge where workspace_id=p_workspace
$$;
revoke execute on function agency_private.workspace_ai_knowledge_text(uuid) from public,anon,authenticated;

do $$declare d text;n text;begin
  -- salvar: novos campos e regra de ligar (empresa, instruções ou base; perguntas viram opcionais)
  d:=pg_get_functiondef('public.agency_workspace_ai_agent'::regproc);
  n:=replace(d,'      updated_at=now()
    where workspace_id=p_workspace;','      instructions=coalesce(v->>''instructions'',''''),goal=coalesce(v->>''goal'',''''),
      model=coalesce(nullif(v->>''model'',''''),''openai/gpt-5.4-mini''),
      updated_at=now()
    where workspace_id=p_workspace;');
  n:=replace(n,'      if length(trim(r.company))<20 then raise exception ''Escreva sobre a empresa (pelo menos uma frase) antes de ligar a IA.'';end if;
      if jsonb_array_length(r.questions)=0 then raise exception ''Cadastre pelo menos uma pergunta de qualificação.'';end if;',
    '      if length(trim(r.company))+length(trim(r.instructions))<20 and not exists(select 1 from agency_private.workspace_ai_knowledge k where k.workspace_id=p_workspace) then raise exception ''Treine a IA (sobre a empresa, instruções ou base de conhecimento) antes de ligar.'';end if;');
  n:=replace(n,'''max_replies'',15,''resume_minutes'',null,''test_phones'',''[]''::jsonb);',
    '''max_replies'',30,''resume_minutes'',null,''test_phones'',''[]''::jsonb,''instructions'','''',''goal'','''',''model'',''openai/gpt-5.4-mini'');');
  if position('instructions=coalesce' in n)=0 or position('Treine a IA' in n)=0 or position('''goal'','''',''model''' in n)=0 then raise exception 'ai_agent: trecho não encontrado';end if;
  execute n;

  -- atendimento: manda instruções, objetivo, base e modelo da atendente
  d:=pg_get_functiondef('public.agency_workspace_claim_agent'::regproc);
  n:=replace(d,'''api_key'',s.api_key,''model'',s.model,','''api_key'',s.api_key,''model'',coalesce(nullif(ag.model,''''),s.model),');
  n:=replace(n,'''handoff_when'',ag.handoff_when,''max_replies'',ag.max_replies),',
    '''handoff_when'',ag.handoff_when,''max_replies'',ag.max_replies,''instructions'',ag.instructions,''goal'',ag.goal,''knowledge'',agency_private.workspace_ai_knowledge_text(p_workspace)),');
  n:=replace(n,'''lead'',jsonb_build_object(''name'',l.name,''answers'',coalesce(l.attributes->''ai''->''answers'',''[]'')),',
    '''lead'',jsonb_build_object(''name'',l.name,''answers'',coalesce(l.attributes->''ai''->''answers'',''[]''),''stage'',(select name from public.agency_workspace_stages where id=l.stage_id),''origin'',l.source_type,''notes'',left(l.notes,2000),''tags'',l.tags),');
  if position('workspace_ai_knowledge_text' in n)=0 or position('coalesce(nullif(ag.model' in n)=0 or position('''origin'',l.source_type' in n)=0 then raise exception 'claim_agent: trecho não encontrado';end if;
  execute n;
end$$;

alter table agency_private.workspace_ai_agents alter column max_replies set default 30;
