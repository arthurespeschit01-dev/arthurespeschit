// Retorna o iframe HTML oficial de preview de um ad da Meta (tamanho cheio).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { sem2fa } from "../_shared/aal.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const GRAPH = 'https://graph.facebook.com/v21.0';

// Formatos disponíveis: https://developers.facebook.com/docs/marketing-api/generatepreview
const VALID_FORMATS = new Set([
  'DESKTOP_FEED_STANDARD',
  'MOBILE_FEED_STANDARD',
  'INSTAGRAM_STANDARD',
  'INSTAGRAM_STORY',
  'INSTAGRAM_REELS',
  'FACEBOOK_REELS_MOBILE',
  'MOBILE_FEED_BASIC',
]);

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

    const { client_id, meta_ad_id, format } = await req.json();
    if (!client_id || !meta_ad_id) {
      return new Response(JSON.stringify({ error: 'client_id and meta_ad_id required' }), { status: 400, headers: corsHeaders });
    }
    const adFormat = VALID_FORMATS.has(format) ? format : 'DESKTOP_FEED_STANDARD';

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: conn } = await admin.from('meta_connections')
      .select('access_token').eq('client_id', client_id).eq('user_id', userId).maybeSingle();
    if (!conn?.access_token) {
      return new Response(JSON.stringify({ error: 'no_connection' }), { status: 400, headers: corsHeaders });
    }

    const url = `${GRAPH}/${meta_ad_id}/previews?ad_format=${adFormat}&access_token=${conn.access_token}`;
    const r = await fetch(url);
    const j = await r.json();
    if (!r.ok) {
      return new Response(JSON.stringify({ error: j }), { status: 400, headers: corsHeaders });
    }
    const html = j.data?.[0]?.body || '';
    return new Response(JSON.stringify({ html, format: adFormat }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: corsHeaders });
  }
});
