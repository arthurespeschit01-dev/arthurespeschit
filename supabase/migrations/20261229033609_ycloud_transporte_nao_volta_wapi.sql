-- O gatilho antigo (da W-API) trocava o transporte para 'wapi' sempre que o número era gravado,
-- desfazendo o salvamento da YCloud.
create or replace function agency_private.workspace_transport_reset()
 returns trigger language plpgsql set search_path to ''
as $function$begin
 if new.transport = 'ycloud' then return new; end if;
 if new.instance_id not like 'cloud:%' then new.transport:='wapi';new.waba_id:=null;new.cloud_pin:=null;new.cloud_phone_id:=null;new.coexistence:=false;end if;return new;
end;$function$;
