import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { pushDatasetToHuggingFace, pullTrainedModelFromHfAndImport } from './cloud_ml.ts';

const K_BIN = '/home/ayvia/ayvia-ai.old/ComfyUI/venv/bin/kaggle';
const PY_BIN = '/home/ayvia/ayvia-ai.old/ComfyUI/venv/bin/python';

const MODELS_TO_TRAIN = [
  {
    slug: 'ayvia-chat-gpu-v2',
    title: 'ayvia-chat-gpu-v2',
    baseModel: 'unsloth/Qwen2.5-3B-Instruct',
    ggufName: 'ayvia_qwen_tuned-unsloth.Q4_K_M.gguf',
    ollamaName: 'ayvia-tuned:latest',
  },
  {
    slug: 'ayvia-coder-gpu-v2',
    title: 'ayvia-coder-gpu-v2',
    baseModel: 'unsloth/Qwen2.5-Coder-7B-Instruct',
    ggufName: 'ayvia_coder_tuned-unsloth.Q4_K_M.gguf',
    ollamaName: 'ayvia-coder-tuned:latest',
  },
];

export async function launchParallelCloudTraining(): Promise<{ ok: boolean; results: string[] }> {
  const kaggleJson = path.join(process.env.HOME || '/home/ayvia', '.kaggle', 'kaggle.json');
  const hfToken = (process.env.HF_TOKEN || '').trim();
  const hfRepo = (process.env.HF_REPO || '').trim();
  const hfModelRepo = (process.env.HF_MODEL_REPO || '').trim();

  if (!fs.existsSync(kaggleJson) || !hfToken || !hfRepo || !hfModelRepo) {
    return {
      ok: false,
      results: [
        'Для 100% автопилота добавьте HF_TOKEN, HF_REPO, HF_MODEL_REPO в ~/newayviaai/.env и файл ~/.kaggle/kaggle.json.',
      ],
    };
  }

  // 1. Выгружаем свежий общий датасет в Hugging Face
  const dsPush = await pushDatasetToHuggingFace();
  const logs: string[] = [dsPush.message];

  const kCfg = JSON.parse(fs.readFileSync(kaggleJson, 'utf-8')) as { username: string };

  // 2. Запускаем обучение моделей по очереди (лимит Kaggle: 1 активная GPU-сессия за раз, интервал 35 мин)
  for (let idx = 0; idx < MODELS_TO_TRAIN.length; idx++) {
    const job = MODELS_TO_TRAIN[idx];
    if (idx > 0) {
      setTimeout(() => {
        try {
          const jDir = path.resolve(process.cwd(), 'data', 'kaggle_jobs', job.slug);
          execSync(`${K_BIN} kernels push -p "${jDir}"`, { encoding: 'utf-8', timeout: 30000 });
        } catch {}
      }, idx * 35 * 60 * 1000);
      logs.push(`⏳ Задача [${job.title}] поставлена в очередь Kaggle и стартует автоматически через ${idx * 35} мин.`);
      continue;
    }
    try {
      const jobDir = path.resolve(process.cwd(), 'data', 'kaggle_jobs', job.slug);
      fs.mkdirSync(jobDir, { recursive: true });

      const script = `import subprocess
subprocess.run(["pip", "install", "-q", "unsloth", "datasets", "trl", "peft", "accelerate", "bitsandbytes", "huggingface_hub"], check=True)
from huggingface_hub import hf_hub_download, HfApi
from unsloth import FastLanguageModel
from datasets import load_dataset
from trl import SFTTrainer
from transformers import TrainingArguments

ds_file = hf_hub_download(repo_id="${hfRepo}", filename="ayvia_dataset.jsonl", repo_type="dataset", token="${hfToken}")
model, tokenizer = FastLanguageModel.from_pretrained(model_name="${job.baseModel}", max_seq_length=2048, load_in_4bit=True)
model = FastLanguageModel.get_peft_model(model, r=16, target_modules=["q_proj","k_proj","v_proj","o_proj","gate_proj","up_proj","down_proj"], lora_alpha=16, lora_dropout=0, use_gradient_checkpointing="unsloth")

dataset = load_dataset("json", data_files=ds_file, split="train")
dataset = dataset.map(lambda ex: {"text": tokenizer.apply_chat_template(ex["messages"], tokenize=False, add_generation_prompt=False)})

trainer = SFTTrainer(
    model=model, tokenizer=tokenizer, train_dataset=dataset, dataset_text_field="text", max_seq_length=2048,
    args=TrainingArguments(per_device_train_batch_size=2, gradient_accumulation_steps=4, max_steps=40, learning_rate=1.5e-4, fp16=True, logging_steps=10, output_dir="out")
)
trainer.train()
model.save_pretrained_gguf("tuned_out", tokenizer, quantization_method="q4_k_m")

import glob
gguf_files = glob.glob("tuned_out_gguf/*.gguf")
if gguf_files:
    api = HfApi(token="${hfToken}")
    api.create_repo(repo_id="${hfModelRepo}", repo_type="model", private=True, exist_ok=True)
    api.upload_file(path_or_fileobj=gguf_files[0], path_in_repo="${job.ggufName}", repo_id="${hfModelRepo}", repo_type="model")
    print("DONE_${job.slug}")
`;
      fs.writeFileSync(path.join(jobDir, 'run.py'), script, 'utf-8');
      fs.writeFileSync(
        path.join(jobDir, 'kernel-metadata.json'),
        JSON.stringify(
          {
            id: `${kCfg.username}/${job.slug}`,
            title: job.title,
            code_file: 'run.py',
            language: 'python',
            kernel_type: 'script',
            is_private: 'true',
            enable_gpu: 'true',
            enable_internet: 'true',
          },
          null,
          2
        ),
        'utf-8'
      );

      const pushOut = execSync(`${K_BIN} kernels push -p "${jobDir}"`, { encoding: 'utf-8', timeout: 30000 });
      logs.push(`✅ Запущено параллельное GPU-обучение [${job.title}]: ${pushOut.trim()}`);
    } catch (err) {
      logs.push(`❌ Ошибка [${job.title}]: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { ok: true, results: logs };
}

export async function syncAllTrainedModelsFromHf(): Promise<string[]> {
  const token = (process.env.HF_TOKEN || '').trim();
  const modelRepo = (process.env.HF_MODEL_REPO || '').trim();
  const dataDir = path.resolve(process.cwd(), 'data');
  const results: string[] = [];

  if (!token || !modelRepo) return ['HF_TOKEN или HF_MODEL_REPO не заданы.'];

  for (const job of MODELS_TO_TRAIN) {
    try {
      const pyCmd = `from huggingface_hub import hf_hub_download; hf_hub_download(repo_id="${modelRepo}", filename="${job.ggufName}", repo_type="model", token="${token}", local_dir="${dataDir}")`;
      execSync(`${PY_BIN} -c '${pyCmd}'`, { encoding: 'utf-8', timeout: 300000 });

      const mfPath = path.join(dataDir, `Modelfile.${job.slug}`);
      fs.writeFileSync(mfPath, `FROM ./${job.ggufName}\nSYSTEM "Ты — ${job.ollamaName} в системе AYVIA AI."\n`, 'utf-8');
      execSync(`ollama create ${job.ollamaName} -f "${mfPath}"`, { cwd: dataDir, encoding: 'utf-8', timeout: 90000 });
      results.push(`✅ Обновлена локальная модель Ollama: ${job.ollamaName}`);
    } catch {
      results.push(`⏳ Модель ${job.ggufName} ещё обучается или не загружена в Hugging Face.`);
    }
  }
  return results;
}

export function startFullAutoTrainingLoop(): void {
  // Каждые 24 часа запускаем параллельное обучение в облаке, а через 35 минут забираем готовые модели в Ollama
  setInterval(async () => {
    await launchParallelCloudTraining();
    setTimeout(() => {
      void syncAllTrainedModelsFromHf();
    }, 35 * 60 * 1000);
  }, 24 * 60 * 60 * 1000);
}
