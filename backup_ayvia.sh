#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$HOME/newayviaai"
BACKUP_ROOT="$HOME/ayvia_backups"
STAMP="$(date +%Y%m%d_%H%M%S)"
STAGE_DIR="$BACKUP_ROOT/ayvia_snapshot_$STAMP"
ARCHIVE_PATH="$BACKUP_ROOT/ayvia_full_backup_$STAMP.tar.gz"

mkdir -p "$STAGE_DIR/data"

echo "1. Копирую базу знаний, долговременную память, задачи и ключи (ayvia.db)..."
if [ -f "$APP_DIR/data/ayvia.db" ]; then
  python3 -c "import sqlite3; src=sqlite3.connect('$APP_DIR/data/ayvia.db'); dst=sqlite3.connect('$STAGE_DIR/data/ayvia.db'); src.backup(dst); dst.close(); src.close()"
fi

echo "2. Копирую настройки сервера (.env), темы обучения и обученные веса (.gguf / Modelfile)..."
[ -f "$APP_DIR/.env" ] && cp "$APP_DIR/.env" "$STAGE_DIR/.env"
[ -f "$APP_DIR/data/learning_topics.txt" ] && cp "$APP_DIR/data/learning_topics.txt" "$STAGE_DIR/data/"
[ -f "$APP_DIR/ayvia_dataset.jsonl" ] && cp "$APP_DIR/ayvia_dataset.jsonl" "$STAGE_DIR/"
cp "$APP_DIR/data/"*.gguf "$STAGE_DIR/data/" 2>/dev/null || true
cp "$APP_DIR/data/"Modelfile* "$STAGE_DIR/data/" 2>/dev/null || true

echo "3. Генерирую скрипт быстрого запуска на новом облачном сервере (restore.sh)..."
cat << 'RESTORE' > "$STAGE_DIR/restore.sh"
#!/usr/bin/env bash
set -euo pipefail
SNAP_DIR="$(cd "$(dirname "$0")" && pwd)"
TARGET_DIR="$HOME/newayviaai"

if [ ! -d "$TARGET_DIR" ]; then
  git clone https://github.com "$TARGET_DIR"
else
  cd "$TARGET_DIR" && git pull --rebase origin main || true
fi

mkdir -p "$TARGET_DIR/data"
[ -f "$SNAP_DIR/.env" ] && cp "$SNAP_DIR/.env" "$TARGET_DIR/.env"
cp -r "$SNAP_DIR/data/"* "$TARGET_DIR/data/" 2>/dev/null || true

cd "$TARGET_DIR"
npm install --legacy-peer-deps --no-audit --no-fund

if command -v ollama >/dev/null 2>&1; then
  for gguf in "$TARGET_DIR/data/"*.gguf; do
    [ -f "$gguf" ] || continue
    fname="$(basename "$gguf")"
    echo "Импортирую модель $fname в Ollama как ayvia-tuned:latest..."
    printf 'FROM ./%s\nSYSTEM "Ты — AYVIA AI, персонально обученная мультиагентная система."\n' "$fname" > "$TARGET_DIR/data/Modelfile.restore"
    (cd "$TARGET_DIR/data" && ollama create ayvia-tuned:latest -f Modelfile.restore)
    break
  done
fi

echo "Готово! Запустите сервер командой: sudo systemctl restart newayviaai"
RESTORE
chmod +x "$STAGE_DIR/restore.sh"

echo "4. Упаковываю всё в единый архив $ARCHIVE_PATH..."
tar -czf "$ARCHIVE_PATH" -C "$BACKUP_ROOT" "ayvia_snapshot_$STAMP"
rm -rf "$STAGE_DIR"

# Оставляем только 3 последних бэкапа, чтобы не забивать диск
ls -t "$BACKUP_ROOT"/ayvia_full_backup_*.tar.gz 2>/dev/null | tail -n +4 | xargs -r rm -f

echo "✅ Резервная копия готова: $ARCHIVE_PATH ($(du -h "$ARCHIVE_PATH" | cut -f1))"
