import sys, os, base64, io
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
            down = [downconv]
            up = [uprelu, upconv, nn.Tanh()]
            model = down + [submodule] + up
        elif innermost:
            upconv = nn.ConvTranspose2d(inner_nc, outer_nc, kernel_size=4, stride=2, padding=1, bias=True)
            down = [downrelu, downconv]
            up = [uprelu, upconv, upnorm]
            model = down + up
        else:
            upconv = nn.ConvTranspose2d(inner_nc * 2, outer_nc, kernel_size=4, stride=2, padding=1, bias=True)
            down = [downrelu, downconv, downnorm]
            up = [uprelu, upconv, upnorm]
            model = down + [submodule] + up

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

def main():
    raw_b64 = sys.stdin.read().strip()
    if "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]

    arr = np.frombuffer(base64.b64decode(raw_b64), np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    orig_h, orig_w = bgr.shape[:2]

    # Приводим к размеру, кратному 256 (оптимально 768px для чёткости на CPU)
    target = 768
    scale = target / max(orig_h, orig_w)
    nh = max(256, int(round((orig_h * scale) / 256.0)) * 256)
    nw = max(256, int(round((orig_w * scale) / 256.0)) * 256)
    resized = cv2.resize(bgr, (nw, nh), interpolation=cv2.INTER_AREA)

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

    # 1. Апскейл для плавных кривых
    scale_up = max(1.0, 1400.0 / max(orig_h, orig_w))
    hi_w, hi_h = int(orig_w * scale_up), int(orig_h * scale_up)
    line = cv2.resize(line, (hi_w, hi_h), interpolation=cv2.INTER_CUBIC)

    # 2. Вытягиваем тонкие светлые линии одежды (CLAHE) и сглаживаем текстуру
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(16, 16))
    enhanced = clahe.apply(line)
    smooth = cv2.bilateralFilter(enhanced, d=9, sigmaColor=50, sigmaSpace=50)

    # 3. Превращаем сплошные чёрные заливки (волосы, туфли, тени) в полые контуры раскраски:
    # вычисляем локальный перепад границ (DoG - Difference of Gaussians), где внутри тёмных пятен становится БЕЛО!
    blur_inner = cv2.GaussianBlur(smooth, (0, 0), 1.2)
    blur_outer = cv2.GaussianBlur(smooth, (0, 0), 4.5)
    hollow_edges = cv2.subtract(blur_outer, blur_inner)

    # 4. Инвертируем на чистый белый лист и усиливаем только контурные линии
    inv = 255 - hollow_edges
    f = inv.astype(np.float32)
    f = np.clip((f - 236.0) / (252.0 - 236.0), 0.0, 1.0)
    f = f * f * (3.0 - 2.0 * f)
    result = (f * 255.0).astype(np.uint8)

    # 5. Замыкаем контуры и сглаживаем антиалиасингом
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    result = cv2.erode(result, kernel, iterations=1)
    result = cv2.GaussianBlur(result, (3, 3), 0.65)
    final = cv2.resize(result, (orig_w, orig_h), interpolation=cv2.INTER_AREA)

    ok, buf = cv2.imencode(".png", final)
    sys.stdout.write(base64.b64encode(buf.tobytes()).decode("ascii"))

if __name__ == "__main__":
    main()
