import { describe, it, expect } from 'vitest';
import { sem2fa } from '../../../supabase/functions/_shared/aal';

const jwt = (p: object) => `x.${btoa(JSON.stringify(p)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.y`;
const req = (t?: string) => new Request('https://x', { headers: t ? { Authorization: `Bearer ${t}` } : {} });

describe('sem2fa', () => {
  it('bloqueia sessão de usuário sem 2FA', () => expect(sem2fa(req(jwt({ role: 'authenticated', aal: 'aal1' })))).toBe(true));
  it('libera sessão com 2FA', () => expect(sem2fa(req(jwt({ role: 'authenticated', aal: 'aal2' })))).toBe(false));
  it('não bloqueia chave anônima (o getUser recusa depois)', () => expect(sem2fa(req(jwt({ role: 'anon' })))).toBe(false));
  it('bloqueia token ilegível', () => expect(sem2fa(req('lixo'))).toBe(true));
});
