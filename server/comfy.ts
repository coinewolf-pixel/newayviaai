import crypto from 'crypto';

const DEFAULT_COMFY_URL = 'http://127.0.0.1:8188';
const PREFERRED_CHECKPOINTS = [
  'v1-5-pruned-emaonly-fp16.safetensors',
  'v1-5-pruned-emaonly.safetensors',
  'sd_xl_base_1.0.safetensors',
  'flux1-schnell-fp8.safetensors',
];

const NEGATIVE_PROMPT =
  'lowres, blurry, bad anatomy, bad hands, extra fingers, missing fingers, watermark, signature, text, jpeg artifacts, deformed, ugly, distorted';

function getComfyBaseUrl(): string {
  const raw = (process.env.COMFYUI_URL || DEFAULT_COMFY_URL).trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return DEFAULT_COMFY_URL;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return DEFAULT_COMFY_URL;
  }
}

export async function isComfyAvailable(): Promise<boolean> {
  const base = getComfyBaseUrl();
  try {
    const r = await fetch(`${base}/system_stats`, {
      signal: AbortSignal.timeout(1500),
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function pickCheckpoint(base: string): Promise<string> {
  try {
    const r = await fetch(`${base}/object_info/CheckpointLoaderSimple`, {
      signal: AbortSignal.timeout(2500),
    });
    if (r.ok) {
      const data = (await r.json()) as {
        CheckpointLoaderSimple?: {
          input?: { required?: { ckpt_name?: [string[]] } };
        };
      };
      const available = data?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
      if (Array.isArray(available) && available.length > 0) {
        for (const pref of PREFERRED_CHECKPOINTS) {
          if (available.includes(pref)) return pref;
        }
        return available[0];
      }
    }
  } catch {
    // use default checkpoint name
  }
  return PREFERRED_CHECKPOINTS[0];
}

async function pollAndFetchOutput(
  base: string,
  promptId: string,
  engineName: string,
  checkpoint: string,
  timeoutMs = 180_000
): Promise<{
  image_b64: string;
  mime: string;
  engine: string;
  checkpoint: string;
  url: string;
}> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 900));

    const histResp = await fetch(`${base}/history/${encodeURIComponent(promptId)}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!histResp.ok) continue;

    const hist = (await histResp.json()) as Record<
      string,
      {
        outputs?: Record<
          string,
          { images?: Array<{ filename?: string; subfolder?: string; type?: string }> }
        >;
        status?: { status_str?: string; completed?: boolean };
      }
    >;

    const entry = hist[promptId];
    if (!entry) continue;

    if (entry.status?.status_str === 'error') {
      throw new Error('ComfyUI вернул ошибку выполнения графа');
    }

    const outputs = entry.outputs || {};
    for (const nodeOut of Object.values(outputs)) {
      const img = nodeOut?.images?.[0];
      if (img?.filename) {
        const params = new URLSearchParams({
          filename: img.filename,
          subfolder: img.subfolder || '',
          type: img.type || 'output',
        });
        const viewUrl = `${base}/view?${params.toString()}`;
        const imgResp = await fetch(viewUrl, { signal: AbortSignal.timeout(30_000) });
        if (!imgResp.ok) {
          throw new Error(`ComfyUI /view HTTP ${imgResp.status}`);
        }
        const buf = Buffer.from(await imgResp.arrayBuffer());
        const ct = (imgResp.headers.get('content-type') || 'image/png').split(';')[0];
        return {
          image_b64: buf.toString('base64'),
          mime: ct,
          engine: engineName,
          checkpoint,
          url: viewUrl,
        };
      }
    }
  }

  throw new Error('ComfyUI: превышено время ожидания генерации');
}

export async function comfyTxt2Img(
  prompt: string,
  opts?: { width?: number; height?: number; steps?: number; cfg?: number }
) {
  const base = getComfyBaseUrl();
  if (!(await isComfyAvailable())) {
    throw new Error('ComfyUI недоступен на :8188');
  }

  const checkpoint = await pickCheckpoint(base);
  const seed = crypto.randomInt(1, 2_147_483_647);
  const width = opts?.width ?? 512;
  const height = opts?.height ?? 512;
  const steps = opts?.steps ?? 20;
  const cfg = opts?.cfg ?? 7.0;

  const workflow = {
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps,
        cfg,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: 1.0,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['5', 0],
      },
    },
    '4': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: checkpoint },
    },
    '5': {
      class_type: 'EmptyLatentImage',
      inputs: { width, height, batch_size: 1 },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: { text: prompt, clip: ['4', 1] },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: { text: NEGATIVE_PROMPT, clip: ['4', 1] },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: { samples: ['3', 0], vae: ['4', 2] },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: { filename_prefix: 'ayvia_txt2img', images: ['8', 0] },
    },
  };

  const clientId = crypto.randomUUID();
  const submitResp = await fetch(`${base}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!submitResp.ok) {
    const err = await submitResp.text().catch(() => '');
    throw new Error(`ComfyUI /prompt HTTP ${submitResp.status}: ${err.slice(0, 180)}`);
  }

  const submitted = (await submitResp.json()) as { prompt_id?: string };
  if (!submitted.prompt_id) {
    throw new Error('ComfyUI не вернул prompt_id');
  }

  return pollAndFetchOutput(base, submitted.prompt_id, 'comfyui', checkpoint);
}

async function resolveImageBuffer(imageInput: string): Promise<{ buffer: Buffer; mime: string }> {
  const dataMatch = imageInput.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (dataMatch) {
    return {
      mime: dataMatch[1],
      buffer: Buffer.from(dataMatch[2], 'base64'),
    };
  }
  if (/^https?:\/\//i.test(imageInput)) {
    const resp = await fetch(imageInput, { signal: AbortSignal.timeout(20_000) });
    if (!resp.ok) throw new Error(`Не удалось загрузить исходное фото: HTTP ${resp.status}`);
    const ct = (resp.headers.get('content-type') || 'image/png').split(';')[0];
    return {
      mime: ct,
      buffer: Buffer.from(await resp.arrayBuffer()),
    };
  }
  throw new Error('Неподдерживаемый формат исходного изображения');
}

export async function comfyImg2Img(
  imageInput: string,
  prompt: string,
  opts?: { denoise?: number; steps?: number; cfg?: number }
) {
  const base = getComfyBaseUrl();
  if (!(await isComfyAvailable())) {
    throw new Error('ComfyUI недоступен на :8188');
  }

  const { buffer, mime } = await resolveImageBuffer(imageInput);
  const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
  const uploadName = `ayvia_src_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;

  const form = new FormData();
  form.append('image', new Blob([new Uint8Array(buffer)], { type: mime }), uploadName);
  form.append('overwrite', 'true');

  const upResp = await fetch(`${base}/upload/image`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(20_000),
  });
  if (!upResp.ok) {
    throw new Error(`ComfyUI /upload/image HTTP ${upResp.status}`);
  }
  const upData = (await upResp.json()) as { name?: string };
  const storedName = upData.name || uploadName;

  const checkpoint = await pickCheckpoint(base);
  const seed = crypto.randomInt(1, 2_147_483_647);
  const denoise = opts?.denoise ?? 0.65;
  const steps = opts?.steps ?? 22;
  const cfg = opts?.cfg ?? 7.0;

  const workflow = {
    '1': {
      class_type: 'LoadImage',
      inputs: { image: storedName },
    },
    '2': {
      class_type: 'VAEEncode',
      inputs: { pixels: ['1', 0], vae: ['4', 2] },
    },
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps,
        cfg,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['2', 0],
      },
    },
    '4': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: checkpoint },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: { text: prompt, clip: ['4', 1] },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: { text: NEGATIVE_PROMPT, clip: ['4', 1] },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: { samples: ['3', 0], vae: ['4', 2] },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: { filename_prefix: 'ayvia_img2img', images: ['8', 0] },
    },
  };

  const clientId = crypto.randomUUID();
  const submitResp = await fetch(`${base}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!submitResp.ok) {
    const err = await submitResp.text().catch(() => '');
    throw new Error(`ComfyUI Img2Img /prompt HTTP ${submitResp.status}: ${err.slice(0, 180)}`);
  }

  const submitted = (await submitResp.json()) as { prompt_id?: string };
  if (!submitted.prompt_id) {
    throw new Error('ComfyUI не вернул prompt_id');
  }

  return pollAndFetchOutput(base, submitted.prompt_id, 'comfyui-img2img', checkpoint);
}


export async function comfyColoringBook(imageDataUrl: string): Promise<ComfyResult> {
  const base = comfyBaseUrl();
  const checkpoint = await pickCheckpoint(base);
  const uploadedName = await uploadInputImage(base, imageDataUrl);
  const seed = crypto.randomInt(1, 2147483647);

  const workflow: Record<string, unknown> = {
    '1': { class_type: 'LoadImage', inputs: { image: uploadedName } },
    '2': { class_type: 'LineArtPreprocessor', inputs: { coarse: 'disable', resolution: 512, image: ['1', 0] } },
    '3': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: checkpoint } },
    '4': { class_type: 'ControlNetLoader', inputs: { control_net_name: 'control_v11p_sd15_lineart.pth' } },
    '5': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: 'coloring book page, clean black ink lineart outlines on pure white background, minimalist vector contour drawing, no shading, no grayscale, no color fill',
        clip: ['3', 1],
      },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: 'color, colorful, shading, shadows, gradient, gray background, blurry, deformed face, extra limbs, text, watermark',
        clip: ['3', 1],
      },
    },
    '7': {
      class_type: 'ControlNetApply',
      inputs: { strength: 0.95, conditioning: ['5', 0], control_net: ['4', 0], image: ['2', 0] },
    },
    '8': { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512, batch_size: 1 } },
    '9': {
      class_type: 'KSampler',
      inputs: {
        seed, steps: 20, cfg: 7.0, sampler_name: 'euler_ancestral', scheduler: 'normal', denoise: 1.0,
        model: ['3', 0], positive: ['7', 0], negative: ['6', 0], latent_image: ['8', 0],
      },
    },
    '10': { class_type: 'VAEDecode', inputs: { samples: ['9', 0], vae: ['3', 2] } },
    '11': { class_type: 'SaveImage', inputs: { filename_prefix: 'ayvia_coloring', images: ['10', 0] } },
  };

  const clientId = crypto.randomUUID();
  const submitResp = await fetch(`${base}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!submitResp.ok) throw new Error(`ComfyUI ControlNet HTTP ${submitResp.status}`);
  const submitted = (await submitResp.json()) as { prompt_id?: string };
  if (!submitted.prompt_id) throw new Error('ComfyUI не вернул prompt_id');
  return pollAndFetchOutput(base, submitted.prompt_id, 'comfyui-coloring', checkpoint);
}
