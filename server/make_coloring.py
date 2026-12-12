import sys, base64, io
from PIL import Image, ImageFilter, ImageOps, ImageChops

def main():
    raw_b64 = sys.stdin.read().strip()
    if "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]

    img = Image.open(io.BytesIO(base64.b64decode(raw_b64))).convert("L")
    # 1. Мягкое подавление шума кожи и фона при сохранении главных границ
    smooth = img.filter(ImageFilter.MedianFilter(size=3))

    # 2. Алгоритм Difference of Gaussians (DoG) для плавных, непрерывных контурных линий
    blur_fine = smooth.filter(ImageFilter.GaussianBlur(radius=0.8))
    blur_wide = smooth.filter(ImageFilter.GaussianBlur(radius=2.6))
    diff = ImageChops.subtract(blur_wide, blur_fine)

    # 3. Инверсия на чистый белый лист + усиление контраста и очистка мелких точек
    inv = ImageOps.invert(diff)
    clean = inv.point(lambda p: 0 if p < 244 else 255)

    # 4. Лёгкое утолщение контуров для эффекта ровной чернильной обводки
    thick = clean.filter(ImageFilter.MinFilter(size=3))

    out = io.BytesIO()
    thick.save(out, format="PNG")
    sys.stdout.write(base64.b64encode(out.getvalue()).decode("ascii"))

if __name__ == "__main__":
    main()
