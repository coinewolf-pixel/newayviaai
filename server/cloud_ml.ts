import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { buildTrainingDatasetJsonl } from './dataset_export.ts';

export function getCloudMlStatus() {
  return {
    huggingface_connected: Boolean((process.env.HF_TOKEN || '').trim()),
    huggingface_repo: (process.env.HF_REPO || '').trim() || 'не задан (HF_REPO)',
    kaggle_connected: fs.existsSync(path.join(process.env.HOME || '/home/ayvia', '.kaggle', 'kaggle.json')),
  };
}

// 1. Выгрузка свежего датасета знаний в ваш репозиторий Hugging Face
export async function pushDatasetToHuggingFace(): Promise<{ ok: boolean; message: string }> {
  const token = (process.env.HF_TOKEN || '').trim();
  const repo = (process.env.HF_REPO || '').trim();
  if (!token || !repo) {
    return {
      ok: false,
      message: 'Укажите HF_TOKEN и HF_REPO (например, username/ayvia-dataset) в ~/newayviaai/.env для автовыгрузки в Hugging Face.',
    };
  }

  const ds = buildTrainingDatasetJsonl();
  const dsPath = path.resolve(process.cwd(), 'ayvia_dataset.jsonl');
  fs.writeFileSync(dsPath, ds.jsonl, 'utf-8');

  try {
    const pyScript = `
from huggingface_hub import HfApi
api = HfApi(token="${token}")
api.create_repo(repo_id="${repo}", repo_type="dataset", private=True, exist_ok=True)
api.upload_file(path_or_fileobj="${dsPath}", path_in_repo="ayvia_dataset.jsonl", repo_id="${repo}", repo_type="dataset")
print("OK")
`;
    execSync(`/home/ayvia/ayvia-ai.old/ComfyUI/venv/bin/python -c '${pyScript.replace(/\n/g, '; ')}'`, {
      encoding: 'utf-8',
      timeout: 30000,
    });
    return { ok: true, message: `Датасет (${ds.count} примеров) успешно загружен в Hugging Face: ${repo}` };
  } catch (err) {
    return { ok: false, message: `Ошибка Hugging Face: ${err instanceof Error ? err.message : String(err)}` };
  }
}

// 2. Импорт готового обученного файла .gguf (из Colab / Kaggle / HuggingFace) в локальную Ollama
export function importGgufToOllama(ggufFilename = 'ayvia_qwen_tuned-unsloth.Q4_K_M.gguf'): { ok: boolean; message: string } {
  const dataDir = path.resolve(process.cwd(), 'data');
  const fullPath = path.join(dataDir, ggufFilename);
  if (!fs.existsSync(fullPath)) {
    return {
      ok: false,
      message: `Файл ${ggufFilename} не найден в папке ~/newayviaai/data/. Сначала поместите туда скачанный .gguf файл.`,
    };
  }

  try {
    const modelfilePath = path.join(dataDir, 'Modelfile.tuned');
    fs.writeFileSync(
      modelfilePath,
      `FROM ./${ggufFilename}\nSYSTEM "Ты — AYVIA AI, персонально обученная мультиагентная система, аналитик и личный помощник."\n`,
      'utf-8'
    );
    execSync(`ollama create ayvia-tuned:latest -f "${modelfilePath}"`, { cwd: dataDir, encoding: 'utf-8', timeout: 60000 });
    return {
      ok: true,
      message: 'Обученная модель ayvia-tuned:latest успешно импортирована в Ollama! Выберите её в Админ-панели.',
    };
  } catch (err) {
    return { ok: false, message: `Ошибка импорта в Ollama: ${err instanceof Error ? err.message : String(err)}` };
  }
}
