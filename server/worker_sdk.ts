import JSZip from 'jszip';

const WORKER_PY_TEMPLATE = `#!/usr/bin/env python3
import json
import os
import platform
import subprocess
import sys
import time
import urllib.request

CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")

def load_config():
    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)

def detect_gpu():
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        if out:
            first = out.splitlines()[0].split(",")
            name = first[0].strip()
            vram_gb = round(float(first[1].strip()) / 1024, 1)
            return name, vram_gb
    except Exception:
        pass
    return f"CPU ({platform.processor() or platform.machine()})", 0

def check_local_services():
    caps = []
    for port, name in [(11434, "ollama"), (8188, "comfyui")]:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=1.5)
            caps.append(name)
        except Exception:
            pass
    return caps or ["worker-node"]

def send_heartbeat(server_url: str, worker_id: str, email: str, gpu_name: str, vram_gb: float, caps: list):
    url = server_url.rstrip("/") + "/gpu/heartbeat"
    payload = json.dumps({
        "worker_id": worker_id,
        "name": email or worker_id,
        "gpu_model": gpu_name,
        "vram_gb": vram_gb,
        "capabilities": caps,
    }).encode("utf-8")
    req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=8) as resp:
        return json.loads(resp.read().decode("utf-8"))

def main():
    cfg = load_config()
    server_url = cfg.get("server_url", "https://ayvia.am")
    worker_id = cfg.get("worker_id", "ayvia_worker")
    email = cfg.get("email", "")
    gpu_name, vram_gb = detect_gpu()
    print("====================================================")
    print(f"  AYVIA AI WORKER SDK запущен!")
    print(f"  Участник / ID : {email or worker_id} ({worker_id})")
    print(f"  Оборудование  : {gpu_name} ({vram_gb} GB VRAM)")
    print(f"  Сервер        : {server_url}")
    print("====================================================")

    while True:
        try:
            caps = check_local_services()
            res = send_heartbeat(server_url, worker_id, email, gpu_name, vram_gb, caps)
            print(f"[{time.strftime('%H:%M:%S')}] В сети! Активных узлов в пуле: {res.get('online_workers', 1)} | Сервисы: {', '.join(caps)}")
        except Exception as e:
            print(f"[{time.strftime('%H:%M:%S')}] Ошибка связи с сервером: {e}")
        time.sleep(15)

if __name__ == "__main__":
    main()
`;

export async function buildWorkerSdkZip(rawIdOrEmail: string, serverOrigin: string) {
  const cleanInput = (rawIdOrEmail || '').trim();
  const isEmail = cleanInput.includes('@');
  const safeId = cleanInput
    ? 'ayvia_' + cleanInput.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 32)
    : 'ayvia_node_' + Math.random().toString(36).slice(2, 8);

  const configObj = {
    server_url: serverOrigin || 'https://ayvia.am',
    worker_id: safeId,
    email: isEmail ? cleanInput : '',
    registered_at: new Date().toISOString(),
  };

  const winBat = `@echo off\r\ntitle AYVIA AI Worker Node\r\necho Запуск AYVIA AI Worker SDK...\r\npython --version >nul 2>&1\r\nif errorlevel 1 (\r\n  echo [ОШИБКА] Python не установлен! Скачайте Python 3.10+ с python.org\r\n  pause\r\n  exit /b 1\r\n)\r\npython worker.py\r\npause\r\n`;

  const shScript = `#!/usr/bin/env bash\ncd "$(dirname "$0")"\npython3 worker.py\n`;

  const readme = `# AYVIA AI — SDK подключения видеокарты\n\n` +
    `- **Ваш ID воркера:** \`${safeId}\`\n` +
    (isEmail ? `- **Привязанный Email:** \`${cleanInput}\`\n` : '') +
    `- **Сервер:** \`${configObj.server_url}\`\n\n` +
    `## Как запустить за 5 секунд:\n` +
    `1. Распакуйте этот ZIP-архив в любую папку.\n` +
    `2. **На Windows:** дважды кликните по файлу **\`ЗАПУСТИТЬ_WINDOWS.bat\`**.\n` +
    `3. **На Linux / macOS:** выполните \`bash start_linux_mac.sh\`.\n\n` +
    `Скрипт сам определит вашу видеокарту NVIDIA, проверит локальные модели (Ollama / ComfyUI) и подключится к пулу задач для начисления кредитов.\n`;

  const zip = new JSZip();
  const folder = 'ayvia-worker-sdk';
  zip.file(`${folder}/worker.py`, WORKER_PY_TEMPLATE);
  zip.file(`${folder}/config.json`, JSON.stringify(configObj, null, 2));
  zip.file(`${folder}/ЗАПУСТИТЬ_WINDOWS.bat`, winBat);
  zip.file(`${folder}/start_linux_mac.sh`, shScript);
  zip.file(`${folder}/README.md`, readme);

  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { filename: 'ayvia-worker-sdk.zip', buffer: buf, worker_id: safeId };
}
