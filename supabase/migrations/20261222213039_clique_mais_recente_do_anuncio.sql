-- Lead que volta por um anúncio novo: o clique novo (ctwa_clid, anúncio, URL) substitui o antigo,
-- para a Meta atribuir a conversão ao anúncio certo. Os demais atributos continuam do primeiro contato.
do $$
declare d text; old text := $o$set attributes=coalesce(p_attributes,'{}')||attributes where id=p_lead$o$;
begin
  d := pg_get_functiondef('agency_private.attach_workspace_click(uuid,uuid,jsonb)'::regprocedure);
  if strpos(d, 'ctwa_recent') = 0 then
    if strpos(d, old) = 0 then raise exception 'trecho não encontrado'; end if;
    d := replace(d, old, $n$set attributes=coalesce(p_attributes,'{}')||attributes||case when coalesce(p_attributes->>'ctwa_clid','')<>'' /* ctwa_recent */ then jsonb_strip_nulls(jsonb_build_object('ctwa_clid',p_attributes->'ctwa_clid','meta_ad_id',p_attributes->'meta_ad_id','source_url',p_attributes->'source_url','utm_source',p_attributes->'utm_source')) else '{}'::jsonb end where id=p_lead$n$);
    execute d;
  end if;
end $$;
