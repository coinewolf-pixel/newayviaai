import sys, base64, io
import cv2
import numpy as np

def main():
    raw_b64 = sys.stdin.read().strip()
    if "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]

    img_bytes = base64.b64decode(raw_b64)
    arr = np.frombuffer(img_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)

    # 1. Повышаем разрешение для тонких и плавных линий без пиксельных ступенек
    h, w = img.shape[:2]
    scale = max(1.0, 1024.0 / max(h, w))
    if scale > 1.0:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_CUBIC)

    # 2. Билатеральное сглаживание: убирает шум кожи и фона, сохраняя чёткие границы
    smooth = cv2.bilateralFilter(img, d=9, sigmaColor=65, sigmaSpace=65)
    gray = cv2.cvtColor(smooth, cv2.COLOR_BGR2GRAY)

    # 3. Мягкий карандашно-чернильный контур (Pencil Sketch / Dodge) с сохранением деталей лица
    inv = 255 - gray
    blur = cv2.GaussianBlur(inv, (21, 21), 0)
    sketch = cv2.divide(gray, 255 - blur, scale=256.0)

    # 4. Усиление контраста линий с плавным антиалиасингом (без грубых разрывов)
    sketch_f = sketch.astype(np.float32) / 255.0
    sketch_f = np.clip((sketch_f - 0.72) / (0.97 - 0.72), 0.0, 1.0)
    sketch_f = np.power(sketch_f, 1.35)
    result = (sketch_f * 255).astype(np.uint8)

    # 5. Лёгкое сглаживание финальных штрихов
    result = cv2.GaussianBlur(result, (3, 3), 0.5)

    ok, buf = cv2.imencode(".png", result)
    sys.stdout.write(base64.b64encode(buf.tobytes()).decode("ascii"))

if __name__ == "__main__":
    main()
