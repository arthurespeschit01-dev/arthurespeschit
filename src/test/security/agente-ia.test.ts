import { describe, it, expect } from 'vitest';
import { agentReply } from '../../../supabase/functions/_shared/workspace-agent';

if (!('timeout' in AbortSignal)) (AbortSignal as unknown as { timeout: () => AbortSignal }).timeout = () => new AbortController().signal;
const job = {
  api_key: 'k'.repeat(30), model: 'm',
  agent: { name: 'Ana', company: 'Clínica X', tone: '', questions: ['Qual procedimento?'], never_do: '', qualify_rule: '', handoff_when: '' },
  lead: { name: 'Maria', answers: [] },
  conversation: [{ de: 'cliente', texto: 'Oi, vim pelo site' }],
};
const resposta = (content: unknown, ok = true) =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: ok ? 200 : 401 })) as unknown as typeof fetch;

describe('Agente de IA', () => {
  it('devolve resposta, status e respostas da qualificação', async () => {
    const r = await agentReply(job, resposta({ reply: ' Oi Maria! Qual procedimento? ', status: 'in_progress', temperature: 'morno', summary: 's', answers: [{ question: 'q', answer: 'a' }, { bad: 1 }] }));
    expect(r.reply).toBe('Oi Maria! Qual procedimento?');
    expect(r.status).toBe('in_progress');
    expect(r.answers).toEqual([{ question: 'q', answer: 'a' }]);
  });
  it('recusa status inventado pela IA', async () => {
    await expect(agentReply(job, resposta({ reply: 'x', status: 'vendido', temperature: 'frio', summary: '', answers: [] }))).rejects.toThrow('resposta válida');
  });
  it('explica erro de chave', async () => {
    await expect(agentReply(job, resposta({}, false))).rejects.toThrow('Confira a chave');
  });
});
