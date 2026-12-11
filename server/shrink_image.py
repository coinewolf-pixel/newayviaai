import sys, base64, io
from PIL import Image

raw = sys.stdin.read().strip()
if "," in raw:
    raw = raw.split(",", 1)[1]
img = Image.open(io.BytesIO(base64.b64decode(raw))).convert("RGB")
img.thumbnail((512, 512))
buf = io.BytesIO()
img.save(buf, format="JPEG", quality=80)
sys.stdout.write("data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii"))
