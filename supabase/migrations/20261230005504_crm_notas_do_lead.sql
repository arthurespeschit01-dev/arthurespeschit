-- Notas internas do lead (linha do tempo no estilo Kommo/RD): só a equipe vê, não vai para o WhatsApp.
create table if not exists public.agency_workspace_lead_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  lead_id uuid not null,
  author_id uuid default auth.uid(),
  body text not null check (length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now(),
  foreign key (lead_id, workspace_id) references public.agency_workspace_leads(id, workspace_id) on delete cascade
);
create index if not exists workspace_lead_notes_lead on public.agency_workspace_lead_notes(workspace_id, lead_id, created_at desc);
alter table public.agency_workspace_lead_notes enable row level security;
create policy exigir_2fa on public.agency_workspace_lead_notes as restrictive for all to authenticated
  using (coalesce((select auth.jwt() ->> 'aal'), 'aal1') = 'aal2') with check (coalesce((select auth.jwt() ->> 'aal'), 'aal1') = 'aal2');
create policy workspace_scoped_read on public.agency_workspace_lead_notes for select to authenticated
  using (agency_private.workspace_permission(workspace_id, 'crm', 'read'));
create policy workspace_scoped_insert on public.agency_workspace_lead_notes for insert to authenticated
  with check (agency_private.workspace_permission(workspace_id, 'crm', 'write') and author_id = auth.uid());
create policy workspace_scoped_delete on public.agency_workspace_lead_notes for delete to authenticated
  using (author_id = auth.uid() or agency_private.workspace_permission(workspace_id, 'crm', 'manage'));
grant select, insert, delete on public.agency_workspace_lead_notes to authenticated;
