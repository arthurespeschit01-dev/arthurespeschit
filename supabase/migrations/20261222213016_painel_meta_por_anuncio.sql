-- Painel comercial: lead que chegou só com o número do anúncio (meta_ad_id) conta como Meta, não "outro caminho".
do $$
declare d text;
begin
  d := pg_get_functiondef('public.agency_workspace_conversation_metrics(uuid,timestamptz,timestamptz)'::regprocedure);
  if strpos(d, 'meta_ad_id') = 0 then
    d := replace(d, $r$coalesce(attributes->>'meta_lead_id','')<>'' then 'meta'$r$,
                    $r$coalesce(attributes->>'meta_lead_id','')<>'' or coalesce(attributes->>'meta_ad_id','')<>'' then 'meta'$r$);
    if strpos(d, 'meta_ad_id') = 0 then raise exception 'trecho não encontrado'; end if;
    execute d;
  end if;
end $$;
