-- Recorrência de tarefas: data final, modo "no agendamento" (cria a próxima mesmo sem concluir) e
-- cancelar/pular uma ocorrência não encerra mais a série. Aditiva: tarefas existentes ficam em on_complete, sem data final.
alter table public.operational_tasks
  add column if not exists recurrence_until date,
  add column if not exists recurrence_mode text not null default 'on_complete';
do $$ begin
  alter table public.operational_tasks add constraint operational_tasks_recurrence_mode_check check (recurrence_mode in ('on_complete','on_schedule'));
exception when duplicate_object then null; end $$;

-- Cria a próxima ocorrência de t (uma só por tarefa: unique(recurrence_of)). p_after = a partir de quando procurar o ciclo.
-- p_only_due: só cria se o ciclo já chegou (usado pelo agendamento diário).
create or replace function public.agency_task_spawn_next(t public.operational_tasks, p_after date, p_only_due boolean default false)
returns uuid language plpgsql set search_path to '' as $$
declare next_id uuid;cycle date;anchor date;duration integer;next_end date;
begin
 if coalesce(t.recurrence,'none')='none' then return null;end if;
 if exists(select 1 from public.operational_tasks where recurrence_of=t.id) then return null;end if;
 anchor:=t.recurrence_anchor;
 if anchor is null then
  with recursive chain as (
   select x.id,x.recurrence_of,x.start_date,x.end_date,x.recurrence_anchor,0 depth,array[x.id] path from public.operational_tasks x where x.id=t.id
   union all select x.id,x.recurrence_of,x.start_date,x.end_date,x.recurrence_anchor,c.depth+1,c.path||x.id from public.operational_tasks x join chain c on x.id=c.recurrence_of where x.user_id=t.user_id and not x.id=any(c.path)
  ) select coalesce(recurrence_anchor,start_date,end_date) into anchor from chain order by depth desc limit 1;
 end if;
 anchor:=coalesce(anchor,t.start_date,t.end_date,(t.created_at at time zone 'America/Sao_Paulo')::date);
 cycle:=public.agency_task_next_cycle(anchor,t.recurrence,t.recurrence_interval,t.recurrence_days,p_after);
 if cycle is null then raise exception 'Não foi possível agendar o próximo ciclo';end if;
 if t.recurrence_until is not null and cycle>t.recurrence_until then return null;end if;
 if p_only_due and cycle>public.agency_task_current_day() then return null;end if;
 duration:=case when t.start_date is not null and t.end_date is not null then greatest(0,t.end_date-t.start_date) else 0 end;
 next_end:=case when t.end_date is not null then cycle+duration else null end;
 insert into public.operational_tasks(user_id,client_id,title,description,status,priority,start_date,end_date,recurrence,recurrence_interval,recurrence_days,assignee_name,assignee_user_id,area,recurrence_of,recurrence_anchor,recurrence_until,recurrence_mode)
 values(t.user_id,t.client_id,t.title,t.description,'pendente',t.priority,cycle,next_end,t.recurrence,t.recurrence_interval,t.recurrence_days,t.assignee_name,t.assignee_user_id,t.area,t.id,anchor,t.recurrence_until,t.recurrence_mode)
 on conflict(recurrence_of) do nothing returning id into next_id;
 if next_id is not null then insert into public.agency_task_subtasks(user_id,task_id,title,position) select user_id,next_id,title,position from public.agency_task_subtasks where task_id=t.id;end if;
 return next_id;
end;$$;
revoke all on function public.agency_task_spawn_next(public.operational_tasks,date,boolean) from public, anon;
grant execute on function public.agency_task_spawn_next(public.operational_tasks,date,boolean) to authenticated;

-- Concluir OU cancelar (pular) segue a série.
create or replace function public.agency_task_recur()
returns trigger language plpgsql set search_path to '' as $$
begin
 if new.status not in('concluída','cancelada') or old.status in('concluída','cancelada') then return new;end if;
 perform public.agency_task_spawn_next(new,greatest(public.agency_task_current_day(),coalesce(new.start_date,new.end_date,new.recurrence_anchor,public.agency_task_current_day())));
 return new;
end;$$;

-- Modo "no agendamento": a ocorrência do dia aparece mesmo que a anterior não tenha sido concluída.
create or replace function public.agency_task_recur_schedule()
returns integer language plpgsql set search_path to '' as $$
declare r public.operational_tasks;n integer:=0;
begin
 for r in select t.* from public.operational_tasks t
  where t.recurrence<>'none' and t.recurrence_mode='on_schedule' and t.status not in('concluída','cancelada')
   and not exists(select 1 from public.operational_tasks c where c.recurrence_of=t.id)
 loop
  if public.agency_task_spawn_next(r,greatest(coalesce(r.start_date,r.end_date,r.recurrence_anchor),public.agency_task_current_day()-1),true) is not null then n:=n+1;end if;
 end loop;
 return n;
end;$$;
revoke all on function public.agency_task_recur_schedule() from public, anon, authenticated;

select cron.schedule('tarefas-recorrentes','15 3 * * *','select public.agency_task_recur_schedule()');
CREATE OR REPLACE FUNCTION public.agency_tasks_update(p_ids uuid[], p_patch jsonb)
 RETURNS SETOF operational_tasks
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare expected integer;owned integer;
begin
 if auth.uid() is null then raise exception 'Autenticação obrigatória';end if;
 select count(distinct v) into expected from unnest(p_ids) v;
 if expected<1 or expected>200 then raise exception 'Selecione de 1 a 200 tarefas';end if;
 if p_patch is null or jsonb_typeof(p_patch)<>'object' or p_patch='{}'::jsonb then raise exception 'Alteração inválida';end if;
 if exists(select 1 from jsonb_object_keys(p_patch) k where k not in('status','priority','end_date','assignee_name','title','description','start_date','client_id','recurrence','recurrence_interval','recurrence_days','assignee_user_id','area','recurrence_until','recurrence_mode')) then raise exception 'Campo não permitido';end if;
 if p_patch?'status' and coalesce(p_patch->>'status','') not in('pendente','em andamento','concluída','cancelada') then raise exception 'Status inválido';end if;
 if p_patch?'priority' and coalesce(p_patch->>'priority','') not in('baixa','média','alta') then raise exception 'Prioridade inválida';end if;
 if p_patch?'assignee_name' and length(coalesce(p_patch->>'assignee_name',''))>120 then raise exception 'Responsável muito longo';end if;
 if p_patch?'title' and length(trim(coalesce(p_patch->>'title','')))=0 then raise exception 'Título obrigatório';end if;
 if p_patch?'client_id' and nullif(p_patch->>'client_id','') is not null and not exists(select 1 from public.clients where id=(p_patch->>'client_id')::uuid and user_id=auth.uid()) then raise exception 'Cliente indisponível';end if;
 if p_patch?'recurrence' and coalesce(p_patch->>'recurrence','') not in('none','daily','weekly','monthly','yearly') then raise exception 'Recorrência inválida';end if;
 if p_patch?'recurrence_interval' and coalesce((p_patch->>'recurrence_interval')::integer,0) not between 1 and 1000 then raise exception 'Intervalo inválido';end if;
 if p_patch?'recurrence_days' then
  if jsonb_typeof(p_patch->'recurrence_days') is distinct from 'array' then raise exception 'Dias inválidos';end if;
  if exists(select 1 from jsonb_array_elements_text(p_patch->'recurrence_days') d where d !~ '^[0-9]{1,2}$' or d::integer>31) then raise exception 'Dias inválidos';end if;
 end if;
 if p_patch?'recurrence_mode' and coalesce(p_patch->>'recurrence_mode','') not in('on_complete','on_schedule') then raise exception 'Modo de recorrência inválido';end if;
 if p_patch?'recurrence_until' and nullif(p_patch->>'recurrence_until','') is not null and (p_patch->>'recurrence_until') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Data final inválida';end if;
 if p_patch?'assignee_user_id' and nullif(p_patch->>'assignee_user_id','')::uuid is not null and (p_patch->>'assignee_user_id')::uuid<>auth.uid() then raise exception 'Selecione sua própria conta';end if;
 perform id from public.operational_tasks where id=any(p_ids) and user_id=auth.uid() order by id for update;
 select count(*) into owned from public.operational_tasks where id=any(p_ids) and user_id=auth.uid();
 if owned<>expected then raise exception 'Tarefa indisponível. Nenhuma tarefa foi alterada';end if;
 if (p_patch?'end_date' or p_patch?'start_date') and exists(select 1 from public.operational_tasks where id=any(p_ids) and user_id=auth.uid() and (case when p_patch?'start_date' then nullif(p_patch->>'start_date','')::date else start_date end)>(case when p_patch?'end_date' then nullif(p_patch->>'end_date','')::date else end_date end)) then raise exception 'O prazo deve ser igual ou posterior à data de início';end if;
 return query update public.operational_tasks set
 status=case when p_patch?'status' then p_patch->>'status' else status end,
 priority=case when p_patch?'priority' then p_patch->>'priority' else priority end,
 end_date=case when p_patch?'end_date' then nullif(p_patch->>'end_date','')::date else end_date end,
 assignee_user_id=case when p_patch?'assignee_user_id' then nullif(p_patch->>'assignee_user_id','')::uuid else assignee_user_id end,
 area=case when p_patch?'area' then coalesce(p_patch->>'area','') else area end,
 assignee_name=case when p_patch?'assignee_name' then trim(coalesce(p_patch->>'assignee_name','')) else assignee_name end,
 title=case when p_patch?'title' then trim(p_patch->>'title') else title end,
 description=case when p_patch?'description' then coalesce(p_patch->>'description','') else description end,
 start_date=case when p_patch?'start_date' then nullif(p_patch->>'start_date','')::date else start_date end,
 client_id=case when p_patch?'client_id' then nullif(p_patch->>'client_id','')::uuid else client_id end,
 recurrence=case when p_patch?'recurrence' then p_patch->>'recurrence' else recurrence end,
 recurrence_interval=case when p_patch?'recurrence_interval' then (p_patch->>'recurrence_interval')::integer else recurrence_interval end,
 recurrence_days=case when p_patch?'recurrence_days' then p_patch->'recurrence_days' else recurrence_days end,
 recurrence_until=case when p_patch?'recurrence_until' then nullif(p_patch->>'recurrence_until','')::date else recurrence_until end,
 recurrence_mode=case when p_patch?'recurrence_mode' then p_patch->>'recurrence_mode' else recurrence_mode end
 where id=any(p_ids) and user_id=auth.uid() returning *;
end;$function$
;
