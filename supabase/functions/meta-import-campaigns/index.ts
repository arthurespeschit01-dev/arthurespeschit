// Importa campanhas reais da Meta + métricas ricas (insights por objetivo) e faz upsert em campaigns.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { sem2fa } from "../_shared/aal.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const GRAPH = 'https://graph.facebook.com/v21.0';

const VALID_PRESETS = new Set([
  'today', 'yesterday', 'last_7d', 'last_14d', 'last_30d', 'last_90d',
  'this_week_mon_sun', 'last_week_mon_sun', 'this_month', 'last_month', 'maximum',
]);

function normalizePreset(p: string | undefined): string {
  if (!p) return 'maximum';
  if (p === 'this_week') return 'this_week_mon_sun';
  if (p === 'last_week') return 'last_week_mon_sun';
  return p;
}

function parseActions(ins: any) {
  // Parsing alinhado com as colunas oficiais do Gerenciador de Anúncios.
  // NUNCA soma variações do mesmo evento (evita dupla contagem).
  let messages = 0, messagesFallback = 0;
  let postEng = 0, pageEng = 0;
  let leadStd = 0, leadGrouped = 0, leadPixel = 0;
  let purchaseStd = 0, purchaseOmni = 0, purchasePixel = 0, purchaseOnsite = 0;
  let link_clicks = 0, video_views = 0;
  let followers = 0, profile_visits = 0;

  for (const a of (ins?.actions || [])) {
    const v = parseFloat(a.value || '0') || 0;
    const t = a.action_type;
    if (t === 'onsite_conversion.messaging_conversation_started_7d') messages = v;
    else if (t === 'onsite_conversion.messaging_conversation_started') messagesFallback = Math.max(messagesFallback, v);
    else if (t === 'onsite_conversion.total_messaging_connection') messagesFallback = Math.max(messagesFallback, v);
    if (t === 'post_engagement') postEng = v;
    if (t === 'page_engagement') pageEng = v;
    if (t === 'lead') leadStd = v;
    if (t === 'onsite_conversion.lead_grouped') leadGrouped = v;
    if (t === 'offsite_conversion.fb_pixel_lead') leadPixel = v;
    if (t === 'purchase') purchaseStd = v;
    if (t === 'omni_purchase') purchaseOmni = v;
    if (t === 'offsite_conversion.fb_pixel_purchase') purchasePixel = v;
    if (t === 'onsite_web_purchase') purchaseOnsite = v;
    if (t === 'link_click') link_clicks = v;
    if (t === 'video_view') video_views = v;
    if (t === 'follow' || t === 'onsite_conversion.follow' || t === 'page_likes') followers = Math.max(followers, v);
    if (t === 'onsite_conversion.profile_visit') profile_visits = Math.max(profile_visits, v);
  }
  if (messages === 0) messages = messagesFallback;
  const engagements = postEng > 0 ? postEng : pageEng;
  // Paridade com Ads Manager: prioridade (não Math.max) entre variações da mesma conversão
  const leads = leadGrouped || leadStd || leadPixel;
  const purchases = purchaseOmni || purchaseStd || purchasePixel || purchaseOnsite;

  let revenueStd = 0, revenueOmni = 0, revenuePixel = 0, revenueOnsite = 0;
  for (const a of (ins?.action_values || [])) {
    const v = parseFloat(a.value || '0') || 0;
    if (a.action_type === 'purchase') revenueStd = v;
    if (a.action_type === 'omni_purchase') revenueOmni = v;
    if (a.action_type === 'offsite_conversion.fb_pixel_purchase') revenuePixel = v;
    if (a.action_type === 'onsite_web_purchase') revenueOnsite = v;
  }
  const revenue = revenueOmni || revenueStd || revenuePixel || revenueOnsite;

  return { leads, purchases, messages, link_clicks, video_views, revenue, engagements, followers, profile_visits };
}

function cpaForObjective(objective: string, spend: number, leads: number, purchases: number, messages: number) {
  const o = (objective || '').toUpperCase();
  if (o.includes('LEAD')) return leads > 0 ? spend / leads : 0;
  if (o.includes('SALES') || o.includes('CONVERSIONS') || o.includes('PURCHASE')) return purchases > 0 ? spend / purchases : 0;
  if (o.includes('MESSAGES')) return messages > 0 ? spend / messages : 0; // só MESSAGES, não ENGAGEMENT
  if (leads > 0) return spend / leads;
  if (purchases > 0) return spend / purchases;
  return 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: corsHeaders });
    }
    const supabase = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    if (sem2fa(req)) return new Response(JSON.stringify({ error: 'Confirme o login com o código de 2 fatores.' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData?.user?.id;
    if (!userId) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: corsHeaders });

    const { client_id, date_preset, since, until } = await req.json();
    if (!client_id) {
      return new Response(JSON.stringify({ error: 'client_id required' }), { status: 400, headers: corsHeaders });
    }

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: conn } = await admin.from('meta_connections')
      .select('*').eq('client_id', client_id).eq('user_id', userId).maybeSingle();
    if (!conn) return new Response(JSON.stringify({ error: 'no_connection' }), { status: 404, headers: corsHeaders });
    if (!conn.selected_ad_account_id) {
      return new Response(JSON.stringify({ error: 'no_selected_account' }), { status: 400, headers: corsHeaders });
    }

    const accountId = conn.selected_ad_account_id;
    const accessToken = conn.access_token;

    // Limpar campanhas Meta deste cliente que pertencem a outras contas (troca de conta)
    const { data: stale } = await admin.from('campaigns')
      .select('id')
      .eq('client_id', client_id)
      .eq('source', 'meta')
      .neq('meta_ad_account_id', accountId);
    if (stale && stale.length > 0) {
      const staleIds = stale.map((s: any) => s.id);
      await admin.from('creatives').delete().in('campaign_id', staleIds);
      await admin.from('ad_sets').delete().in('campaign_id', staleIds);
      await admin.from('campaigns').delete().in('id', staleIds);
      console.log(`Removed ${staleIds.length} stale campaigns from other accounts`);
    }

    async function fetchAllPages(url: string): Promise<any[]> {
      const out: any[] = [];
      let next: string | null = url;
      let safety = 0;
      while (next && safety < 20) {
        const r = await fetch(next);
        const j = await r.json();
        if (!r.ok) throw new Error(`Meta: ${JSON.stringify(j)}`);
        out.push(...(j.data || []));
        next = j.paging?.next || null;
        safety++;
      }
      return out;
    }

    // Time param
    let timeParam = '';
    let usedPreset = 'maximum';
    if (since && until) {
      timeParam = `&time_range=${encodeURIComponent(JSON.stringify({ since, until }))}`;
      usedPreset = `${since}_${until}`;
    } else {
      const norm = normalizePreset(date_preset);
      usedPreset = VALID_PRESETS.has(norm) ? norm : 'maximum';
      timeParam = `&date_preset=${usedPreset}`;
    }

    const fields = 'id,name,status,objective,daily_budget,lifetime_budget,start_time';
    const campsUrl = `${GRAPH}/${accountId}/campaigns?fields=${fields}&limit=50&access_token=${accessToken}`;
    const campaigns = await fetchAllPages(campsUrl);
    console.log(`Found ${campaigns.length} campaigns for account ${accountId}`);

    // Insights ricos por campanha (com atribuição padrão do Ads Manager para paridade)
    const insightFields = 'campaign_id,spend,impressions,clicks,ctr,cpc,cpm,reach,frequency,actions,action_values';
    const attribParam = `&use_unified_attribution_setting=true&action_attribution_windows=${encodeURIComponent('["7d_click","1d_view"]')}&action_report_time=mixed`;
    const insightsUrl = `${GRAPH}/${accountId}/insights?level=campaign&fields=${insightFields}${timeParam}${attribParam}&limit=200&access_token=${accessToken}`;
    const insightsMap = new Map<string, any>();
    try {
      const insights = await fetchAllPages(insightsUrl);
      for (const row of insights) insightsMap.set(row.campaign_id, row);
      if (insights[0]) console.log('[meta-import-campaigns] sample action_types:', (insights[0].actions || []).map((a: any) => a.action_type));
    } catch (e) {
      console.warn('insights failed (continuing without metrics):', String(e));
    }

    // Buscar optimization_goal + destination_type por campanha (a partir dos adsets oficiais).
    // destination_type identifica WHATSAPP/MESSENGER/WEBSITE/APP — fonte da verdade junto com objective.
    const optGoalByCampaign = new Map<string, string>();
    const destTypeByCampaign = new Map<string, string>();
    try {
      const adsetsUrl = `${GRAPH}/${accountId}/adsets?fields=id,campaign_id,optimization_goal,destination_type&limit=200&access_token=${accessToken}`;
      const adsets = await fetchAllPages(adsetsUrl);
      for (const a of adsets) {
        const cid = a.campaign_id;
        const og = (a.optimization_goal || '').toString();
        const dt = (a.destination_type || '').toString().toUpperCase();
        if (!cid) continue;
        if (og) {
          const cur = optGoalByCampaign.get(cid);
          if (!cur || og === 'CONVERSATIONS') optGoalByCampaign.set(cid, og);
        }
        if (dt) {
          // Prioriza WHATSAPP/MESSENGER quando existir (mais específico)
          const curDt = destTypeByCampaign.get(cid);
          if (!curDt || dt === 'WHATSAPP' || dt === 'MESSENGER') destTypeByCampaign.set(cid, dt);
        }
      }
    } catch (e) {
      console.warn('adsets fetch for optimization_goal/destination_type failed:', String(e));
    }

    const statusMap: Record<string, string> = {
      ACTIVE: 'Ativa', PAUSED: 'Pausada', DELETED: 'Encerrada', ARCHIVED: 'Encerrada',
    };

    let imported = 0;
    for (const c of campaigns) {
      const ins = insightsMap.get(c.id);
      const spend = ins ? parseFloat(ins.spend || '0') : 0;
      const impressions = ins ? parseInt(ins.impressions || '0') : 0;
      const clicks = ins ? parseInt(ins.clicks || '0') : 0;
      const ctr = ins ? parseFloat(ins.ctr || '0') : 0;
      const cpc = ins ? parseFloat(ins.cpc || '0') : 0;
      const cpm = ins ? parseFloat(ins.cpm || '0') : 0;
      const reach = ins ? parseInt(ins.reach || '0') : 0;
      const frequency = ins ? parseFloat(ins.frequency || '0') : 0;
      const acts = parseActions(ins || {});
      const cpa = cpaForObjective(c.objective || '', spend, acts.leads, acts.purchases, acts.messages);
      const roas = spend > 0 ? acts.revenue / spend : 0;
      const budget = c.daily_budget ? parseFloat(c.daily_budget) / 100 : (c.lifetime_budget ? parseFloat(c.lifetime_budget) / 100 : 0);

      const payload = {
        user_id: userId,
        client_id,
        name: c.name,
        platform: 'Meta Ads',
        objective: c.objective || '',
        optimization_goal: optGoalByCampaign.get(c.id) || '',
        destination_type: destTypeByCampaign.get(c.id) || '',
        status: statusMap[c.status] || c.status,
        start_date: c.start_time ? c.start_time.slice(0, 10) : '',
        budget,
        notes: '',
        source: 'meta',
        meta_campaign_id: c.id,
        meta_ad_account_id: accountId,
        spend, impressions, clicks, ctr, cpc, cpm, reach, frequency,
        leads: acts.leads, purchases: acts.purchases, revenue: acts.revenue,
        messages: acts.messages, link_clicks: acts.link_clicks, video_views: acts.video_views, engagements: acts.engagements,
        followers: acts.followers, profile_visits: acts.profile_visits,
        cpa, roas,
        date_preset: usedPreset,
        last_synced_at: new Date().toISOString(),
      };

      const { data: existing } = await admin.from('campaigns')
        .select('id').eq('client_id', client_id).eq('meta_campaign_id', c.id).maybeSingle();
      if (existing) {
        await admin.from('campaigns').update(payload).eq('id', existing.id);
      } else {
        await admin.from('campaigns').insert(payload);
      }
      imported++;
    }

    return new Response(JSON.stringify({ imported, total: campaigns.length, date_preset: usedPreset }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: corsHeaders });
  }
});
