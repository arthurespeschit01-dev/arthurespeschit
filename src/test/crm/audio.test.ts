import { describe, it, expect } from 'vitest';
import { needsMp3, pcmToMp3 } from '@/lib/audioMp3';
describe('áudio para o WhatsApp', () => {
  it('converte só o que o WhatsApp recusa', () => {
    expect(needsMp3('audio/mp4')).toBe(true);
    expect(needsMp3('audio/webm;codecs=opus')).toBe(true);
    expect(needsMp3('audio/mpeg')).toBe(false);
    expect(needsMp3('audio/ogg; codecs=opus')).toBe(false);
    expect(needsMp3('image/png')).toBe(false);
  });
  it('gera MP3 válido (cabeçalho de quadro MPEG)', () => {
    const s = new Float32Array(48000).map((_, i) => Math.sin(i / 10));
    const parts = pcmToMp3(s, 48000);
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
    expect(all.length).toBeGreaterThan(1000);
    expect(all[0]).toBe(0xff);
    expect(all[1] & 0xe0).toBe(0xe0);
  });
});
