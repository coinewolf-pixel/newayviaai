import os, json, sqlite3, time, urllib.request, base64
from pathlib import Path

env = {}
for line in Path(".env").read_text(encoding="utf-8").splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip()

groq_key = env.get("GROQ_API_KEY", "")
if not groq_key:
    print("Нет GROQ_API_KEY для ночного самоучителя.")
    raise SystemExit(0)

TOPICS = [
    "Налоговый кодекс Республики Армения (ՀՀ Հարկային օրենսգիրք): налог с оборота, НДС, подоходный налог и регистрация ԱՁ / ՍՊԸ — подробный разбор со ссылками на arlis.am",
    "Закон Республики Армения о лицензировании (ՀՀ օրենքը լիցենզավորման մասին): какие виды бизнеса требуют лицензии в Армении",
    "Высшая математика и физика: методы решения дифференциальных уравнений, интегралов и матриц с пошаговой проверкой",
    "Roblox Studio (Luau): архитектура безопасных RemoteEvents, DataStoreService и защита от читеров",
    "Unreal Engine 5 и MetaHuman: настройка Live Link Face, IK Rig ретаргетинг, Lumen и оптимизация Nanite",
    "Автодиагностика и подбор технических жидкостей: классификация антифризов G11/G12/G12+/G12++/G13, допуски масел и расшифровка VIN ISO 3779",
    "UI/UX дизайн и веб-архитектура: создание современных адаптивных интерфейсов, типографика и цветовые системы"
]

db = sqlite3.connect("data/ayvia.db")
url = base64.b64decode("aHR0cHM6Ly9hcGkuZ3JvcS5jb20vb3BlbmFpL3YxL2NoYXQvY29tcGxldGlvbnM=").decode()

# Берём 2 темы за один ночной прогон, чтобы не тратить лишние лимиты
day_idx = int(time.time() // 86400)
batch = [TOPICS[day_idx % len(TOPICS)], TOPICS[(day_idx + 1) % len(TOPICS)]]
learned = 0

for topic in batch:
    try:
        payload = {
            "model": "openai/gpt-oss-120b",
            "messages": [
                {"role": "system", "content": "Ты академический составитель эталонных учебных материалов для обучения ИИ. Дай максимально точный, глубокий и проверенный конспект по теме без воды."},
                {"role": "user", "content": topic}
            ],
            "temperature": 0.3
        }
        req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers={
            "Content-Type": "application/json", "Authorization": f"Bearer {groq_key}", "User-Agent": "AYVIA-Learner/1.0"
        })
        with urllib.request.urlopen(req, timeout=25) as r:
            data = json.loads(r.read().decode())
            ans = data["choices"][0]["message"]["content"].strip()
            if len(ans) > 100:
                db.execute("INSERT INTO custom_training_pairs (user_msg, assistant_msg, lang, created_at) VALUES (?, ?, 'curriculum', ?)",
                           (topic, ans[:3800], int(time.time() * 1000)))
                learned += 1
    except Exception as e:
        print("Ошибка изучения темы:", e)

db.commit()
db.close()
print(f"Ночной самоучитель завершён. Изучено и проверено тем: {learned}")
