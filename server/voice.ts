import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface VoiceSelection {
  lang: 'hy' | 'ru' | 'en';
  bcp47: 'hy-AM' | 'ru-RU' | 'en-US';
  voice: string;
  model: string;
  preparedText: string;
}

const VOICE_MODELS: Record<string, string> = {
  gor: 'hy_AM-gor-medium.onnx',
  irina: 'ru_RU-irina-medium.onnx',
  dmitri: 'ru_RU-dmitri-medium.onnx',
  ruslan: 'ru_RU-ruslan-medium.onnx',
  amy: 'en_US-amy-medium.onnx',
};

const ARMENIAN_RE = /[\u0531-\u058F]/;
const CYRILLIC_RE = /[а-яА-ЯёЁ]/;

export function stripMarkdownForSpeech(raw: string): string {
  return (raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>-]{1,3}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeArmenianPunctuation(text: string): string {
  // Replace sentence/clause ASCII periods with Armenian full stop (վերջակետ ։), keeping decimal points (e.g. 3.14) intact
  return text.replace(/(?<!\d)\.|\.(?!\d)/g, '։');
}

export function selectVoiceForText(rawText: string, preferredRuVoice = 'irina'): VoiceSelection {
  const cleaned = stripMarkdownForSpeech(rawText);

  if (ARMENIAN_RE.test(cleaned)) {
    return {
      lang: 'hy',
      bcp47: 'hy-AM',
      voice: 'gor',
      model: VOICE_MODELS.gor,
      preparedText: normalizeArmenianPunctuation(cleaned),
    };
  }

  if (CYRILLIC_RE.test(cleaned)) {
    const ruVoice =
      preferredRuVoice === 'dmitri' || preferredRuVoice === 'ruslan' ? preferredRuVoice : 'irina';
    return {
      lang: 'ru',
      bcp47: 'ru-RU',
      voice: ruVoice,
      model: VOICE_MODELS[ruVoice] || VOICE_MODELS.irina,
      preparedText: cleaned,
    };
  }

  return {
    lang: 'en',
    bcp47: 'en-US',
    voice: 'amy',
    model: VOICE_MODELS.amy,
    preparedText: cleaned,
  };
}

function findPiperBinary(): string | null {
  const candidates = [
    process.env.PIPER_BIN || '',
    '/home/ayvia/ayvia-ai/piper/piper',
    '/usr/local/bin/piper',
    '/usr/bin/piper',
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function voiceModelDirs(): string[] {
  return [
    process.env.PIPER_VOICES_DIR || '',
    path.resolve(process.cwd(), 'data', 'voices'),
    '/home/ayvia/ayvia-ai/voices',
    '/home/ayvia/ayvia-ai/piper/voices',
  ].filter(Boolean);
}

function findVoiceModelPath(modelFile: string): string | null {
  for (const dir of voiceModelDirs()) {
    const full = path.join(dir, modelFile);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

export function listReadyVoices(): string[] {
  const ready: string[] = [];
  if (!findPiperBinary()) return ready;
  for (const [voice, model] of Object.entries(VOICE_MODELS)) {
    if (findVoiceModelPath(model)) ready.push(voice);
  }
  return ready;
}

export async function synthesizeSpeech(
  rawText: string,
  opts?: { preferredRuVoice?: string }
): Promise<{
  ok: boolean;
  audio_b64?: string;
  mime?: string;
  voice: string;
  model: string;
  lang: 'hy' | 'ru' | 'en';
  bcp47: 'hy-AM' | 'ru-RU' | 'en-US';
  text: string;
  engine: 'piper' | 'browser';
}> {
  const sel = selectVoiceForText(rawText, opts?.preferredRuVoice || 'irina');
  if (!sel.preparedText) {
    return {
      ok: false,
      voice: sel.voice,
      model: sel.model,
      lang: sel.lang,
      bcp47: sel.bcp47,
      text: '',
      engine: 'browser',
    };
  }

  const piperBin = findPiperBinary();
  const modelPath = findVoiceModelPath(sel.model);
  if (!piperBin || !modelPath) {
    return {
      ok: false,
      voice: sel.voice,
      model: sel.model,
      lang: sel.lang,
      bcp47: sel.bcp47,
      text: sel.preparedText,
      engine: 'browser',
    };
  }

  const tmpOut = path.join(os.tmpdir(), `ayvia_tts_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.wav`);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(piperBin, ['--model', modelPath, '--output_file', tmpOut], {
        stdio: ['pipe', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0 && fs.existsSync(tmpOut)) resolve();
        else reject(new Error(`Piper exited ${code}: ${stderr.slice(0, 180)}`));
      });
      child.stdin.write(sel.preparedText + '\n');
      child.stdin.end();
    });

    const buf = fs.readFileSync(tmpOut);
    if (buf.length < 44) {
      throw new Error('Piper вернул пустой аудиофайл');
    }
    return {
      ok: true,
      audio_b64: buf.toString('base64'),
      mime: 'audio/wav',
      voice: sel.voice,
      model: sel.model,
      lang: sel.lang,
      bcp47: sel.bcp47,
      text: sel.preparedText,
      engine: 'piper',
    };
  } finally {
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {
      // ignore temp cleanup failure
    }
  }
}
