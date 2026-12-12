import { pushDatasetToHuggingFace } from './cloud_ml.ts';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { buildTrainingDatasetJsonl, generateColabNotebookIpynb } from './dataset_export.ts';

let syncTimer: NodeJS.Timeout | null = null;

export function runGitHubDailySync(): { ok: boolean; log: string } {
  void pushDatasetToHuggingFace();
  try {
    const ds = buildTrainingDatasetJsonl();
    if (ds.count > 0) {
      fs.writeFileSync(path.resolve(process.cwd(), 'ayvia_dataset.jsonl'), ds.jsonl, 'utf-8');
      const nb = generateColabNotebookIpynb('https://ayvia.am');
      fs.writeFileSync(path.resolve(process.cwd(), 'ayvia_cloud_train.ipynb'), nb, 'utf-8');
    }

    const out = execSync(
      'git pull --rebase origin main || true; git add ayvia_dataset.jsonl ayvia_cloud_train.ipynb 2>/dev/null || true; git commit -m "Auto-sync daily training dataset and Colab notebook" || true; git push origin main || true',
      { cwd: process.cwd(), encoding: 'utf-8', timeout: 30000 }
    );
    return { ok: true, log: out.trim() || 'Синхронизация с GitHub завершена.' };
  } catch (err) {
    return { ok: false, log: err instanceof Error ? err.message : String(err) };
  }
}

export function startDailyGitHubSync(): void {
  if (syncTimer) return;
  // Запуск каждые 24 часа
  syncTimer = setInterval(() => {
    runGitHubDailySync();
  }, 24 * 60 * 60 * 1000);
}
