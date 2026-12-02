# 升轨

短轨在一个分岔点起步。平行的起止线给视线两个落点，一条连续的曲线把目光带向高处。两端留白，让方向在小尺寸下也能读出来。

深青底色取自仪表面板。浅色轨迹示意正在发生的动作，留在低位的轨迹保留青铜色。只有已选中的止挡使用琥珀色。

线宽随着重要性分成两档。曲线与水平线相切，接缝处应看不到折角。空心和实心的止挡即使去掉颜色，也能分辨。

上端稍重，下方的长轨把画面拉回中央。圆盘里的单个上折角取代文字。边缘、盘面和刻线共用圆端，缩小时仍像同一件仪器上的部件。

## PNG 生成源

在本文件所在目录，以 Python 3 和 Pillow 运行以下代码，即可重新绘制 `icon-180.png`。图标中没有字体或外部素材。

```python
from PIL import Image, ImageDraw

size, scale = 180, 6
image = Image.new("RGBA", (size * scale, size * scale), (0, 0, 0, 0))
pen = ImageDraw.Draw(image)
ink, edge = "#102C32", "#45656A"
lower, active, amber = "#66938E", "#F2F3DA", "#FFAC58"


def px(points):
    return tuple(round(v * scale) for v in points)


def disc(x, y, radius, color):
    pen.ellipse(px((x - radius, y - radius, x + radius, y + radius)), fill=color)


def stroke(points, width, color):
    pen.line([px(point) for point in points], fill=color, width=round(width * scale), joint="curve")
    for x, y in (points[0], points[-1]):
        disc(x, y, width / 2, color)


def bezier(start, a, b, end):
    points = []
    for i in range(1, 61):
        t = i / 60
        u = 1 - t
        points.append(tuple(u**3 * start[k] + 3*u*u*t * a[k] + 3*u*t*t * b[k] + t**3 * end[k] for k in (0, 1)))
    return points


pen.rounded_rectangle(px((3, 3, 177, 177)), radius=34 * scale, fill=edge)
pen.rounded_rectangle(px((4.25, 4.25, 175.75, 175.75)), radius=33 * scale, fill=ink)

# The unselected rail terminates in a hollow detent.
stroke([(53, 119), (128, 119)], 7.5, lower)
disc(128, 119, 9.5, lower)
disc(128, 119, 4.75, ink)

# Light follows the tangent through the junction into the selected detent.
path = [(36, 119), (53, 119)]
path += bezier(path[-1], (66.5, 119), (72.25, 110.75), (79, 100))
path += [(91.75, 79.5)]
path += bezier(path[-1], (98.5, 68.75), (104.5, 62), (119, 62))
path += [(124, 62)]
stroke(path, 13.5, active)
disc(124, 62, 22, amber)

chevron = [(115.5, 65), (124, 56.5), (132.5, 65)]
stroke(chevron, 4.75, ink)
disc(124, 56.5, 2.375, ink)

image = image.resize((size, size), Image.Resampling.LANCZOS)
image.save("icon-180.png", optimize=True)
```
