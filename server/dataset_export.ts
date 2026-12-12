import { DatabaseSync } from 'node:sqlite';
import path from 'path';

const DB_PATH = path.resolve(process.cwd(), 'data', 'ayvia.db');
const db = new DatabaseSync(DB_PATH);

export function buildTrainingDatasetJsonl(): { count: number; jsonl: string } {
  const lines: string[] = [];

  // 1. Выгружаем накопленные знания из SQLite (если таблица knowledge существует)
  try {
    const rows = db.prepare('SELECT topic, summary FROM knowledge ORDER BY id DESC LIMIT 500').all() as Array<{
      topic?: string;
      summary?: string;
    }>;
    for (const r of rows) {
      if (r.topic && r.summary) {
        lines.push(
          JSON.stringify({
            messages: [
              { role: 'system', content: 'Ты — AYVIA AI, умный мультиагентный ассистент.' },
              { role: 'user', content: `Расскажи подробно по теме: ${r.topic}` },
              { role: 'assistant', content: r.summary },
            ],
          })
        );
      }
    }
  } catch {}

  // 2. Выгружаем усвоенные уроки самоулучшения ботов (bot_lessons)
  try {
    const lessons = db.prepare('SELECT bot_id, lesson FROM bot_lessons ORDER BY id DESC LIMIT 300').all() as Array<{
      bot_id: string;
      lesson: string;
    }>;
    for (const l of lessons) {
      if (l.lesson) {
        lines.push(
          JSON.stringify({
            messages: [
              { role: 'system', content: `Ты — агент ${l.bot_id} в системе AYVIA AI. Строго соблюдай правила качества.` },
              { role: 'user', content: 'Какие правила качества ты должен учитывать при работе?' },
              { role: 'assistant', content: l.lesson },
            ],
          })
        );
      }
    }
  } catch {}

  // 3. Выгружаем профильные знания о предпочтениях (user_long_memory)
  try {
    const facts = db.prepare('SELECT fact FROM user_long_memory ORDER BY id DESC LIMIT 200').all() as Array<{
      fact: string;
    }>;
    for (const f of facts) {
      if (f.fact) {
        lines.push(
          JSON.stringify({
            messages: [
              { role: 'system', content: 'Ты — персональный ассистент AYVIA AI.' },
              { role: 'user', content: 'Учти мои требования и контекст проектов.' },
              { role: 'assistant', content: `Принято в работу: ${f.fact}` },
            ],
          })
        );
      }
    }
  } catch {}

  return { count: lines.length, jsonl: lines.join('\n') + (lines.length ? '\n' : '') };
}

export function generateColabTrainScript(serverOrigin: string): string {
  const datasetUrl = `${serverOrigin.replace(/\/$/, '')}/trainer/export-dataset.jsonl`;
  return `# ==============================================================================
# AYVIA AI — Скрипт бесплатного дообучения Qwen2.5 в Google Colab / Kaggle (GPU T4)
# Запустите этот код в ячейке Google Colab (Среда выполнения -> Сменить -> GPU T4)
# ==============================================================================
import os, subprocess, urllib.request

print("1. Устанавливаю Unsloth и библиотеки LoRA-обучения...")
subprocess.run(["pip", "install", "-q", "unsloth", "datasets", "trl", "peft", "accelerate", "bitsandbytes"], check=True)

print("2. Скачиваю свежий датасет знаний и уроков с вашего сервера AYVIA AI...")
urllib.request.urlretrieve("${datasetUrl}", "ayvia_dataset.jsonl")
with open("ayvia_dataset.jsonl", "r", encoding="utf-8") as f:
    rows = [line for line in f if line.strip()]
print(f"Загружено примеров для обучения: {len(rows)}")

if len(rows) < 3:
    print("Добавьте больше знаний через чат ('Изучи тему: ...') перед запуском тренировки!")
else:
    from unsloth import FastLanguageModel
    from datasets import load_dataset
    from trl import SFTTrainer
    from transformers import TrainingArguments

    model, tokenizer = FastLanguageModel.from_pretrained(
        model_name="unsloth/Qwen2.5-3B-Instruct",
        max_seq_length=2048,
        load_in_4bit=True,
    )
    model = FastLanguageModel.get_peft_model(
        model,
        r=16,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        lora_alpha=16,
        lora_dropout=0,
        use_gradient_checkpointing="unsloth",
    )

    dataset = load_dataset("json", data_files="ayvia_dataset.jsonl", split="train")
    def format_chat(ex):
        return {"text": tokenizer.apply_chat_template(ex["messages"], tokenize=False, add_generation_prompt=False)}
    dataset = dataset.map(format_chat)

    trainer = SFTTrainer(
        model=model,
        tokenizer=tokenizer,
        train_dataset=dataset,
        dataset_text_field="text",
        max_seq_length=2048,
        args=TrainingArguments(
            per_device_train_batch_size=2,
            gradient_accumulation_steps=4,
            max_steps=60,
            learning_rate=2e-4,
            fp16=True,
            logging_steps=10,
            output_dir="ayvia_lora_out",
        ),
    )
    trainer.train()
    model.save_pretrained_gguf("ayvia_qwen_tuned", tokenizer, quantization_method="q4_k_m")
    print("ГОТОВО! Скачайте файл ayvia_qwen_tuned-unsloth.Q4_K_M.gguf и загрузите в Ollama на ваш сервер!")
`;
}


export function generateColabNotebookIpynb(serverOrigin: string): string {
  const scriptLines = generateColabTrainScript(serverOrigin)
    .split('\n')
    .map((line) => line + '\n');

  const nb = {
    nbformat: 4,
    nbformat_minor: 0,
    metadata: {
      colab: { provenance: [], gpuType: 'T4' },
      kernelspec: { name: 'python3', display_name: 'Python 3' },
      accelerator: 'GPU',
    },
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '# 🚀 AYVIA AI — Облачное обучение на бесплатной видеокарте (GPU T4 / P100)\n',
          '1. Убедитесь, что в меню выбрана видеокарта: **Среда выполнения → Сменить среду выполнения → T4 GPU**.\n',
          '2. Нажмите кнопку **▶ (Запуск)** слева от ячейки ниже.',
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: scriptLines,
      },
    ],
  };
  return JSON.stringify(nb, null, 2);
}
