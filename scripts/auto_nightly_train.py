import sqlite3, subprocess
from pathlib import Path

db = sqlite3.connect("data/ayvia.db")
count = db.execute("SELECT COUNT(*) FROM custom_training_pairs").fetchone()[0]
db.close()

state_f = Path("data/.last_trained_count")
last = int(state_f.read_text().strip()) if state_f.exists() else 0

if count - last >= 100:
    subprocess.run(["curl", "-s", "-X", "POST", "http://localhost:3000/trainer/train-all-parallel"], check=False)
    state_f.write_text(str(count))
    print(f"Запущено обучение в Kaggle на {count} примерах!")
else:
    print(f"Пока {count} примеров (нужно ещё {100 - (count - last)} до запуска GPU).")
