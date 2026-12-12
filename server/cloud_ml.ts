import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { buildTrainingDatasetJsonl } from './dataset_export.ts';

const PY_BIN = '/home/ayvia/ayvia-ai.old/ComfyUI/venv/bin/python';

export function getCloudMlStatus() {
  const kaggleJson = path.join(process.env.HOME || '/home/ayvia', '.kaggle', 'kaggle.json');
  return {
    huggingface_connected: Boolean((process.env.HF_TOKEN || '').trim()),
    huggingface_dataset_repo: (process.env.HF_REPO || '').trim() || 'не задан (HF_REPO)',
    huggingface_model_repo: (process.env.HF_MODEL_REPO || '').trim() || 'не задан (HF_MODEL_REPO)',
    kaggle_connected: fs.existsSync(kaggleJson),
  };
}

// 1. Выгрузка свежего датасета знаний в Hugging Face
export async function pushDatasetToHuggingFace(): Promise<{ ok: boolean; message: string }> {
  const token = (process.env.HF_TOKEN || '').trim();
  const repo = (process.env.HF_REPO || '').trim();
  if (!token || !repo) {
    return {
      ok: false,
      message: 'Добавьте HF_TOKEN и HF_REPO (например, ваш_ник/ayvia-dataset) в ~/newayviaai/.env',
    };
  }

  const ds = buildTrainingDatasetJsonl();
  const dsPath = path.resolve(process.cwd(), 'ayvia_dataset.jsonl');
  fs.writeFileSync(dsPath, ds.jsonl, 'utf-8');

  try {
    const pyScript = [
      'from huggingface_hub import HfApi',
      `api = HfApi(token="${token}")`,
      `api.create_repo(repo_id="${repo}", repo_type="dataset", private=True, exist_ok=True)`,
      `api.upload_file(path_or_fileobj="${dsPath}", path_in_repo="ayvia_dataset.jsonl", repo_id="${repo}", repo_type="dataset")`,
      'print("OK")',
    ].join('; ');

    execSync(`${PY_BIN} -c '${pyScript}'`, { encoding: 'utf-8', timeout: 45000 });
    return { ok: true, message: `Датасет (${ds.count} примеров) загружен в Hugging Face: ${repo}` };
  } catch (err) {
    return { ok: false, message: `Ошибка Hugging Face: ${err instanceof Error ? err.message : String(err)}` };
  }
}

// 2. Отправка задачи обучения на бесплатный GPU в Kaggle (kaggle kernels push)
export async function triggerKaggleGpuTraining(): Promise<{ ok: boolean; message: string }> {
  const kaggleJson = path.join(process.env.HOME || '/home/ayvia', '.kaggle', 'kaggle.json');
  if (!fs.existsSync(kaggleJson)) {
    return {
      ok: false,
      message: 'Файл ~/.kaggle/kaggle.json не найден. Скачайте API-токен на kaggle.com -> Settings -> Create New Token.',
    };
  }

  const hfToken = (process.env.HF_TOKEN || '').trim();
  const hfRepo = (process.env.HF_REPO || '').trim();
  const hfModelRepo = (process.env.HF_MODEL_REPO || '').trim();
  if (!hfToken || !hfRepo || !hfModelRepo) {
    return {
      ok: false,
      message: 'Для обмена между Kaggle и сервером задайте HF_TOKEN, HF_REPO и HF_MODEL_REPO в ~/newayviaai/.env',
    };
  }

  await pushDatasetToHuggingFace();

  try {
    const kCfg = JSON.parse(fs.readFileSync(kaggleJson, 'utf-8')) as { username: string };
    const kDir = path.resolve(process.cwd(), 'data', 'kaggle_job');
    fs.mkdirSync(kDir, { recursive: true });

    const trainPy = `import os, subprocess
subprocess.run(["pip", "install", "-q", "unsloth", "datasets", "trl", "peft", "accelerate", "bitsandbytes", "huggingface_hub"], check=True)
from huggingface_hub import hf_hub_download, HfApi
from unsloth import FastLanguageModel
from datasets import load_dataset
from trl import SFTTrainer
from transformers import TrainingArguments

ds_file = hf_hub_download(repo_id="${hfRepo}", filename="ayvia_dataset.jsonl", repo_type="dataset", token="${hfToken}")
model, tokenizer = FastLanguageModel.from_pretrained(model_name="unsloth/Qwen2.5-3B-Instruct", max_seq_length=2048, load_in_4bit=True)
model = FastLanguageModel.get_peft_model(model, r=16, target_modules=["q_proj","k_proj","v_proj","o_proj","gate_proj","up_proj","down_proj"], lora_alpha=16, lora_dropout=0, use_gradient_checkpointing="unsloth")

dataset = load_dataset("json", data_files=ds_file, split="train")
dataset = dataset.map(lambda ex: {"text": tokenizer.apply_chat_template(ex["messages"], tokenize=False, add_generation_prompt=False)})

trainer = SFTTrainer(
    model=model, tokenizer=tokenizer, train_dataset=dataset, dataset_text_field="text", max_seq_length=2048,
    args=TrainingArguments(per_device_train_batch_size=2, gradient_accumulation_steps=4, max_steps=60, learning_rate=2e-4, fp16=True, logging_steps=10, output_dir="out")
)
trainer.train()
model.save_pretrained_gguf("ayvia_qwen_tuned", tokenizer, quantization_method="q4_k_m")

api = HfApi(token="${hfToken}")
api.create_repo(repo_id="${hfModelRepo}", repo_type="model", private=True, exist_ok=True)
api.upload_file(path_or_fileobj="ayvia_qwen_tuned-unsloth.Q4_K_M.gguf", path_in_repo="ayvia_qwen_tuned-unsloth.Q4_K_M.gguf", repo_id="${hfModelRepo}", repo_type="model")
print("KAGGLE_TRAINING_DONE")
`;

    fs.writeFileSync(path.join(kDir, 'train_ayvia.py'), trainPy, 'utf-8');
    fs.writeFileSync(
      path.join(kDir, 'kernel-metadata.json'),
      JSON.stringify(
        {
          id: `${kCfg.username}/ayvia-ai-auto-trainer`,
          title: 'AYVIA AI Auto Trainer',
          code_file: 'train_ayvia.py',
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

    const kBin = '/home/ayvia/ayvia-ai.old/ComfyUI/venv/bin/kaggle';
    const out = execSync(`${kBin} kernels push -p "${kDir}"`, { encoding: 'utf-8', timeout: 30000 });
    return { ok: true, message: `Обучение запущено в облаке Kaggle GPU! Ответ: ${out.trim()}` };
  } catch (err) {
    return { ok: false, message: `Ошибка запуска Kaggle: ${err instanceof Error ? err.message : String(err)}` };
  }
}

// 3. Скачивание готовой обученной модели из Hugging Face и авто-импорт в Ollama
export async function pullTrainedModelFromHfAndImport(): Promise<{ ok: boolean; message: string }> {
  const token = (process.env.HF_TOKEN || '').trim();
  const modelRepo = (process.env.HF_MODEL_REPO || '').trim();
  const dataDir = path.resolve(process.cwd(), 'data');
  const fname = 'ayvia_qwen_tuned-unsloth.Q4_K_M.gguf';

  if (token && modelRepo) {
    try {
      const pyScript = [
        'from huggingface_hub import hf_hub_download',
        `hf_hub_download(repo_id="${modelRepo}", filename="${fname}", repo_type="model", token="${token}", local_dir="${dataDir}")`,
        'print("DOWNLOADED")',
      ].join('; ');
      execSync(`${PY_BIN} -c '${pyScript}'`, { encoding: 'utf-8', timeout: 300000 });
    } catch (err) {
      return { ok: false, message: `Ошибка скачивания из Hugging Face: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  return importGgufToOllama(fname);
}

export function importGgufToOllama(ggufFilename = 'ayvia_qwen_tuned-unsloth.Q4_K_M.gguf'): { ok: boolean; message: string } {
  const dataDir = path.resolve(process.cwd(), 'data');
  const fullPath = path.join(dataDir, ggufFilename);
  if (!fs.existsSync(fullPath)) {
    return {
      ok: false,
      message: `Файл ${ggufFilename} не найден в ~/newayviaai/data/ и не задан HF_MODEL_REPO для скачивания.`,
    };
  }

  try {
    const modelfilePath = path.join(dataDir, 'Modelfile.tuned');
    fs.writeFileSync(
      modelfilePath,
      `FROM ./${ggufFilename}\nSYSTEM "Ты — AYVIA AI, персонально обученная мультиагентная система, аналитик и личный помощник."\n`,
      'utf-8'
    );
    execSync(`ollama create ayvia-tuned:latest -f "${modelfilePath}"`, { cwd: dataDir, encoding: 'utf-8', timeout: 90000 });
    return {
      ok: true,
      message: 'Обученная модель ayvia-tuned:latest успешно импортирована в Ollama! Выберите её в Админ-панели.',
    };
  } catch (err) {
    return { ok: false, message: `Ошибка импорта в Ollama: ${err instanceof Error ? err.message : String(err)}` };
  }
}
