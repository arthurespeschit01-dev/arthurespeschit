import { describe, it, expect } from 'vitest';
import { brPhoneVariants } from '../../../supabase/functions/_shared/workspace-cloud';
import { ycloudEvents, ycloudSignatureOk, ycloudProvider, sameBrPhone, ycloudNumber, ycloudConnect, ycloudMedia, ycloudStatus } from '../../../supabase/functions/_shared/workspace-ycloud';

// jsdom não tem AbortSignal.timeout
if (!('timeout' in AbortSignal)) (AbortSignal as unknown as { timeout: () => AbortSignal }).timeout = () => new AbortController().signal;
const c = { workspace_id: 'w', instance_id: '5531999990000', token: 'k', enabled: true, active_account_id: 'a' };
const evento = {
  id: 'evt_1', type: 'whatsapp.inbound_message.received', createTime: '2026-12-22T12:00:00.000Z',
  whatsappInboundMessage: {
    id: 'm1', wamid: 'wamid.1', from: '+5531988887777', to: '+5531999990000', sendTime: '2026-12-22T12:00:00.000Z',
    customerProfile: { name: 'Maria' }, type: 'text', text: { body: 'Oi, vi o anúncio' },
    referral: { source_url: 'https://fb.me/x', source_type: 'ad', source_id: '120200', ctwa_clid: 'abc' },
  },
};

async function assinar(t: number, raw: string, secret: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${raw}`)));
  return `t=${t},s=${[...mac].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

describe('YCloud', () => {
  it('reconhece celular com ou sem o 9', () => {
    expect(sameBrPhone('553171789803', '5531971789803')).toBe(true);
    expect(sameBrPhone('5531971789803', '5531971789803')).toBe(true);
    expect(sameBrPhone('553171789803', '5531971789804')).toBe(false);
  });
  it('apaga o webhook antigo da mesma URL antes de criar outro', async () => {
    const calls: string[] = [];
    const req = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method} ${String(url).split('/v2/')[1]}`);
      if (String(url).includes('phoneNumbers')) return new Response(JSON.stringify({ items: [{ phoneNumber: '+553171789803', wabaId: 'W' }] }));
      if (init?.method === 'GET') return new Response(JSON.stringify({ items: [{ id: 'a', url: 'https://x/h' }, { id: 'b', url: 'https://outro' }] }));
      return new Response(JSON.stringify({ secret: 's' }));
    }) as unknown as typeof fetch;
    expect(await ycloudConnect('k', '553171789803', 'https://x/h', req)).toMatchObject({ wabaId: 'W', secret: 's' });
    expect(calls).toContain('DELETE webhookEndpoints/a');
    expect(calls).not.toContain('DELETE webhookEndpoints/b');
  });
  it('mensagem enviada pelo celular entra como saída', () => {
    const ev = ycloudEvents({ type: 'whatsapp.smb.message.echoes', whatsappMessage: { wamid: 'w1', from: '+553171789803', to: '+5531993965128', type: 'text', text: { body: 'oi, tudo bem?' } } }, { instance_id: '553171789803' });
    expect(ev).toMatchObject([{ direction: 'saida', phone: '5531993965128', body: 'oi, tudo bem?', contactName: '' }]);
  });
  it('aceita o número da empresa com ou sem o 9', () => {
    expect(ycloudEvents(evento, { ...c, instance_id: '553199990000' })).toHaveLength(1);
  });
  it('janela de 24h procura o contato com e sem o 9', () => {
    expect(brPhoneVariants('5531988887777').sort()).toEqual(['553188887777', '5531988887777'].sort());
    expect(brPhoneVariants('553188887777').sort()).toEqual(['553188887777', '5531988887777'].sort());
    expect(brPhoneVariants('14155550100')).toEqual(['14155550100']);
  });
  it('áudio recebido traz o link para baixar, e a chave só vai para a YCloud', async () => {
    const [ev] = ycloudEvents({ type: 'whatsapp.inbound_message.received', whatsappInboundMessage: { wamid: 'w2', from: '+5531993965128', to: '+553171789803', type: 'audio', audio: { link: 'https://api.ycloud.com/v2/whatsapp/media/download/x', mime_type: 'audio/ogg; codecs=opus' } } }, { instance_id: '553171789803' });
    expect(ev).toMatchObject({ kind: 'audio', mediaLink: 'https://api.ycloud.com/v2/whatsapp/media/download/x' });
    const seen: any[] = [];
    const req = (async (_u: string, init?: RequestInit) => { seen.push(init?.headers); return new Response('abc'); }) as unknown as typeof fetch;
    expect(await ycloudMedia('k', 'https://api.ycloud.com/a', req)).not.toBeNull();
    await ycloudMedia('k', 'https://outro.com/a', req);
    expect(seen[0]).toEqual({ 'X-API-Key': 'k' });
    expect(seen[1]).toBeUndefined();
  });
  it('status de entrega: falha traz o motivo em português', () => {
    expect(ycloudStatus({ type: 'whatsapp.message.updated', whatsappMessage: { wamid: 'w', status: 'failed', errorCode: '131053', errorMessage: 'x' } })).toEqual({ wamid: 'w', status: 'failed', error: 'O WhatsApp não aceitou o formato do arquivo.' });
    expect(ycloudStatus({ type: 'whatsapp.message.updated', whatsappMessage: { wamid: 'w', status: 'read' } })).toEqual({ wamid: 'w', status: 'read', error: null });
    expect(ycloudStatus({ type: 'outro' })).toBeNull();
  });
  it('acha o número digitado sem o 55 e com o 9', async () => {
    const req = (async () => new Response(JSON.stringify({ items: [{ phoneNumber: '+553171789803' }] }))) as typeof fetch;
    expect(await ycloudNumber('k', '(31) 97178-9803', req)).toMatchObject({ phoneNumber: '+553171789803' });
  });
  it('converte mensagem recebida com origem do anúncio', () => {
    const [e] = ycloudEvents(evento, c);
    expect(e).toMatchObject({ providerId: 'wamid.1', phone: '5531988887777', body: 'Oi, vi o anúncio', direction: 'entrada', contactName: 'Maria' });
    expect(e.attribution).toEqual({ utm_source: 'meta', ctwa_clid: 'abc', meta_ad_id: '120200', source_url: 'https://fb.me/x' });
  });
  it('ignora mensagem de outro número da conta', () => {
    expect(ycloudEvents({ ...evento, whatsappInboundMessage: { ...evento.whatsappInboundMessage, to: '+5511900000000' } }, c)).toEqual([]);
  });
  it('confere a assinatura do webhook', async () => {
    const raw = JSON.stringify(evento), t = Math.floor(Date.now() / 1000);
    expect(await ycloudSignatureOk(raw, await assinar(t, raw, 'seg'), 'seg')).toBe(true);
    expect(await ycloudSignatureOk(raw, await assinar(t, raw, 'outro'), 'seg')).toBe(false);
    expect(await ycloudSignatureOk(raw + ' ', await assinar(t, raw, 'seg'), 'seg')).toBe(false);
    expect(await ycloudSignatureOk(raw, await assinar(t - 3600, raw, 'seg'), 'seg')).toBe(false);
  });
  it('envia texto pelo sendDirectly com DDI', async () => {
    const chamadas: any[] = [];
    const fake = (async (url: string, init: any) => { chamadas.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ id: 'y1', wamid: 'wamid.9' }), { status: 200 }); }) as any;
    const chain: any = { select: () => chain, eq: () => chain, in: () => chain, gte: () => chain, limit: async () => ({ data: [{ created_at: new Date().toISOString() }], error: null }) };
    const db = { from: () => chain };
    const r = await ycloudProvider(db, c, 'message/send-text', { phone: '5531988887777', message: 'Olá' }, fake).catch((e: Error) => e);
    expect(r).toEqual({ messageId: 'wamid.9' });
    expect(chamadas[0].url).toBe('https://api.ycloud.com/v2/whatsapp/messages/sendDirectly');
    expect(chamadas[0].body).toMatchObject({ from: '+5531999990000', to: '+5531988887777', type: 'text', text: { body: 'Olá' } });
  });
});
