-- Excluir um lead apagava o card antigo da agência, travado por estas duas chaves (on delete restrict).
alter table public.agency_whatsapp_lead_links drop constraint if exists agency_whatsapp_lead_links_card_id_fkey,
  add constraint agency_whatsapp_lead_links_card_id_fkey foreign key (card_id) references public.agency_pipeline_cards(id) on delete cascade;
alter table public.agency_client_progress drop constraint if exists agency_client_progress_card_id_fkey,
  add constraint agency_client_progress_card_id_fkey foreign key (card_id) references public.agency_pipeline_cards(id) on delete set null;
