import sys, base64, io
from PIL import Image, ImageFilter, ImageOps

def main():
    raw_b64 = sys.stdin.read().strip()
    if "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]
    img = Image.open(io.BytesIO(base64.b64decode(raw_b64))).convert("L")
    # Извлекаем чёткие контуры лица и фигуры на чистом белом фоне
    edges = img.filter(ImageFilter.FIND_EDGES)
    inv = ImageOps.invert(edges)
    # Усиливаем контраст линий и убираем серый шум с фона
    clean = inv.point(lambda p: 0 if p < 210 else 255)
    out = io.BytesIO()
    clean.save(out, format="PNG")
    sys.stdout.write(base64.b64encode(out.getvalue()).decode("ascii"))

if __name__ == "__main__":
    main()
