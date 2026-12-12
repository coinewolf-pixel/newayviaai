import fs from 'fs';
import path from 'path';

const tasksFile = path.resolve(process.cwd(), 'data', 'pc_tasks.json');
fs.mkdirSync(path.dirname(tasksFile), { recursive: true });

export interface PcTask {
  id: string;
  action: 'open_url' | 'chrome_flow' | 'run_git_push' | 'check_site';
  payload: Record<string, any>;
  status: 'pending' | 'done' | 'error';
  result?: string;
  createdAt: number;
}

function readTasks(): PcTask[] {
  try {
    if (!fs.existsSync(tasksFile)) return [];
    return JSON.parse(fs.readFileSync(tasksFile, 'utf-8'));
  } catch {
    return [];
  }
}

function writeTasks(tasks: PcTask[]): void {
  fs.writeFileSync(tasksFile, JSON.stringify(tasks.slice(-50), null, 2), 'utf-8');
}

export function enqueuePcTask(action: PcTask['action'], payload: Record<string, any>): PcTask {
  const tasks = readTasks();
  const task: PcTask = {
    id: 'task_' + Date.now(),
    action,
    payload,
    status: 'pending',
    createdAt: Date.now(),
  };
  tasks.push(task);
  writeTasks(tasks);
  return task;
}

export function pollPendingPcTask(): PcTask | null {
  const tasks = readTasks();
  return tasks.find((t) => t.status === 'pending') || null;
}

export function completePcTask(id: string, status: 'done' | 'error', result: string): void {
  const tasks = readTasks();
  const t = tasks.find((x) => x.id === id);
  if (t) {
    t.status = status;
    t.result = result;
    writeTasks(tasks);
  }
}
