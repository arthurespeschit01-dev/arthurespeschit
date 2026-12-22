-- Salvar instância de QR Code (W-API) sempre volta a conexão para o transporte 'wapi' (antes podia ficar 'cloud' ou 'ycloud').
do $$
declare d text; old text := 'do update set instance_id=excluded.instance_id,token=excluded.token,';
begin
  d := pg_get_functiondef('public.agency_workspace_connection(uuid,text,jsonb)'::regprocedure);
  if strpos(d, 'transport=''wapi''') = 0 then
    if strpos(d, old) = 0 then raise exception 'trecho não encontrado'; end if;
    d := replace(d, old, old || 'transport=''wapi'',cloud_phone_id=null,coexistence=false,ycloud_secret=null,');
    execute d;
  end if;
end $$;
