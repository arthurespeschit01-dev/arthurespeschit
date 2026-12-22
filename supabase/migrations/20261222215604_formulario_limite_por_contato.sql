-- Formulário público: o mesmo contato envia no máximo 2 vezes o mesmo formulário em 24 h (evita spam e lead duplicado).
CREATE OR REPLACE FUNCTION public.agency_workspace_submit_form_v2(p_token text, p_request uuid, p_answers jsonb, p_attribution jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$declare result jsonb;r record;n int;begin
 result:=public.agency_workspace_submit_form(p_token,p_request,p_answers);
 select s.workspace_id,s.lead_id,s.form_id into r from public.agency_workspace_form_submissions s join public.agency_workspace_forms f on f.id=s.form_id where f.token=p_token and s.request_id=p_request;
 if r.lead_id is not null then
  select count(*) into n from public.agency_workspace_form_submissions where form_id=r.form_id and lead_id=r.lead_id and created_at>now()-interval '24 hours';
  if n>2 then raise exception 'Você já enviou este formulário. Aguarde o nosso contato.' using errcode='P0001'; end if;
  perform agency_private.attach_workspace_click(r.workspace_id,r.lead_id,p_attribution);
 end if;return result;
end;$function$;
