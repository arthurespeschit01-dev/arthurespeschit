-- Onda 1 (22/12/2026): tokens fora do alcance do navegador, funções de trigger sem EXECUTE público,
-- reconciliação do WhatsApp da agência a cada 5 min (era 1 min: ~43 mil chamadas/mês por conexão).

-- 1) Tokens Meta/Google: o front só lê colunas sem segredo; as Edge Functions usam service_role.
revoke select on public.meta_connections, public.meta_pending_connections, public.google_ads_connections from anon, authenticated;
grant select (id, user_id, client_id, token_expires_at, meta_user_id, selected_ad_account_id, selected_ad_account_name, created_at, updated_at, organization_id)
  on public.meta_connections to authenticated;
grant select (user_id, token_expires_at, meta_user_id, created_at, updated_at, selected_ad_account_id, selected_ad_account_name)
  on public.meta_pending_connections to authenticated;
grant select (id, user_id, client_id, token_expires_at, selected_customer_id, selected_customer_name, login_customer_id, created_at, updated_at, organization_id)
  on public.google_ads_connections to authenticated;

-- 2) Funções de trigger não precisam de EXECUTE para disparar.
revoke execute on function public.fin_set_updated_at(), public.handle_new_organization(), public.handle_new_user_org(),
  public.set_organization_id_from_user(), public.rls_auto_enable() from public, anon, authenticated;

-- 3) Reconciliação W-API da agência: 1 min -> 5 min (os webhooks continuam entregando em tempo real).
select cron.alter_job(job_id := (select jobid from cron.job where jobname = 'agency-whatsapp-reconcile'), schedule := '*/5 * * * *');
