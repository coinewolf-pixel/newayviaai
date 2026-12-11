import fs from 'fs';
import path from 'path';
import {
  addLedgerEntry,
  getAllBalances,
  getAllLedgerEntries,
  getWorkerBalance,
} from './database.ts';

export interface LedgerRecord {
  worker_id: string;
  work_type: string;
  units: number;
  credits: number;
  detail: string;
  ts: number;
}

export interface LedgerBlock {
  index: number;
  timestamp: number;
  records: LedgerRecord[];
}

export interface GpuNode {
  worker_id: string;
  gpu_name: string;
  vram_gb: number;
  modes: string[];
  last_seen: number;
  tasks_done: number;
  status: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const PREVIEW_DIR = path.join(DATA_DIR, 'last_preview');

try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(PREVIEW_DIR, { recursive: true });
} catch {
  // Ignore filesystem permission issues in read-only environments
}

const RATES: Record<string, number> = {
  inference: 0.5,
  code: 1.5,
  image: 1.0,
  edit: 1.5,
  search: 0.75,
  slides: 1.25,
  browse: 0.75,
  learn: 2.0,
  mobile: 2.5,
  plan: 0.5,
  training: 2.0,
  validation: 1.0,
  rlhf: 0.25,
};

export const gpuNodes = new Map<string, GpuNode>();
export const previewFiles = new Map<string, Map<string, string>>();

export function creditWork(
  workerId: string | undefined | null,
  workType: string,
  units: number,
  detail: string
): { credits_awarded: number; balance: number } {
  const wid = (workerId || '').trim();
  if (!wid) return { credits_awarded: 0, balance: 0 };

  const rate = RATES[workType] ?? 0.5;
  const credits = Number((units * rate).toFixed(4));
  const balance = addLedgerEntry(wid, workType, units, credits, detail);
  return { credits_awarded: credits, balance };
}

export function getBalance(workerId: string): { worker_id: string; credits: number } {
  return {
    worker_id: workerId,
    credits: getWorkerBalance(workerId),
  };
}

export function getLedger() {
  const balances = getAllBalances();
  const entries = getAllLedgerEntries();
  const blocks: LedgerBlock[] = [
    {
      index: 0,
      timestamp: entries[0]?.ts ?? Math.floor(Date.now() / 1000),
      records: [],
    },
    ...entries.map((e, i) => ({
      index: i + 1,
      timestamp: e.ts,
      records: [
        {
          worker_id: e.worker_id,
          work_type: e.work_type,
          units: e.units,
          credits: e.credits,
          detail: e.detail,
          ts: e.ts,
        },
      ],
    })),
  ];

  return {
    length: blocks.length,
    valid: true,
    balances,
    blocks,
  };
}

export function getStats() {
  const balances = getAllBalances();
  const entries = Object.entries(balances).filter(([k]) => k && k !== 'GENESIS');
  entries.sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((acc, [, v]) => acc + v, 0);
  const ledgerRows = getAllLedgerEntries();
  return {
    blocks: ledgerRows.length + 1,
    valid: true,
    participants: entries.length,
    total_credits: Number(total.toFixed(4)),
    leaderboard: entries.slice(0, 20).map(([worker, credits]) => ({
      worker,
      credits: Number(credits.toFixed(4)),
    })),
  };
}

export function savePreviewFiles(project: string, files: Array<{ path: string; content: string }>): string | null {
  const hasIndex = files.some((f) => /index\.html?$/i.test(f.path));
  if (!hasIndex) return null;

  const projectMap = new Map<string, string>();
  for (const f of files) {
    const safe = f.path.replace(/^\/+/, '').replace(/\.\./g, '_');
    projectMap.set(safe, f.content);
    try {
      const target = path.join(PREVIEW_DIR, project, safe);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, f.content, 'utf-8');
    } catch {
      // Ignore disk write issues; in-memory map still serves preview
    }
  }
  previewFiles.set(project, projectMap);
  return `/preview/${encodeURIComponent(project)}/index.html`;
}

export function readPreviewFile(project: string, filePath: string): string | null {
  const safe = (filePath || 'index.html').replace(/^\/+/, '').replace(/\.\./g, '_');
  const mem = previewFiles.get(project);
  if (mem && mem.has(safe)) {
    return mem.get(safe) ?? null;
  }
  try {
    const base = path.resolve(PREVIEW_DIR);
    const target = path.resolve(base, project, safe);
    if (!target.startsWith(base + path.sep)) return null;
    if (fs.existsSync(target) && fs.statSync(target).isFile()) {
      return fs.readFileSync(target, 'utf-8');
    }
  } catch {
    return null;
  }
  return null;
}
