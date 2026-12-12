import subprocess, tempfile
import sys, os, base64
import torch
import torch.nn as nn
import numpy as np
import cv2

class UnetSkipConnectionBlock(nn.Module):
    def __init__(self, outer_nc, inner_nc, input_nc=None, submodule=None, outermost=False, innermost=False, norm_layer=nn.BatchNorm2d):
        super().__init__()
        self.outermost = outermost
        if input_nc is None:
            input_nc = outer_nc
        downconv = nn.Conv2d(input_nc, inner_nc, kernel_size=4, stride=2, padding=1, bias=True)
        downrelu = nn.LeakyReLU(0.2, True)
        downnorm = norm_layer(inner_nc)
        uprelu = nn.ReLU(True)
        upnorm = norm_layer(outer_nc)

        if outermost:
            upconv = nn.ConvTranspose2d(inner_nc * 2, outer_nc, kernel_size=4, stride=2, padding=1)
            model = [downconv, submodule, uprelu, upconv, nn.Tanh()]
        elif innermost:
            upconv = nn.ConvTranspose2d(inner_nc, outer_nc, kernel_size=4, stride=2, padding=1, bias=True)
            model = [downrelu, downconv, uprelu, upconv, upnorm]
        else:
            upconv = nn.ConvTranspose2d(inner_nc * 2, outer_nc, kernel_size=4, stride=2, padding=1, bias=True)
            model = [downrelu, downconv, downnorm, submodule, uprelu, upconv, upnorm]

        self.model = nn.Sequential(*model)

    def forward(self, x):
        if self.outermost:
            return self.model(x)
        return torch.cat([x, self.model(x)], 1)

class UnetGenerator(nn.Module):
    def __init__(self, input_nc=3, output_nc=1, num_downs=8, ngf=64, norm_layer=nn.BatchNorm2d):
        super().__init__()
        unet_block = UnetSkipConnectionBlock(ngf * 8, ngf * 8, submodule=None, norm_layer=norm_layer, innermost=True)
        for _ in range(num_downs - 5):
            unet_block = UnetSkipConnectionBlock(ngf * 8, ngf * 8, submodule=unet_block, norm_layer=norm_layer)
        unet_block = UnetSkipConnectionBlock(ngf * 4, ngf * 8, submodule=unet_block, norm_layer=norm_layer)
        unet_block = UnetSkipConnectionBlock(ngf * 2, ngf * 4, submodule=unet_block, norm_layer=norm_layer)
        unet_block = UnetSkipConnectionBlock(ngf, ngf * 2, submodule=unet_block, norm_layer=norm_layer)
        self.model = UnetSkipConnectionBlock(output_nc, ngf, input_nc=input_nc, submodule=unet_block, outermost=True, norm_layer=norm_layer)

    def forward(self, x):
        return self.model(x)

def preprocess_for_lineart(bgr: np.ndarray) -> np.ndarray:
    # Мягко сглаживаем текстуру кожи и ткани, сохраняя чёткие границы
    clean = cv2.bilateralFilter(bgr, d=7, sigmaColor=45, sigmaSpace=45)
    # Вытягиваем детали в тёмных волосах и обуви (LAB), чтобы нейросеть не заливала их сплошным чёрным
    lab = cv2.cvtColor(clean, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l_float = np.power(l.astype(np.float32) / 255.0, 0.62) * 255.0
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(12, 12))
    l_eq = clahe.apply(l_float.astype(np.uint8))
    return cv2.cvtColor(cv2.merge([l_eq, a, b]), cv2.COLOR_LAB2BGR)

def main():
    raw_b64 = sys.stdin.read().strip()
    if "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]

    arr = np.frombuffer(base64.b64decode(raw_b64), np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    orig_h, orig_w = bgr.shape[:2]

    prepared = preprocess_for_lineart(bgr)

    target = 768
    scale = target / max(orig_h, orig_w)
    nh = max(256, int(round((orig_h * scale) / 256.0)) * 256)
    nw = max(256, int(round((orig_w * scale) / 256.0)) * 256)
    resized = cv2.resize(prepared, (nw, nh), interpolation=cv2.INTER_AREA)

    rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32) / 127.5 - 1.0
    tensor = torch.from_numpy(rgb.transpose(2, 0, 1)).unsqueeze(0)

    weights_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "lineart_model", "netG.pth")
    model = UnetGenerator(3, 1, 8, 64, norm_layer=nn.InstanceNorm2d)
    raw_state = torch.load(weights_path, map_location="cpu")
    state = {k.replace("module.", "", 1): v for k, v in raw_state.items()}
    model.load_state_dict(state)
    model.eval()

    with torch.no_grad():
        out_t = model(tensor)[0, 0].numpy()

    line = ((out_t + 1.0) * 127.5).clip(0, 255).astype(np.uint8)

    # Векторное сглаживание через математические кривые Безье (potrace)
    scale_up = max(1.0, 1400.0 / max(orig_h, orig_w))
    hi_w, hi_h = int(orig_w * scale_up), int(orig_h * scale_up)
    hi = cv2.resize(line, (hi_w, hi_h), interpolation=cv2.INTER_LANCZOS4)
    hi = cv2.bilateralFilter(hi, d=7, sigmaColor=40, sigmaSpace=40)

    # Бинаризация контуров для трассировки в кривые Безье
    bw = np.where(hi < 234, 0, 255).astype(np.uint8)

    with tempfile.TemporaryDirectory() as tmpdir:
        bmp_path = os.path.join(tmpdir, "in.bmp")
        svg_path = os.path.join(tmpdir, "out.svg")
        cv2.imwrite(bmp_path, bw)
        # potrace сглаживает углы (-a 1.2) и убирает мелкий мусор (-t 18)
        subprocess.run(
            ["potrace", bmp_path, "-s", "-o", svg_path, "-t", "18", "-a", "1.2", "-O", "0.3"],
            check=True
        )
        # Рендерим гладкий вектор обратно в высокое разрешение через rsvg-convert или cairosvg / PIL
        png_hi = os.path.join(tmpdir, "out.png")
        rsvg = subprocess.run(["rsvg-convert", "-w", str(hi_w), "-h", str(hi_h), svg_path, "-o", png_hi])
        if rsvg.returncode == 0 and os.path.exists(png_hi):
            vec_img = cv2.imread(png_hi, cv2.IMREAD_GRAYSCALE)
        else:
            vec_img = bw

    final = cv2.resize(vec_img, (orig_w, orig_h), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".png", final)
    sys.stdout.write(base64.b64encode(buf.tobytes()).decode("ascii"))

if __name__ == "__main__":
    main()
