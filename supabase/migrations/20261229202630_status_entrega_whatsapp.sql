-- Status de entrega da mensagem enviada (sent/delivered/read/failed) e o motivo da falha, vindos da YCloud.
alter table public.agency_workspace_messages add column if not exists delivery_status text check (delivery_status in ('sent','delivered','read','failed')),
  add column if not exists delivery_error text check (length(delivery_error) <= 300);
