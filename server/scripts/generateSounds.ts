import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve(process.cwd(), 'client/public/sounds');
fs.mkdirSync(outDir, { recursive: true });

function writeWav(filename: string, samples: Float32Array, sampleRate = 22050): void {
  const numSamples = samples.length;
  const buffer = Buffer.alloc(44 + numSamples * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + numSamples * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(numSamples * 2, 40);

  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  fs.writeFileSync(path.join(outDir, filename), buffer);
}

function synthTone(freqs: number[], durSec: number, wave: 'sine' | 'square' | 'triangle' = 'sine', gain = 0.25): Float32Array {
  const sr = 22050;
  const total = Math.floor(sr * durSec);
  const out = new Float32Array(total);
  const segLen = total / freqs.length;

  for (let i = 0; i < total; i++) {
    const idx = Math.min(freqs.length - 1, Math.floor(i / segLen));
    const f = freqs[idx];
    const t = i / sr;
    const localT = (i % segLen) / segLen;
    const env = Math.sin(Math.PI * Math.min(1, localT * 8)) * (1 - localT * 0.7);
    let val = 0;
    const phase = 2 * Math.PI * f * t;
    if (wave === 'sine') val = Math.sin(phase);
    else if (wave === 'square') val = Math.sin(phase) >= 0 ? 0.6 : -0.6;
    else val = (2 / Math.PI) * Math.asin(Math.sin(phase));
    out[i] = val * env * gain;
  }
  return out;
}

writeWav('correct.wav', synthTone([523.25, 659.25, 783.99], 0.24, 'triangle', 0.25));
writeWav('wrong.wav', synthTone([190, 145], 0.22, 'square', 0.16));
writeWav('hint.wav', synthTone([440, 587.33], 0.18, 'sine', 0.2));
writeWav('tick.wav', synthTone([880], 0.05, 'sine', 0.12));
writeWav('card.wav', synthTone([392, 523.25, 659.25, 1046.5], 0.35, 'triangle', 0.25));
writeWav('victory.wav', synthTone([523.25, 659.25, 783.99, 1046.5, 1318.5], 0.65, 'triangle', 0.28));

console.log('Generated 6 local WAV sound effects in client/public/sounds/');
