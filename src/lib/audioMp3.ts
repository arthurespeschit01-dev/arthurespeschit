import { Mp3Encoder } from "@breezystack/lamejs";
// O WhatsApp recusa o áudio gravado pelo navegador (webm ou mp4 fragmentado, erro 131053). MP3 ele aceita.
export const needsMp3 = (type: string) => type.startsWith("audio/") && !/^audio\/(mpeg|ogg|aac|amr)/.test(type);
export function pcmToMp3(samples: Float32Array, rate: number) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-1, Math.min(1, samples[i])) * 0x7fff;
  const enc = new Mp3Encoder(1, rate, 64), parts: Uint8Array[] = [];
  for (let i = 0; i < pcm.length; i += 1152) {
    const b = enc.encodeBuffer(pcm.subarray(i, i + 1152));
    if (b.length) parts.push(b);
  }
  const end = enc.flush();
  if (end.length) parts.push(end);
  return parts;
}
export async function toMp3(file: File) {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    return new File(pcmToMp3(buf.getChannelData(0), buf.sampleRate) as BlobPart[], file.name.replace(/\.[^.]+$/, "") + ".mp3", { type: "audio/mpeg" });
  } catch {
    throw Error("Não foi possível converter o áudio. Tente gravar de novo.");
  } finally {
    void ctx.close();
  }
}
