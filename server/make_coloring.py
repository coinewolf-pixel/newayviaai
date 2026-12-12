import sys, base64
import cv2
import numpy as np

def main():
    raw_b64 = sys.stdin.read().strip()
    if "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]

    img_bytes = base64.b64decode(raw_b64)
    arr = np.frombuffer(img_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)

    # 1. Апскейл до 1280px по длинной стороне для максимально плавных кривых
    h, w = img.shape[:2]
    scale = max(1.0, 1280.0 / max(h, w))
    if scale > 1.0:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_LANCZOS4)

    # 2. Многопроходное билатеральное сглаживание: превращает шум и градиенты в ровную заливку,
    # но оставляет главные границы (лицо, контуры объектов, буквы) бритвенно-чёткими
    smooth = img.copy()
    for _ in range(3):
        smooth = cv2.bilateralFilter(smooth, d=9, sigmaColor=75, sigmaSpace=75)

    gray = cv2.cvtColor(smooth, cv2.COLOR_BGR2GRAY)

    # 3. Умное выделение контуров (Dodge Sketch)
    inv = 255 - gray
    blur = cv2.GaussianBlur(inv, (25, 25), 0)
    sketch = cv2.divide(gray, 255 - blur, scale=256.0)

    # 4. Отсекаем мелкий фоновый шум (всё светлее 225 -> чисто белый 255),
    # а сами линии делаем глубоко чёрными с плавным краем
    sketch_f = sketch.astype(np.float32) / 255.0
    sketch_f = np.clip((sketch_f - 0.68) / (0.89 - 0.68), 0.0, 1.0)
    sketch_f = np.power(sketch_f, 1.5)
    result = (sketch_f * 255).astype(np.uint8)

    # 5. Финальное сглаживание контура от микро-точек
    result = cv2.medianBlur(result, 3)

    ok, buf = cv2.imencode(".png", result)
    sys.stdout.write(base64.b64encode(buf.tobytes()).decode("ascii"))

if __name__ == "__main__":
    main()
