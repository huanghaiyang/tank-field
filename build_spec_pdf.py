# -*- coding: utf-8 -*-
"""Build the ARK-9 Blender modeling specification PDF."""
import math
import os
import re
from pathlib import Path
from xml.sax.saxutils import escape

import fitz
from PIL import Image, ImageDraw
from reportlab.lib import colors
from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as pdfcanvas
from reportlab.platypus import (
    BaseDocTemplate,
    CondPageBreak,
    Flowable,
    Frame,
    Image as RLImage,
    KeepTogether,
    NextPageTemplate,
    PageBreak,
    PageTemplate,
    Paragraph,
    Preformatted,
    Spacer,
    Table,
    TableStyle,
)

BASE = Path(r"D:\sgames\blender-work\scifi_tank_ARK9")
ASSETS = BASE / "assets_pdf"
ASSETS.mkdir(exist_ok=True)

OUT_PDF = BASE / "ARK-9_棱镜_Blender建模设计说明书.pdf"
TMP_PDF = BASE / "_ARK9_spec_pass.pdf"

# ----------------------------------------------------------------------------
# Fonts
# ----------------------------------------------------------------------------
pdfmetrics.registerFont(TTFont("YH", r"C:\Windows\Fonts\msyh.ttc", subfontIndex=0))
pdfmetrics.registerFont(TTFont("YHB", r"C:\Windows\Fonts\msyhbd.ttc", subfontIndex=0))
pdfmetrics.registerFont(TTFont("YHL", r"C:\Windows\Fonts\msyhl.ttc", subfontIndex=0))
pdfmetrics.registerFont(TTFont("MONO", r"C:\Windows\Fonts\consola.ttf"))
pdfmetrics.registerFont(TTFont("MONOB", r"C:\Windows\Fonts\consolab.ttf"))
pdfmetrics.registerFontFamily("YH", normal="YH", bold="YHB", italic="YH", boldItalic="YHB")

# ----------------------------------------------------------------------------
# Colors
# ----------------------------------------------------------------------------
C_NAVY = HexColor("#0F2137")
C_NAVY2 = HexColor("#18324B")
C_INK = HexColor("#24303F")
C_MUTED = HexColor("#667085")
C_ORANGE = HexColor("#D9611B")
C_ORANGE_L = HexColor("#FFF3E9")
C_CYAN = HexColor("#1D93B8")
C_CYAN_L = HexColor("#EBF6FB")
C_BORDER = HexColor("#D4DDE6")
C_LIGHT = HexColor("#F2F6F9")
C_LIGHT2 = HexColor("#F8FAFC")
C_WHITE = HexColor("#FFFFFF")
C_GREEN = HexColor("#1E7A55")
C_GREEN_L = HexColor("#EAF6F0")
HEX_NAVY = "#0F2137"
HEX_ORANGE = "#D9611B"
HEX_CYAN = "#1D93B8"
HEX_MUTED = "#667085"

PAGE_W, PAGE_H = A4  # 595.27 x 841.89 pt
MM = 2.8346456693

CONTENT_W = 176 * MM
FRAME_LEFT = 17 * MM
FRAME_BOTTOM = 17 * MM
FRAME_TOP = 278.5 * MM
FRAME_H = FRAME_TOP - FRAME_BOTTOM

TOTAL_PAGES = 0

# ----------------------------------------------------------------------------
# Styles
# ----------------------------------------------------------------------------
ST_BODY = ParagraphStyle(
    "Body", fontName="YH", fontSize=9.0, leading=14.2, textColor=C_INK,
    spaceAfter=4.2, alignment=TA_JUSTIFY, wordWrap="CJK",
)
ST_BODY_LEFT = ParagraphStyle("BodyLeft", parent=ST_BODY, alignment=TA_LEFT)
ST_SMALL = ParagraphStyle(
    "Small", fontName="YH", fontSize=8.0, leading=12.2, textColor=C_INK,
    spaceAfter=2.5, alignment=TA_LEFT, wordWrap="CJK",
)
ST_NOTE = ParagraphStyle(
    "Note", fontName="YH", fontSize=7.5, leading=11.0, textColor=C_MUTED,
    spaceAfter=2.0, alignment=TA_LEFT, wordWrap="CJK",
)
ST_BULLET = ParagraphStyle(
    "Bullet", parent=ST_BODY_LEFT, fontSize=8.8, leading=13.5,
    leftIndent=11, bulletIndent=1, spaceAfter=2.2,
)
ST_BULLET_SMALL = ParagraphStyle(
    "BulletSmall", parent=ST_SMALL, fontSize=8.2, leading=12.6,
    leftIndent=11, bulletIndent=1, spaceAfter=1.5,
)
ST_H2 = ParagraphStyle(
    "H2", fontName="YHB", fontSize=11.2, leading=15.5, textColor=C_NAVY,
    spaceBefore=8.5, spaceAfter=4.0, keepWithNext=True,
)
ST_H3 = ParagraphStyle(
    "H3", fontName="YHB", fontSize=9.5, leading=13.5, textColor=C_CYAN,
    spaceBefore=5.0, spaceAfter=2.2, keepWithNext=True,
)
ST_CAPTION = ParagraphStyle(
    "Caption", fontName="YH", fontSize=7.8, leading=10.8, textColor=C_MUTED,
    alignment=TA_CENTER, spaceBefore=3.0, spaceAfter=5.0, wordWrap="CJK",
)
ST_TABLE = ParagraphStyle(
    "Table", fontName="YH", fontSize=7.8, leading=10.8, textColor=C_INK,
    wordWrap="CJK",
)
ST_TABLE_B = ParagraphStyle("TableB", parent=ST_TABLE, fontName="YHB", textColor=C_NAVY)
ST_TABLE_HEAD = ParagraphStyle(
    "TableHead", fontName="YHB", fontSize=7.7, leading=10.4,
    textColor=C_WHITE, wordWrap="CJK",
)
ST_TABLE_CENTER = ParagraphStyle("TableCenter", parent=ST_TABLE, alignment=TA_CENTER)
ST_TABLE_RIGHT = ParagraphStyle("TableRight", parent=ST_TABLE, alignment=TA_RIGHT)
ST_TABLE_HEAD_C = ParagraphStyle("TableHeadC", parent=ST_TABLE_HEAD, alignment=TA_CENTER)
ST_TABLE_HEAD_R = ParagraphStyle("TableHeadR", parent=ST_TABLE_HEAD, alignment=TA_RIGHT)
ST_CODE = ParagraphStyle(
    "Code", fontName="MONO", fontSize=7.1, leading=10.1, textColor=HexColor("#DCEAF5"),
)

# TOC spec: (key, level, label)
TOC_SPEC = [
    ("1", 0, "01  设计总览与建模依据"),
    ("1.1", 1, "1.1  平台定位与建模范围"),
    ("1.2", 1, "1.2  参考图体系与优先级"),
    ("2", 0, "02  坐标基准、单位与尺寸控制"),
    ("2.1", 1, "2.1  单位、坐标轴与原点"),
    ("2.2", 1, "2.2  主尺寸与关键基准"),
    ("2.3", 1, "2.3  建模公差与检验"),
    ("3", 0, "03  场景组织、命名与父级结构"),
    ("3.1", 1, "3.1  集合（Collection）结构"),
    ("3.2", 1, "3.2  对象命名规范"),
    ("3.3", 1, "3.3  父级、原点与旋转中心"),
    ("4", 0, "04  分总成建模规格"),
    ("4.1", 1, "4.1  车体与装甲模块"),
    ("4.2", 1, "4.2  行走机构与履带"),
    ("4.3", 1, "4.3  无人炮塔与 140 mm 主炮"),
    ("4.4", 1, "4.4  尾舱、无人机巢与快换模块"),
    ("4.5", 1, "4.5  遥控武器站、桅杆与主动防护"),
    ("4.6", 1, "4.6  乘员舱、装弹机与动力舱（内构）"),
    ("4.7", 1, "4.7  涂装、标识与表面细节"),
    ("5", 0, "05  网格拓扑、修改器与细节等级"),
    ("5.1", 1, "5.1  硬表面建模与拓扑规则"),
    ("5.2", 1, "5.2  修改器堆栈与实例化"),
    ("5.3", 1, "5.3  面数预算与 LOD 规范"),
    ("5.4", 1, "5.4  UV 与贴图密度"),
    ("6", 0, "06  材质与着色规范"),
    ("6.1", 1, "6.1  PBR 材质库"),
    ("6.2", 1, "6.2  旧化、污渍与显示管理"),
    ("7", 0, "07  可动机构、控制器与动画测试"),
    ("7.1", 1, "7.1  控制器与运动范围"),
    ("7.2", 1, "7.2  测试姿态与转台动画"),
    ("8", 0, "08  场景、相机、灯光与渲染"),
    ("8.1", 1, "8.1  相机与构图"),
    ("8.2", 1, "8.2  灯光、渲染与合成"),
    ("8.3", 1, "8.3  交付渲染图清单"),
    ("9", 0, "09  建模流程、验收与交付"),
    ("9.1", 1, "9.1  阶段计划与工时"),
    ("9.2", 1, "9.2  验收检查表"),
    ("9.3", 1, "9.3  导出、版本与文件包"),
    ("A", 0, "附录 A  结构总图 01–16 部位索引"),
    ("B", 0, "附录 B  关键尺寸与控制器速查"),
]
TOC_INDEX = {k: (lvl, label) for k, lvl, label in TOC_SPEC}


# ----------------------------------------------------------------------------
# Asset prep
# ----------------------------------------------------------------------------
def prep_assets():
    src = {
        "hero": BASE / "01_ARK9_主渲染.png",
        "blueprint": BASE / "02_ARK9_结构总图.png",
        "cutaway": BASE / "03_ARK9_内部剖视.png",
        "detail": BASE / "04_ARK9_部件细节图.png",
        "action": BASE / "05_ARK9_动态渲染.png",
    }
    # cover crop with bottom fade to navy
    hero = Image.open(src["hero"]).convert("RGB")
    w, h = hero.size
    target_w = int(round(h * 210.0 / 132.0))
    left = max(0, (w - target_w) // 2)
    crop = hero.crop((left, 0, left + target_w, h)).convert("RGBA")
    cw, ch = crop.size
    overlay = Image.new("RGBA", crop.size, (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    start = int(ch * 0.56)
    navy = (10, 22, 38)
    for y in range(start, ch):
        t = (y - start) / max(1, ch - start)
        a = int(255 * (t ** 2.1) * 0.96)
        od.line([(0, y), (cw, y)], fill=(navy[0], navy[1], navy[2], a))
    cover = Image.alpha_composite(crop, overlay).convert("RGB")
    cover.save(ASSETS / "cover_hero.jpg", quality=94, optimize=True)

    # document figures as high quality JPEGs
    mapping = {
        "blueprint": ("fig_blueprint.jpg", 2200),
        "cutaway": ("fig_cutaway.jpg", 2200),
        "detail": ("fig_detail.jpg", 2200),
        "action": ("fig_action.jpg", 2200),
    }
    for key, (name, max_side) in mapping.items():
        im = Image.open(src[key]).convert("RGB")
        if max(im.size) > max_side:
            r = max_side / max(im.size)
            im = im.resize((int(im.width * r), int(im.height * r)), Image.LANCZOS)
        im.save(ASSETS / name, quality=93, optimize=True, subsampling=0)
    return {k: ASSETS / v for k, v in {
        "cover": "cover_hero.jpg", "blueprint": "fig_blueprint.jpg",
        "cutaway": "fig_cutaway.jpg", "detail": "fig_detail.jpg", "action": "fig_action.jpg",
    }.items()}


IMG = prep_assets()


# ----------------------------------------------------------------------------
# Flowables and helpers
# ----------------------------------------------------------------------------
class TocMark(Flowable):
    def __init__(self, key):
        super().__init__()
        self.key = key
        self.width = 0
        self.height = 0

    def wrap(self, aw, ah):
        return 0, 0

    def draw(self):
        pass


class SectionBar(Flowable):
    def __init__(self, num, title, width=CONTENT_W):
        super().__init__()
        self.num = num
        self.title = title
        self.width = width
        self.height = 13.5 * MM

    def draw(self):
        c = self.canv
        h = self.height
        c.setFillColor(C_NAVY)
        c.rect(0, 0, self.width, h, fill=1, stroke=0)
        c.setFillColor(C_ORANGE)
        c.rect(0, 0, 19 * MM, h, fill=1, stroke=0)
        c.setFillColor(C_WHITE)
        c.setFont("YHB", 12.5)
        c.drawCentredString(9.5 * MM, (h - 4.2 * MM) / 2 + 0.2 * MM, self.num)
        c.setFont("YHB", 14.8)
        c.drawString(25 * MM, (h - 4.4 * MM) / 2 + 0.2 * MM, self.title)
        # thin bottom accent
        c.setFillColor(HexColor("#58C9E8"))
        c.rect(19 * MM, 0, 24 * MM, 0.9 * MM, fill=1, stroke=0)


def P(text, style=ST_BODY):
    return Paragraph(text, style)


def B(text, style=ST_BULLET, bullet="•"):
    return Paragraph(text, style, bulletText=bullet)


def E(text):
    return escape(str(text)).replace("\n", "<br/>")


def tcell(text, style=None, align=TA_LEFT):
    st = style or ST_TABLE
    if align == TA_CENTER:
        st = ST_TABLE_CENTER if style is None else ParagraphStyle("tmpc", parent=style, alignment=TA_CENTER)
    elif align == TA_RIGHT:
        st = ST_TABLE_RIGHT if style is None else ParagraphStyle("tmpr", parent=style, alignment=TA_RIGHT)
    return Paragraph(E(text), st)


def make_table(rows, widths_mm, header=True, col_align=None, first_col_bold=False,
               font_size=7.8, header_bg=C_NAVY, zebra=True, header_align=None,
               repeat=True, extra_style=None, padding_v=2.7, padding_h=4.2,
               row_bgs=None, grid=True):
    """rows: list of lists of strings/flowables. widths_mm: list of mm floats."""
    ncols = len(widths_mm)
    col_align = col_align or ["LEFT"] * ncols
    header_align = header_align or ["LEFT"] * ncols
    body_style = ParagraphStyle("tmpbody", parent=ST_TABLE, fontSize=font_size, leading=font_size * 1.40)
    head_style = ParagraphStyle("tmphead", parent=ST_TABLE_HEAD, fontSize=font_size - 0.1, leading=(font_size - 0.1) * 1.36)
    bold_style = ParagraphStyle("tmpbold", parent=body_style, fontName="YHB", textColor=C_NAVY)

    def align_style(base, a):
        if a == "CENTER":
            return ParagraphStyle("tmpa", parent=base, alignment=TA_CENTER)
        if a == "RIGHT":
            return ParagraphStyle("tmpa", parent=base, alignment=TA_RIGHT)
        return base

    data = []
    for ri, row in enumerate(rows):
        out = []
        for ci, val in enumerate(row):
            if isinstance(val, Flowable):
                out.append(val)
                continue
            if header and ri == 0:
                st = align_style(head_style, header_align[ci])
                out.append(Paragraph(E(val), st))
            else:
                st = body_style
                if first_col_bold and ci == 0:
                    st = bold_style
                st = align_style(st, col_align[ci])
                out.append(Paragraph(E(val), st))
        data.append(out)

    tbl = Table(data, colWidths=[w * MM for w in widths_mm], repeatRows=1 if (header and repeat) else 0,
                hAlign="LEFT", splitByRow=1)
    style = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), padding_h),
        ("RIGHTPADDING", (0, 0), (-1, -1), padding_h),
        ("TOPPADDING", (0, 0), (-1, -1), padding_v),
        ("BOTTOMPADDING", (0, 0), (-1, -1), padding_v),
    ]
    if header:
        style += [
            ("BACKGROUND", (0, 0), (-1, 0), header_bg),
            ("TOPPADDING", (0, 0), (-1, 0), padding_v + 0.6),
            ("BOTTOMPADDING", (0, 0), (-1, 0), padding_v + 0.7),
        ]
    if grid:
        style.append(("LINEBELOW", (0, 0), (-1, -1), 0.3, C_BORDER))
        if not header:
            style.append(("LINEABOVE", (0, 0), (-1, 0), 0.3, C_BORDER))
    if zebra:
        start = 1 if header else 0
        for r in range(start, len(rows)):
            if (r - start) % 2 == 1:
                style.append(("BACKGROUND", (0, r), (-1, r), C_LIGHT2))
    if row_bgs:
        for r, col in row_bgs.items():
            style.append(("BACKGROUND", (0, r), (-1, r), col))
    if extra_style:
        style += extra_style
    tbl.setStyle(TableStyle(style))
    return tbl


def callout(title, body, kind="warn"):
    if kind == "warn":
        accent, bg, title_color = C_ORANGE, C_ORANGE_L, HexColor("#A84710")
    elif kind == "info":
        accent, bg, title_color = C_CYAN, C_CYAN_L, HexColor("#126B86")
    else:
        accent, bg, title_color = C_GREEN, C_GREEN_L, HexColor("#155F42")
    st_title = ParagraphStyle("ct", fontName="YHB", fontSize=8.4, leading=11.5, textColor=title_color)
    st_body = ParagraphStyle("cb", parent=ST_SMALL, fontSize=8.2, leading=12.6)
    cell = [Paragraph(title, st_title), Spacer(1, 1.2 * MM), Paragraph(body, st_body)]
    tbl = Table([[cell]], colWidths=[CONTENT_W], hAlign="LEFT")
    tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), bg),
        ("LINEBEFORE", (0, 0), (0, -1), 2.8, accent),
        ("BOX", (0, 0), (-1, -1), 0.35, accent),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    return tbl


def code_box(text, width_mm=176):
    pre = Preformatted(text, ST_CODE)
    tbl = Table([[pre]], colWidths=[width_mm * MM], hAlign="LEFT")
    tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), C_NAVY),
        ("BOX", (0, 0), (-1, -1), 0.4, C_NAVY2),
        ("LEFTPADDING", (0, 0), (-1, -1), 9),
        ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
    ]))
    return tbl


def add_section(story, key, num, title):
    story.append(PageBreak())
    story.append(TocMark(key))
    story.append(SectionBar(num, title))
    story.append(Spacer(1, 2.2 * MM))


def add_h2(story, key, num, title):
    story.append(TocMark(key))
    story.append(Paragraph(f'<font color="{HEX_ORANGE}">{num}</font>&nbsp;&nbsp;{title}', ST_H2))


def add_h3(story, text):
    story.append(Paragraph(text, ST_H3))


def table_title(story, text):
    story.append(Paragraph(f'<font color="{HEX_NAVY}"><b>{text}</b></font>', ParagraphStyle(
        "tt", fontName="YHB", fontSize=8.2, leading=11.5, textColor=C_NAVY,
        spaceBefore=3.5, spaceAfter=2.2, keepWithNext=True)))


def fig_plate(story, tag, title, img_path, caption, notes, max_h_mm=134):
    """Full-page-ish figure plate inserted at top of a fresh page."""
    story.append(PageBreak())
    story.append(Paragraph(tag, ParagraphStyle("ptag", fontName="YHB", fontSize=7.2, leading=10,
                                               textColor=C_CYAN, spaceAfter=2)))
    story.append(Paragraph(title, ParagraphStyle("ptitle", fontName="YHB", fontSize=14.5, leading=19,
                                                 textColor=C_NAVY, spaceAfter=3)))
    # thin rule
    rule = Table([[""]], colWidths=[CONTENT_W], rowHeights=[0.8 * MM])
    rule.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), C_ORANGE),
                              ("LEFTPADDING", (0, 0), (-1, -1), 0),
                              ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                              ("TOPPADDING", (0, 0), (-1, -1), 0),
                              ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    story.append(rule)
    story.append(Spacer(1, 4 * MM))
    im = Image.open(img_path)
    aspect = im.width / im.height
    w_mm = 172.0
    h_mm = w_mm / aspect
    if h_mm > max_h_mm:
        h_mm = max_h_mm
        w_mm = h_mm * aspect
    ri = RLImage(str(img_path), width=w_mm * MM, height=h_mm * MM)
    wrap = Table([[ri]], colWidths=[CONTENT_W], hAlign="CENTER")
    wrap.setStyle(TableStyle([
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("BACKGROUND", (0, 0), (-1, -1), C_NAVY),
        ("BOX", (0, 0), (-1, -1), 0.5, C_BORDER),
        ("LEFTPADDING", (0, 0), (-1, -1), 1.5 * MM),
        ("RIGHTPADDING", (0, 0), (-1, -1), 1.5 * MM),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5 * MM),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5 * MM),
    ]))
    story.append(wrap)
    story.append(Paragraph(caption, ST_CAPTION))
    story.append(Paragraph("建模读取要点", ParagraphStyle("pn", fontName="YHB", fontSize=8.8, leading=12,
                                                       textColor=C_NAVY, spaceBefore=3, spaceAfter=2.5)))
    for n in notes:
        story.append(B(n, ST_BULLET_SMALL))


# ----------------------------------------------------------------------------
# Datum schematic flowable (vector)
# ----------------------------------------------------------------------------
class DatumSchematic(Flowable):
    def __init__(self, width=CONTENT_W):
        super().__init__()
        self.width = width
        self.height = 136 * MM

    @staticmethod
    def u(v):
        return v * MM

    def draw(self):
        c = self.canv
        U = self.u
        # panels
        for (x0, y0, x1, y1) in [(4, 60, 172, 133), (4, 4, 172, 56)]:
            c.setFillColor(HexColor("#F5F8FB"))
            c.setStrokeColor(HexColor("#D8E2EB"))
            c.setLineWidth(0.5)
            c.roundRect(U(x0), U(y0), U(x1 - x0), U(y1 - y0), U(1.5), fill=1, stroke=1)

        # ---------------- TOP VIEW ----------------
        X0, S = 28.0, 10.2  # mm origin, mm per meter
        x_of = lambda Y: U(X0 + (Y + 8.1) * S)
        yc = 99.0  # mm center of vehicle X=0
        y_of = lambda X: U(yc + X * S)

        c.setFillColor(C_NAVY)
        c.setFont("YHB", 7.2)
        c.drawString(U(8), U(128.2), "A  顶视基准  /  TOP DATUM")
        c.setFillColor(C_MUTED)
        c.setFont("YH", 6.2)
        c.drawRightString(U(168), U(128.2), "单位 m   |   -Y 前  ·  +X 右  ·  +Z 上   |   1 BU = 1 m")

        # helper dims
        def dim_h(x1, x2, y, label, label_dy=2.4):
            c.setStrokeColor(C_ORANGE)
            c.setLineWidth(0.55)
            c.line(x1, y - 2.0, x1, y + 2.0)
            c.line(x2, y - 2.0, x2, y + 2.0)
            c.line(x1, y, x2, y)
            # arrowheads
            for xx, sign in ((x1, 1), (x2, -1)):
                p = c.beginPath()
                p.moveTo(xx, y)
                p.lineTo(xx + sign * 3.2, y + 1.2)
                p.lineTo(xx + sign * 3.2, y - 1.2)
                p.close()
                c.setFillColor(C_ORANGE)
                c.drawPath(p, fill=1, stroke=0)
            c.setFillColor(C_ORANGE)
            c.setFont("YHB", 5.9)
            c.drawCentredString((x1 + x2) / 2, y + label_dy, label)

        def dim_v(x, y1, y2, label, side="right"):
            c.setStrokeColor(C_ORANGE)
            c.setLineWidth(0.55)
            c.line(x - 2.0, y1, x + 2.0, y1)
            c.line(x - 2.0, y2, x + 2.0, y2)
            c.line(x, y1, x, y2)
            for yy, sign in ((y1, 1), (y2, -1)):
                p = c.beginPath()
                p.moveTo(x, yy)
                p.lineTo(x + 1.2, yy + sign * 3.2)
                p.lineTo(x - 1.2, yy + sign * 3.2)
                p.close()
                c.setFillColor(C_ORANGE)
                c.drawPath(p, fill=1, stroke=0)
            c.saveState()
            c.translate(x + (3.0 if side == "right" else -6.6), (y1 + y2) / 2)
            c.rotate(90)
            c.setFillColor(C_ORANGE)
            c.setFont("YHB", 5.7)
            c.drawCentredString(0, 0, label)
            c.restoreState()

        # combat width dashed envelope
        c.setStrokeColor(C_CYAN)
        c.setLineWidth(0.7)
        c.setDash(2.2, 1.8)
        c.rect(x_of(-3.45), y_of(-1.80), x_of(3.45) - x_of(-3.45), y_of(1.80) - y_of(-1.80), fill=0, stroke=1)
        c.setDash([])

        # hull rectangle
        c.setFillColor(HexColor("#DCE6EF"))
        c.setStrokeColor(C_NAVY)
        c.setLineWidth(0.8)
        c.rect(x_of(-3.5), y_of(-1.30), x_of(3.5) - x_of(-3.5), y_of(1.30) - y_of(-1.30), fill=1, stroke=1)

        # track envelopes
        c.setFillColor(HexColor("#B7C6D5"))
        c.setStrokeColor(HexColor("#516174"))
        c.setLineWidth(0.5)
        for sgn in (-1, 1):
            xa, xb = sorted((y_of(sgn * 0.5825), y_of(sgn * 1.2175)))
            c.rect(x_of(-3.15), xa, x_of(3.15) - x_of(-3.15), xb - xa, fill=1, stroke=1)
            # pad ticks
            c.setStrokeColor(HexColor("#7B8EA1"))
            c.setLineWidth(0.35)
            for i in range(21):
                yy = -3.0 + i * 0.30
                c.line(x_of(yy), xa + 0.5, x_of(yy), xb - 0.5)
            c.setStrokeColor(HexColor("#516174"))
            c.setLineWidth(0.5)

        # centerlines
        c.setStrokeColor(HexColor("#8EA2B5"))
        c.setLineWidth(0.45)
        c.setDash(2.0, 2.0)
        c.line(x_of(-7.95), y_of(0), x_of(3.85), y_of(0))
        c.line(x_of(0), y_of(-1.95), x_of(0), y_of(1.95))
        c.setDash([])

        # turret ring circle
        cx, cy = x_of(-0.10), y_of(0)
        c.setStrokeColor(HexColor("#7A8FA3"))
        c.setLineWidth(0.55)
        c.setDash(1.6, 1.4)
        c.circle(cx, cy, 0.95 * S * MM, fill=0, stroke=1)
        c.setDash([])

        # turret outline polygon (Y,X)
        pts = [(-1.55, -0.32), (-0.72, -0.92), (0.25, -1.125), (0.85, -0.95),
               (2.15, -0.95), (2.15, 0.95), (0.85, 0.95), (0.25, 1.125),
               (-0.72, 0.92), (-1.55, 0.32)]
        p = c.beginPath()
        p.moveTo(x_of(pts[0][0]), y_of(pts[0][1]))
        for Y, X in pts[1:]:
            p.lineTo(x_of(Y), y_of(X))
        p.close()
        c.setFillColor(HexColor("#EAF1F7"))
        c.setStrokeColor(C_NAVY)
        c.setLineWidth(0.85)
        c.drawPath(p, fill=1, stroke=1)

        # gun barrel
        gy = y_of(0)
        c.setFillColor(HexColor("#3B4F63"))
        c.setStrokeColor(C_NAVY)
        c.setLineWidth(0.5)
        # muzzle brake
        c.rect(x_of(-7.80), gy - 0.17 * S * MM, (7.80 - 7.38) * S * MM, 0.34 * S * MM, fill=1, stroke=1)
        # barrel
        c.setFillColor(HexColor("#4D6278"))
        c.rect(x_of(-7.38), gy - 0.095 * S * MM, (7.38 - 1.50) * S * MM, 0.19 * S * MM, fill=1, stroke=1)
        # recoil sleeve
        c.setFillColor(HexColor("#5B7188"))
        c.rect(x_of(-2.35), gy - 0.15 * S * MM, (2.35 - 1.50) * S * MM, 0.30 * S * MM, fill=1, stroke=1)
        # bore evacuator & bands
        for (ya, yb, od) in [(-4.39, -3.91, 0.26), (-3.085, -3.015, 0.215), (-5.485, -5.415, 0.215)]:
            c.setFillColor(HexColor("#2E4256"))
            c.rect(x_of(ya), gy - od / 2 * S * MM, (yb - ya) * S * MM, od * S * MM, fill=1, stroke=1)
        # RCWS & mast
        rc_x, rc_y = x_of(0.15), y_of(0.62)
        c.setFillColor(C_ORANGE_L)
        c.setStrokeColor(C_ORANGE)
        c.setLineWidth(0.6)
        c.circle(rc_x, rc_y, 0.20 * S * MM, fill=1, stroke=1)
        c.setFillColor(C_ORANGE)
        c.setFont("YHB", 5.3)
        c.drawString(rc_x + 2.6 * MM, rc_y - 0.8 * MM, "RCWS")
        m_x, m_y = x_of(0.55), y_of(-0.55)
        c.setFillColor(C_CYAN_L)
        c.setStrokeColor(C_CYAN)
        c.circle(m_x, m_y, 0.17 * S * MM, fill=1, stroke=1)
        c.setFillColor(C_CYAN)
        c.drawString(m_x + 2.3 * MM, m_y - 0.8 * MM, "M")

        # pivot markers
        for (Y, X, label, col, dx, dy) in [
            (0.0, 0.0, "O", C_ORANGE, 1.6, -3.4),
            (-0.10, 0.0, "C", C_NAVY, -4.2, 1.7),
            (-0.85, 0.0, "G", C_ORANGE, -4.2, 1.7),
        ]:
            px, py = x_of(Y), y_of(X)
            c.setFillColor(col)
            c.circle(px, py, 0.9 * MM, fill=1, stroke=0)
            c.setFont("YHB", 5.6)
            c.drawString(px + dx * MM, py + dy * MM, label)

        # width dimension lines on right side of top view (outside hull)
        wx1, wx2 = 155.0, 161.0
        # 2.60
        c.setStrokeColor(C_ORANGE)
        c.setLineWidth(0.55)
        y1, y2 = y_of(-1.30) / MM, y_of(1.30) / MM
        c.line(U(wx1 - 2), U(y1), U(wx1 + 2), U(y1))
        c.line(U(wx1 - 2), U(y2), U(wx1 + 2), U(y2))
        c.line(U(wx1), U(y1), U(wx1), U(y2))
        c.setFillColor(C_ORANGE)
        c.setFont("YHB", 5.5)
        c.drawString(U(wx1 + 2.2), U((y1 + y2) / 2 - 1.0), "2.60")
        # 3.60
        y1, y2 = y_of(-1.80) / MM, y_of(1.80) / MM
        c.setStrokeColor(C_CYAN)
        c.line(U(wx2 - 2), U(y1), U(wx2 + 2), U(y1))
        c.line(U(wx2 - 2), U(y2), U(wx2 + 2), U(y2))
        c.line(U(wx2), U(y1), U(wx2), U(y2))
        c.setFillColor(C_CYAN)
        c.drawString(U(wx2 + 2.2), U((y1 + y2) / 2 - 1.0), "3.60*")

        # length dims below top view
        dim_h(x_of(-7.80), x_of(3.50), U(72.0), "全长 11.30（炮向前）", label_dy=2.3)
        dim_h(x_of(-7.80), x_of(-3.50), U(66.2), "4.30", label_dy=-5.8)
        dim_h(x_of(-3.50), x_of(3.50), U(66.2), "车体长 7.00", label_dy=-5.8)
        # legend line for combat width
        c.setFillColor(C_CYAN)
        c.setFont("YH", 5.3)
        c.drawString(U(6.5), U(61.4), "* 3.60 m = 外挂侧甲展开后的战斗全宽；2.60 m = 车体运输限宽（侧裙底座内收）")

        # ---------------- SIDE VIEW ----------------
        c.setFillColor(C_NAVY)
        c.setFont("YHB", 7.2)
        c.drawString(U(8), U(51.6), "B  侧视基准  /  SIDE DATUM")
        c.setFillColor(C_MUTED)
        c.setFont("YH", 6.0)
        c.drawRightString(U(168), U(51.6), "前向 -Y 朝左；图中标注关键 Z 基准与运动副位置")

        gz = 9.0  # mm ground

        def z_of(Z):
            return U(gz + Z * S)

        # ground
        c.setStrokeColor(C_NAVY)
        c.setLineWidth(1.0)
        c.line(U(25), z_of(0), U(162), z_of(0))
        c.setStrokeColor(HexColor("#A9B8C6"))
        c.setLineWidth(0.35)
        for i in range(28):
            xx = 26 + i * 4.8
            c.line(U(xx), z_of(0), U(xx - 1.2), z_of(0) - 1.4 * MM)

        # track outer capsule outline
        c.setStrokeColor(C_NAVY)
        c.setLineWidth(1.3)
        c.setFillColor(HexColor("#E1E9F0"))
        # approximate track loop as rounded rectangle
        c.roundRect(x_of(-3.22), z_of(0.02), x_of(3.22) - x_of(-3.22), z_of(0.88) - z_of(0.02),
                    0.28 * S * MM, fill=1, stroke=1)
        # road wheels
        for i in range(7):
            Y = -2.16 + i * 0.72
            c.setFillColor(HexColor("#F7F9FB"))
            c.setStrokeColor(HexColor("#3B4F63"))
            c.setLineWidth(0.55)
            c.circle(x_of(Y), z_of(0.36), 0.31 * S * MM, fill=1, stroke=1)
            c.setLineWidth(0.35)
            c.circle(x_of(Y), z_of(0.36), 0.16 * S * MM, fill=0, stroke=1)
            c.circle(x_of(Y), z_of(0.36), 0.05 * S * MM, fill=1, stroke=0)
        # idler & sprocket
        for (Y, Z, r) in [(-2.95, 0.56, 0.30), (2.95, 0.56, 0.30)]:
            c.setFillColor(HexColor("#EAF1F7"))
            c.setStrokeColor(HexColor("#3B4F63"))
            c.setLineWidth(0.55)
            c.circle(x_of(Y), z_of(Z), r * S * MM, fill=1, stroke=1)
            c.circle(x_of(Y), z_of(Z), r * 0.45 * S * MM, fill=0, stroke=1)
        # return rollers
        for Y in (-1.80, -0.60, 0.60, 1.80):
            c.setFillColor(HexColor("#D6E1EB"))
            c.setStrokeColor(HexColor("#3B4F63"))
            c.setLineWidth(0.45)
            c.circle(x_of(Y), z_of(0.70), 0.09 * S * MM, fill=1, stroke=1)

        # hull profile polygon
        hull_pts = [(-3.50, 0.76), (-2.15, 1.45), (1.05, 1.45), (3.50, 1.32),
                    (3.45, 0.92), (2.60, 0.45), (-2.60, 0.45), (-3.40, 0.62)]
        p = c.beginPath()
        p.moveTo(x_of(hull_pts[0][0]), z_of(hull_pts[0][1]))
        for Y, Z in hull_pts[1:]:
            p.lineTo(x_of(Y), z_of(Z))
        p.close()
        c.setFillColor(HexColor("#D7E3EE"))
        c.setFillAlpha(0.92)
        c.setStrokeColor(C_NAVY)
        c.setLineWidth(0.8)
        c.drawPath(p, fill=1, stroke=1)
        c.setFillAlpha(1.0)

        # side skirt base band (semi-transparent)
        sk_pts = [(-3.42, 1.15), (3.36, 1.15), (3.36, 0.72), (-3.42, 0.72)]
        p = c.beginPath()
        p.moveTo(x_of(sk_pts[0][0]), z_of(sk_pts[0][1]))
        for Y, Z in sk_pts[1:]:
            p.lineTo(x_of(Y), z_of(Z))
        p.close()
        c.setFillColor(HexColor("#BCCBD9"))
        c.setFillAlpha(0.72)
        c.setStrokeColor(HexColor("#4A5D70"))
        c.setLineWidth(0.55)
        c.drawPath(p, fill=1, stroke=1)
        c.setFillAlpha(1.0)
        # skirt panel seams
        c.setStrokeColor(HexColor("#6D8093"))
        c.setLineWidth(0.4)
        for Y in (-2.325, -1.175, -0.025, 1.125, 2.275):
            c.line(x_of(Y), z_of(0.72), x_of(Y), z_of(1.15))

        # turret polygon
        tur_pts = [(-1.55, 1.64), (-0.72, 2.10), (0.85, 2.10), (2.15, 2.04),
                   (2.15, 1.58), (0.85, 1.45), (-1.10, 1.45)]
        p = c.beginPath()
        p.moveTo(x_of(tur_pts[0][0]), z_of(tur_pts[0][1]))
        for Y, Z in tur_pts[1:]:
            p.lineTo(x_of(Y), z_of(Z))
        p.close()
        c.setFillColor(HexColor("#E9F0F6"))
        c.setStrokeColor(C_NAVY)
        c.setLineWidth(0.8)
        c.drawPath(p, fill=1, stroke=1)

        # gun in side view
        gz_axis = 1.88
        c.setFillColor(HexColor("#3D5166"))
        c.setStrokeColor(C_NAVY)
        c.setLineWidth(0.45)
        # muzzle brake
        c.rect(x_of(-7.80), z_of(gz_axis - 0.17), (7.80 - 7.38) * S * MM, 0.34 * S * MM, fill=1, stroke=1)
        # barrel
        c.setFillColor(HexColor("#4E6379"))
        c.rect(x_of(-7.38), z_of(gz_axis - 0.095), (7.38 - 1.50) * S * MM, 0.19 * S * MM, fill=1, stroke=1)
        # recoil sleeve
        c.setFillColor(HexColor("#5C7289"))
        c.rect(x_of(-2.35), z_of(gz_axis - 0.15), (2.35 - 1.50) * S * MM, 0.30 * S * MM, fill=1, stroke=1)
        # evacuator and bands
        for (ya, yb, od) in [(-4.39, -3.91, 0.26), (-3.085, -3.015, 0.215), (-5.485, -5.415, 0.215)]:
            c.setFillColor(HexColor("#2F4357"))
            c.rect(x_of(ya), z_of(gz_axis - od / 2), (yb - ya) * S * MM, od * S * MM, fill=1, stroke=1)

        # RCWS & mast
        c.setFillColor(C_ORANGE_L)
        c.setStrokeColor(C_ORANGE)
        c.setLineWidth(0.55)
        c.rect(x_of(-0.10), z_of(2.10), 0.50 * S * MM, 0.42 * S * MM, fill=1, stroke=1)
        c.line(x_of(-0.10), z_of(2.36), x_of(-1.05), z_of(2.36))
        c.setFillColor(C_ORANGE)
        c.setFont("YHB", 5.3)
        c.drawString(x_of(-0.38), z_of(2.58), "RCWS")

        # mast raised (dashed)
        c.setStrokeColor(C_ORANGE)
        c.setLineWidth(0.8)
        c.setDash(1.8, 1.3)
        c.line(x_of(0.55), z_of(2.10), x_of(0.55), z_of(3.12))
        c.setDash([])
        c.setFillColor(HexColor("#FFF1E6"))
        c.rect(x_of(0.41), z_of(3.12), 0.28 * S * MM, 0.28 * S * MM, fill=1, stroke=1)
        c.setFillColor(C_ORANGE)
        c.drawString(x_of(0.78), z_of(3.22), "桅杆升起 3.40")

        # dimension verticals at right
        def dim_v_side(xmm, z1, z2, label):
            xpt = U(xmm)
            y1, y2 = z_of(z1), z_of(z2)
            c.setStrokeColor(C_ORANGE)
            c.setLineWidth(0.55)
            c.line(xpt - 2.0, y1, xpt + 2.0, y1)
            c.line(xpt - 2.0, y2, xpt + 2.0, y2)
            c.line(xpt, y1, xpt, y2)
            for yy, sign in ((y1, 1), (y2, -1)):
                p = c.beginPath()
                p.moveTo(xpt, yy)
                p.lineTo(xpt + 1.2, yy + sign * 3.0)
                p.lineTo(xpt - 1.2, yy + sign * 3.0)
                p.close()
                c.drawPath(p, fill=1, stroke=0)
            c.saveState()
            c.translate(xpt + 2.8, (y1 + y2) / 2)
            c.rotate(90)
            c.setFillColor(C_ORANGE)
            c.setFont("YHB", 5.5)
            c.drawCentredString(0, 0, label)
            c.restoreState()

        dim_v_side(154.0, 0.0, 2.10, "2.10 炮塔顶")
        dim_v_side(163.0, 0.0, 3.40, "3.40 桅杆升起")
        # deck height 1.45 note inside
        c.setStrokeColor(C_CYAN)
        c.setLineWidth(0.45)
        c.setDash(1.6, 1.4)
        c.line(x_of(-3.5), z_of(1.45), x_of(3.5), z_of(1.45))
        c.setDash([])
        c.setFillColor(C_CYAN)
        c.setFont("YHB", 5.4)
        c.drawString(x_of(-3.42), z_of(1.50), "主甲板 Z=1.45")
        c.setFillColor(C_ORANGE)
        c.setFont("YHB", 5.4)
        c.drawString(x_of(-2.0), z_of(0.50), "离地 0.45")
        c.setFillColor(C_MUTED)
        c.setFont("YH", 5.4)
        c.drawString(x_of(-6.8), z_of(0.20), "O (0,0,0) 车体中心地面投影")
        # origin marker
        c.setFillColor(C_ORANGE)
        c.circle(x_of(0), z_of(0), 0.9 * MM, fill=1, stroke=0)
        c.setFillColor(C_NAVY)
        c.setFont("YHB", 5.6)
        c.drawString(x_of(0.18), z_of(0.10), "O")
        # pivot labels on gun
        c.setFillColor(C_NAVY)
        c.circle(x_of(-0.85), z_of(1.88), 0.75 * MM, fill=1, stroke=0)
        c.setFont("YHB", 5.4)
        c.drawString(x_of(-0.82), z_of(2.04), "炮耳轴 G 1.88")
        c.setFillColor(C_MUTED)
        c.setFont("YH", 5.3)
        c.drawString(x_of(-7.75), z_of(2.02), "炮口 Y=-7.80")


# ----------------------------------------------------------------------------
# Cover + body page decorations
# ----------------------------------------------------------------------------
def draw_cover(c, doc):
    W, H = A4
    c.saveState()
    c.setFillColor(HexColor("#0A1626"))
    c.rect(0, 0, W, H, fill=1, stroke=0)
    top_h = 132 * MM
    c.drawImage(str(IMG["cover"]), 0, H - top_h, width=W, height=top_h, preserveAspectRatio=False, mask=None)
    # boundary
    c.setStrokeColor(HexColor("#58C9E8"))
    c.setLineWidth(1.0)
    c.line(0, H - top_h, W, H - top_h)
    # grid
    c.setStrokeColor(HexColor("#143049"))
    c.setLineWidth(0.25)
    for x in range(0, 211, 10):
        c.line(x * MM, 0, x * MM, H - top_h)
    for y in range(0, 166, 10):
        c.line(0, y * MM, W, y * MM)
    # corner marks
    c.setStrokeColor(C_ORANGE)
    c.setLineWidth(1.4)
    c.line(8 * MM, 8 * MM, 8 * MM, 15 * MM)
    c.line(8 * MM, 8 * MM, 15 * MM, 8 * MM)
    c.line(W - 8 * MM, 8 * MM, W - 8 * MM, 15 * MM)
    c.line(W - 8 * MM, 8 * MM, W - 15 * MM, 8 * MM)

    x = 17 * MM
    # badge
    c.setFillColor(C_ORANGE)
    c.rect(x, 148 * MM, 2.2 * MM, 2.2 * MM, fill=1, stroke=0)
    c.setFillColor(HexColor("#67D6F1"))
    c.setFont("YHB", 7.6)
    c.drawString(x + 4.5 * MM, 148.1 * MM, "M O D E L I N G   S P E C I F I C A T I O N   /   R E V   1 . 0")
    # big title
    c.setFillColor(C_WHITE)
    c.setFont("YHB", 32)
    c.drawString(x - 0.8 * MM, 120 * MM, "ARK-9「棱镜」")
    c.setFillColor(HexColor("#DCE8F4"))
    c.setFont("YHB", 17.2)
    c.drawString(x, 107.5 * MM, "主战坦克 · Blender 建模设计说明书")
    c.setFillColor(HexColor("#91A9C0"))
    c.setFont("YH", 8.8)
    c.drawString(x, 99 * MM, "面向硬表面建模、可动绑定、PBR 着色与交付渲染的执行级技术规格")
    # divider
    c.setStrokeColor(HexColor("#2A4661"))
    c.setLineWidth(0.7)
    c.line(x, 92 * MM, W - 17 * MM, 92 * MM)
    # metadata
    meta = [
        ("文档编号  DOC NO.", "ARK9-BMD-001"),
        ("版本  REVISION", "REV 1.0"),
        ("日期  DATE", "2026-12-16"),
        ("适用软件  TARGET", "Blender 4.2 LTS+"),
    ]
    col_w = 44 * MM
    for i, (lab, val) in enumerate(meta):
        xx = x + i * col_w
        if i > 0:
            c.setStrokeColor(HexColor("#25415B"))
            c.setLineWidth(0.5)
            c.line(xx - 5 * MM, 61 * MM, xx - 5 * MM, 84 * MM)
        c.setFillColor(HexColor("#7993AD"))
        c.setFont("YH", 6.6)
        c.drawString(xx, 82.0 * MM, lab)
        c.setFillColor(C_WHITE)
        c.setFont("MONOB" if i < 3 else "YHB", 9.2)
        c.drawString(xx, 73.8 * MM, val)
    # spec strip
    c.setStrokeColor(HexColor("#2A4661"))
    c.setLineWidth(0.6)
    c.line(x, 54 * MM, W - 17 * MM, 54 * MM)
    c.setFillColor(HexColor("#76D0E6"))
    c.setFont("YH", 7.8)
    c.drawString(x, 46.6 * MM, "11.30 m 全长   ·   7.00 m 车体   ·   2.60 / 3.60 m 车宽   ·   2.10 m 全高   ·   55 t 战斗全重")
    c.setFillColor(HexColor("#6F89A4"))
    c.setFont("YH", 7.1)
    c.drawString(x, 19 * MM, "原创科幻装备概念设计 · 建模执行版 · 本文件不涉及任何现役装备数据")
    c.drawRightString(W - 17 * MM, 19 * MM, "PAGE 01")
    c.restoreState()


def draw_body_page(c, doc):
    W, H = A4
    c.saveState()
    # header
    c.setFillColor(C_MUTED)
    c.setFont("YH", 7.0)
    c.drawString(17 * MM, 286.0 * MM, "ARK-9「棱镜」主战坦克  ·  Blender 建模设计说明书")
    c.drawRightString(W - 17 * MM, 286.0 * MM, "ARK9-BMD-001  /  REV 1.0")
    c.setStrokeColor(C_BORDER)
    c.setLineWidth(0.45)
    c.line(17 * MM, 283.2 * MM, W - 17 * MM, 283.2 * MM)
    c.setStrokeColor(C_ORANGE)
    c.setLineWidth(1.5)
    c.line(17 * MM, 283.2 * MM, 36 * MM, 283.2 * MM)
    # footer
    c.setStrokeColor(C_BORDER)
    c.setLineWidth(0.45)
    c.line(17 * MM, 13.2 * MM, W - 17 * MM, 13.2 * MM)
    c.setFillColor(C_MUTED)
    c.setFont("YH", 6.8)
    c.drawString(17 * MM, 9.2 * MM, "概念设计 · 建模执行版  |  数值优先级：本说明书 > 结构总图 > 细节图 > 渲染图")
    c.setFillColor(C_NAVY)
    c.setFont("YHB", 7.2)
    tot = TOTAL_PAGES if TOTAL_PAGES else 0
    c.drawRightString(W - 17 * MM, 9.2 * MM, f"PAGE {doc.page:02d}  /  {tot:02d}" if tot else f"PAGE {doc.page:02d}")
    c.restoreState()


# ----------------------------------------------------------------------------
# Document content sections
# ----------------------------------------------------------------------------
def front_matter(story, page_map):
    # This is page 2, after cover.
    story.append(SectionBar("00", "文档控制与目录"))
    story.append(Spacer(1, 2.4 * MM))

    rows = [
        ["文档名称", "ARK-9「棱镜」主战坦克 · Blender 建模设计说明书", "文档编号", "ARK9-BMD-001"],
        ["版本 / 状态", "REV 1.0 / 建模执行版", "日期", "2026-12-16"],
        ["适用软件", "Blender 4.2 LTS 及以上（建议 4.5 LTS）", "坐标约定", "-Y 向前 · +X 向右 · +Z 向上"],
        ["设计基准", "5 张概念设计图 + 本说明书数值条款", "交付形态", "PDF 说明书 + .blend / GLB / LOD / 渲染图"],
        ["适用范围", "外观总成、内构（可选）、绑定、材质、渲染与导出", "文件属性", "原创虚构概念设计"],
    ]
    widths = [21, 70, 20, 65]
    data = []
    for r in rows:
        data.append([tcell(r[0], ST_TABLE_B), tcell(r[1]), tcell(r[2], ST_TABLE_B), tcell(r[3])])
    t = Table(data, colWidths=[w * MM for w in widths], hAlign="LEFT")
    t.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BACKGROUND", (0, 0), (0, -1), C_LIGHT),
        ("BACKGROUND", (2, 0), (2, -1), C_LIGHT),
        ("GRID", (0, 0), (-1, -1), 0.35, C_BORDER),
        ("LEFTPADDING", (0, 0), (-1, -1), 4.2),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4.2),
        ("TOPPADDING", (0, 0), (-1, -1), 2.6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2.6),
    ]))
    story.append(t)
    story.append(Spacer(1, 2.5 * MM))
    story.append(callout(
        "使用说明",
        "本文件供建模、材质、绑定、渲染与验收直接使用。尺寸单位为米（m），角度为度（°），面数为三角面（tris）。"
        "凡标注“必须 / 禁止 / 验收标准”的条款为硬性验收项；标注“建议 / 可选”的条款可在不破坏主包络与识别特征的前提下优化。"
        "未注公差尺寸按 ±0.010 m 控制；关键运动副与装配基准按 ±0.005 m 控制；主包络按 ±0.020 m 控制。",
        kind="info"))
    story.append(Spacer(1, 4 * MM))

    # TOC heading
    story.append(Paragraph("CONTENTS", ParagraphStyle("toctag", fontName="YHB", fontSize=7.2, leading=10,
                                                    textColor=C_CYAN, spaceAfter=1)))
    story.append(Paragraph("目录", ParagraphStyle("toctitle", fontName="YHB", fontSize=15.5, leading=20,
                                               textColor=C_NAVY, spaceAfter=4)))
    toc_data = []
    for key, lvl, label in TOC_SPEC:
        pg = page_map.get(key)
        pg_s = f"{pg:02d}" if isinstance(pg, int) else "—"
        if lvl == 0:
            st = ParagraphStyle("t0", fontName="YHB", fontSize=8.8, leading=11.6, textColor=C_NAVY)
            pst = ParagraphStyle("tp0", fontName="YHB", fontSize=8.8, leading=11.6, textColor=C_ORANGE, alignment=TA_RIGHT)
        else:
            st = ParagraphStyle("t1", fontName="YH", fontSize=8.2, leading=10.8, textColor=C_INK, leftIndent=11)
            pst = ParagraphStyle("tp1", fontName="YH", fontSize=8.2, leading=10.8, textColor=C_MUTED, alignment=TA_RIGHT)
        toc_data.append([Paragraph(E(label), st), Paragraph(pg_s, pst)])
    toc = Table(toc_data, colWidths=[164 * MM, 12 * MM], hAlign="LEFT")
    tstyle = [
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("TOPPADDING", (0, 0), (-1, -1), 1.4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.7),
        ("LINEBELOW", (0, 0), (-1, -1), 0.25, HexColor("#E3E9EF")),
    ]
    for i, (key, lvl, label) in enumerate(TOC_SPEC):
        if lvl == 0:
            tstyle.append(("BACKGROUND", (0, i), (-1, i), HexColor("#EDF4F9")))
            tstyle.append(("TOPPADDING", (0, i), (-1, i), 4.3))
            tstyle.append(("BOTTOMPADDING", (0, i), (-1, i), 2.9))
    toc.setStyle(TableStyle(tstyle))
    story.append(toc)
    story.append(Spacer(1, 4 * MM))

    # Conventions + revision record (will fill remaining part of page 2/3)
    story.append(Paragraph("文档约定", ParagraphStyle("conv", fontName="YHB", fontSize=10.2, leading=14,
                                                   textColor=C_NAVY, spaceBefore=4, spaceAfter=3)))
    conv_rows = [
        ["条款等级", "硬性条款（MUST）：必须满足，否则验收不通过；建议条款（SHOULD）：优先满足，允许等价优化；可选条款（MAY）：不影响验收。"],
        ["裁决顺序", "本说明书数值与条款  →  结构总图（四视图）  →  关键部件细节图  →  主渲染图 / 动态渲染图。"],
        ["单位与精度", "1 Blender Unit = 1 m；长度保留 3 位小数（毫米）；角度 0.1°；面数按三角面统计；贴图分辨率采用 1K / 2K / 4K 标准档。"],
        ["命名与语言", "对象、集合、材质、贴图、控制器均使用英文语义命名并遵循第 3 章正则；说明文档与验证备注可使用中文。"],
        ["交付原则", "场景可独立打开、贴图已打包、无丢失外部路径、无孤立数据块、无默认名称对象；硬表面资产必须可直接进入绑定、渲染与导出流程。"],
    ]
    story.append(make_table(conv_rows, [25, 151], header=False, first_col_bold=True, font_size=7.9,
                            zebra=True, extra_style=[("BACKGROUND", (0, 0), (0, -1), C_LIGHT)]))
    story.append(Spacer(1, 3.5 * MM))
    story.append(Paragraph("修订记录", ParagraphStyle("rev", fontName="YHB", fontSize=10.2, leading=14,
                                                   textColor=C_NAVY, spaceBefore=1, spaceAfter=3)))
    rev_rows = [
        ["版本", "日期", "修订内容", "编制 / 状态"],
        ["1.0", "2026-12-16", "初版：将 ARK-9 概念设计细化为可直接执行的 Blender 建模规格，补充坐标基准、对象层级、可动控制、材质、渲染与验收标准。", "ARK-9 概念设计组 / 建模执行版"],
    ]
    story.append(make_table(rev_rows, [14, 24, 100, 38], header=True, font_size=7.9,
                            col_align=["CENTER", "CENTER", "LEFT", "LEFT"]))
    story.append(Spacer(1, 3.5 * MM))
    story.append(Paragraph("交付包结构概览", ParagraphStyle("pkg", fontName="YHB", fontSize=10.2, leading=14,
                                                       textColor=C_NAVY, spaceBefore=1, spaceAfter=3)))
    pkg_rows = [
        ["层级", "位置", "内容与作用"],
        ["01 源文件", "01_Blender/ARK9_MASTER_v1.0.blend", "外观 LOD0、40_Interior、控制器、相机灯光、参考图；默认 POSE_A，贴图打包。"],
        ["02 导出模型", "02_Export/*.glb、*.fbx", "LOD1 / LOD2 实时模型、碰撞代理；应用修改器，保留层级与语义命名。"],
        ["03 贴图", "03_Textures/LOD0–LOD2", "BC / N / ORM / E 贴图集；LOD0 4K–2K、LOD1 2K、LOD2 1K。"],
        ["04 渲染图", "04_Renders/", "R01–R05 必交图（R06 转台、R07 灰模线框可选）；命名与版本符合 8.3。"],
        ["05 文档与清单", "05_Docs/、manifest.json", "本 PDF 说明书（含签核页）与机器可读清单；记录面数、材质、包围盒与文件哈希。"],
    ]
    story.append(make_table(pkg_rows, [26, 56, 94], header=True, font_size=7.5, first_col_bold=True))


def sec1(story):
    add_section(story, "1", "01", "设计总览与建模依据")
    add_h2(story, "1.1", "1.1", "平台定位与建模范围")
    story.append(P(
        "ARK-9「棱镜」是面向 2030 年代多域作战的原创科幻主战坦克概念：采用无人炮塔、前置三人装甲乘员舱、"
        "全电传动、电磁主动悬挂与车载无人机巢。其视觉识别由四个要素构成：低矮的楔形切面车体、扁平箭头形无人炮塔、"
        "140 mm 长身管主炮与炮塔尾舱，以及由密集机械细节（负重轮、履带、主动悬挂、散热格栅与传感器）形成的工业质感。"
        "建模时应保持“大平面干净、边界锐利、局部机械致密”的节奏，不得用随机凹凸或无关零件破坏整体轮廓。"))

    # metric cards
    metrics = [
        ("11.30", "m", "全长（炮向前）", "Y = -7.800 … +3.500"),
        ("7.00", "m", "车体长", "Y = -3.500 … +3.500"),
        ("2.60 / 3.60", "m", "车体限宽 / 战斗全宽", "侧裙底座 / 外挂侧甲"),
        ("2.10 / 3.40", "m", "炮塔全高 / 桅杆升起", "炮塔顶 Z = 2.100"),
    ]
    cells = []
    for val, unit, lab, sub in metrics:
        cells.append(Paragraph(
            f'<font name="YHB" size="14.5" color="{HEX_NAVY}">{val}</font>'
            f'<font name="YHB" size="8" color="{HEX_CYAN}"> {unit}</font><br/>'
            f'<font name="YHB" size="7.6" color="{HEX_NAVY}">{lab}</font><br/>'
            f'<font name="YH" size="6.6" color="{HEX_MUTED}">{sub}</font>',
            ParagraphStyle("mc", alignment=TA_CENTER, leading=11.5)))
    mt = Table([cells], colWidths=[44 * MM] * 4, hAlign="LEFT")
    mt.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), HexColor("#F1F6FA")),
        ("LINEABOVE", (0, 0), (-1, 0), 2.2, C_ORANGE),
        ("BOX", (0, 0), (-1, -1), 0.35, C_BORDER),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, C_WHITE),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]))
    story.append(Spacer(1, 1.2 * MM))
    story.append(mt)
    story.append(Spacer(1, 3.2 * MM))

    add_h3(story, "建模交付边界")
    story.append(B("<b>必做（MUST）：</b>外观总成 LOD0（车体、装甲模块、行走机构、无人炮塔、主炮、遥控武器站、桅杆、主动防护、"
                   "尾舱与无人机巢盖板）；全部可动控制器；结构总图、内部剖视、部件细节、主渲染与动态渲染 5 类交付图。"))
    story.append(B("<b>应做（SHOULD）：</b>独立 <font name='MONO' size='7.8'>40_Interior</font> 集合，用于内部剖视与近景；"
                   "包含三人乘员舱、自动装弹机、动力舱与悬挂内构，但不计入外观 LOD0 面数预算。"))
    story.append(B("<b>可选（MAY）：</b>外挂侧甲展开机构、折叠无人机动臂动画、炮塔尾舱整体吊换动画；不得影响基础可动机构与导出。"))
    story.append(B("<b>不建模（OUT OF SCOPE）：</b>乘员角色、开放战场、爆炸特效资产、真实部队标识与任何现役装备的专有外形；"
                   "禁止在车体上出现真实国家、军队、厂商徽标或可读真实型号。"))
    story.append(Spacer(1, 1.0 * MM))
    story.append(callout(
        "硬性造型约束",
        "整车必须具备 7 个负重轮/侧、6 块基础侧裙/侧、6 联无人机巢（2×3）、8 联主动拦截弹发射单元（左右各 2×2）、"
        "140 mm 主炮与扁箭头形无人炮塔。上述为识别特征，任何 LOD 均不得删减或改变数量；小倒角、螺栓与格栅叶片可按 LOD 规则简化。",
        kind="warn"))

    add_h2(story, "1.2", "1.2", "参考图体系与优先级")
    story.append(P(
        "项目提供 5 张概念设计图。它们共同定义造型语言与分总成细节，但各自承担不同的建模职责。"
        "概念图（尤其是渲染图）存在透视变形与生成随机性，不得直接用作比例测量依据；所有可测量尺寸均以本说明书第 2 章为准。"))
    ref_rows = [
        ["参考图", "主要用途", "建模读取重点", "不得作为依据的内容"],
        ["01 主渲染图", "涂装、材质、整体气质与灯光基调", "材质分区、配色比例、面部干净度、体量关系", "透视比例、随机小零件、背景"],
        ["02 结构总图（四视图）", "外形轮廓、分区与编号索引", "车体轮廓、炮塔平面、7 轮布局、尾舱与侧裙分缝", "图中表格的个别小字；以本文数值表为准"],
        ["03 内部剖视图", "内构布局、剖切表达与线稿风格", "乘员舱 2+1 布置、装弹机、动力舱、双回路冷却", "线稿内部零件的精确尺寸与数量"],
        ["04 部件细节图", "A/B/C/D 四分区特写", "炮塔与主炮、行走悬挂、无人机巢/桅杆、乘员舱/装甲样块", "局部夸张比例、非关键装饰"],
        ["05 动态渲染图", "姿态、场景与无人机展开效果", "动态光照、浅滩环境、飞行无人机与尾舱开启状态", "运动模糊、透视缩放、背景遮挡"],
    ]
    story.append(make_table(ref_rows, [29, 39, 60, 48], font_size=7.6, col_align=["LEFT"] * 4))
    story.append(Spacer(1, 2.4 * MM))
    story.append(callout(
        "冲突裁决规则（优先级从高到低）",
        "① 本说明书第 2、4、7 章数值与条款  →  ② 结构总图（四视图）  →  ③ 关键部件细节图  →  ④ 主渲染图 / 动态渲染图。"
        "若结构总图与数值表在个别尺寸上不一致，以数值表为准；若渲染图的部件数量与结构总图不一致，以结构总图与本文“硬性造型约束”为准。"
        "任何需要偏离本说明书的造型优化，必须在修订记录中登记并说明理由。",
        kind="warn"))
    story.append(Spacer(1, 1.4 * MM))
    story.append(P(
        "<b>参考图对齐方法：</b>在 Blender 中新建 <font name='MONO' size='7.8'>80_Reference</font> 集合，将结构总图拆分为侧视、顶视、前视、后视四张图板，"
        "按 1 BU = 1 m 缩放并对齐到 <font name='MONO' size='7.8'>REF_Side / REF_Top / REF_Front / REF_Rear</font> 四个图像空物体；"
        "侧视与顶视以车体长 7.000 m 为标尺，前视以车体宽 2.600 m 为标尺。参考图不透明度建议 35%，建模期间开启“前置/半透明”，"
        "完成后锁定并从渲染与导出中排除。", ST_BODY))

    # Plate 1
    fig_plate(
        story, "PLATE 01  /  STRUCTURAL GENERAL ARRANGEMENT",
        "图 1  ARK-9 结构总图（正交四视图）",
        IMG["blueprint"],
        "图 1  ARK-9「棱镜」结构总图：主侧视图、顶视图、前视图、后视图与 01–16 部位编号。",
        [
            "以主侧视图 + 顶视图为外形第一基准：车体长 7.00 m、炮口至车尾 11.30 m、车体高 2.10 m（不含桅杆）。",
            "行走机构必须清楚读出每侧 7 个负重轮、前置诱导轮、后置主动轮与 4 个托带轮；侧裙分 6 段，段间留 50 mm 缝。",
            "顶视图用于确认炮塔平面轮廓、尾舱宽度与炮塔座圈相对车体的位置：座圈中心 C=(0, -0.100, 1.450)，炮耳轴 G=(0, -0.850, 1.880)。",
            "编号 01–16 的完整名称、数量与建模操作见附录 A；图中标题与参数栏文字不属于车体几何，禁止建模为贴花。",
        ])


def sec2(story):
    add_section(story, "2", "02", "坐标基准、单位与尺寸控制")
    add_h2(story, "2.1", "2.1", "单位、坐标轴与原点")
    story.append(P(
        "全项目使用统一的世界坐标与单位系统。所有分总成、可动控制器、相机与导出文件必须遵循本节；"
        "任何导入的外部件在进入 <font name='MONO' size='7.8'>ARK9_MASTER</font> 前，必须先完成单位换算、缩放应用与坐标轴校正。"))
    unit_rows = [
        ["项目", "设定值", "执行说明"],
        ["Unit System / Scale", "Metric / 1.0", "1 Blender Unit（BU）= 1 m；禁止使用厘米或毫米作为场景单位。"],
        ["Length / Angle", "Meters / Degrees", "数值面板可显示毫米；输入与脚本统一用米和度。"],
        ["世界坐标轴", "-Y 前 · +X 右 · +Z 上", "右手坐标系；炮口指向 -Y；车体右侧为 +X，左侧为 -X。"],
        ["世界原点 O", "(0, 0, 0)", "位于车体长度中心的地面投影；Z=0 为地面，车体横向对称面为 X=0。"],
        ["根节点", "ARK9_ROOT", "位于 (0,0,0) 的 Empty；缩放 (1,1,1)、旋转 (0,0,0)，作为全车唯一顶层父级。"],
        ["标准视图", "Numpad 1 / 3 / 7", "前视（Numpad 1）正对车首；右视（Numpad 3）车头朝屏幕左；顶视（Numpad 7）俯视。"],
    ]
    story.append(make_table(unit_rows, [29, 34, 113], font_size=7.8, first_col_bold=True))
    story.append(Spacer(1, 2.2 * MM))
    story.append(callout(
        "左右侧定义（易错）",
        "本说明书的 L（Left）指车体自身左侧，即 -X 方向；R（Right）指车体自身右侧，即 +X 方向。"
        "因此驾驶舱左前座椅为 (-0.45, -2.45)、遥控武器站位于 +X 侧 (+0.62, +0.15)、综合桅杆位于 -X 侧 (-0.55, +0.55)。"
        "禁止按“屏幕左右”命名 L/R。",
        kind="info"))
    story.append(Spacer(1, 2.5 * MM))
    story.append(Paragraph("图 2  坐标基准与关键尺寸控制图（顶视 + 侧视）", ParagraphStyle(
        "diagtitle", fontName="YHB", fontSize=9.2, leading=12.5, textColor=C_NAVY, spaceAfter=2.5, keepWithNext=True)))
    story.append(DatumSchematic(CONTENT_W))
    story.append(Paragraph("图 2  坐标基准与关键尺寸控制图：顶视与侧视采用同一尺度；顶视图前向朝左，侧视图前向朝左。", ST_CAPTION))
    story.append(PageBreak())

    add_h2(story, "2.2", "2.2", "主尺寸与关键基准")
    story.append(P(
        "下表为强制尺寸表（D01–D20）。除注明外，Z 值均为相对地面 Z=0 的高度；Y 值以车体长度中心为 0，向前为负；X 值以纵向对称面为 0，向右为正。"
        "所有坐标单位为米。"))
    dims = [
        ["ID", "项目", "数值 / 坐标", "建模控制与说明"],
        ["D01", "车体长度", "7.000", "Y = -3.500 … +3.500；首尾极限含拖曳钩座之外的主车体。"],
        ["D02", "全长（炮向前）", "11.300", "Y = -7.800（炮口）… +3.500（车尾）；0° 射角、炮塔朝正前。"],
        ["D03", "车体宽度（运输限宽）", "2.600", "X = ±1.300；基础侧裙与上部车体不得超出。"],
        ["D04", "战斗全宽（外挂侧甲展开）", "3.600", "X = ±1.800；外挂重型侧甲板外表面，厚 0.050。"],
        ["D05", "全高（炮塔顶）", "2.100", "Z = +2.100；不含遥控武器站、舱盖把手与桅杆。"],
        ["D06", "桅杆升起全高", "3.400", "Z = +3.400；桅杆完全伸出 0.750 m 时传感器头顶面。"],
        ["D07", "桅杆收起全高", "2.650", "Z = +2.650；外观主渲染默认收起状态。"],
        ["D08", "离地间隙（名义）", "0.450", "车体腹甲最低面；主动悬挂可调范围 Z = 0.350 … 0.600。"],
        ["D09", "主甲板高度", "1.450", "车体顶甲板 Z = +1.450；也是炮塔座圈安装基准面。"],
        ["D10", "炮塔座圈中心 / 直径", "C=(0, -0.100, 1.450) / Ø1.900", "炮塔偏航旋转中心；座圈外径 1.900，内径 1.700。"],
        ["D11", "炮耳轴中心", "G=(0, -0.850, 1.880)", "主炮俯仰旋转中心；X=0，炮管轴线高度 Z=1.880。"],
        ["D12", "炮口端点", "(0, -7.800, 1.880)", "0° 射角、后坐归零状态；炮口制退器最前端。"],
        ["D13", "主炮身管全长 / 外露段", "7.700 / 6.250", "炮尾端面 Y=-0.100 至炮口；炮盾前 Y=-1.550 至炮口为外露段。"],
        ["D14", "炮塔本体包络", "2.250 × 3.700 × 0.650", "X=±1.125，Y=-1.550…+2.150，Z=1.450…2.100；不含外挂 APS。"],
        ["D15", "负重轮直径 / 轴心高度", "Ø0.620 / Z=0.360", "半径 0.310；左右中心面 X=±0.900。"],
        ["D16", "履带中心距 / 履带宽度", "1.800 / 0.635", "履带中心线 X=±0.900；外缘 X=±1.2175，内缘 X=±0.5825。"],
        ["D17", "负重轮纵向位置", "7 × 0.720 间距", "Y = -2.160, -1.440, -0.720, 0.000, +0.720, +1.440, +2.160。"],
        ["D18", "主动轮 / 诱导轮中心", "Y=+2.950 / -2.950，Z=0.560", "均位于 X=±0.900；节圆半径 0.294，外径 0.640。"],
        ["D19", "履带节距 / 节数", "0.152 / 74 ± 1 节每侧", "单侧履带中心线闭合长度约 11.25 m；左右对称。"],
        ["D20", "乘员舱净空基准", "X=±0.950，Y=-3.050…-1.450，Z=0.550…1.380", "内构集合使用；外壳不穿透此边界。"],
    ]
    story.append(make_table(dims, [10, 34, 54, 78], font_size=7.35, padding_v=1.95,
                            col_align=["CENTER", "LEFT", "LEFT", "LEFT"], first_col_bold=True))
    story.append(Spacer(1, 1.6 * MM))
    story.append(P(
        "<b>特别说明：</b>D04 的 3.600 m 战斗全宽通过 4 块外挂重型侧甲板实现，每块厚 0.050 m、外表面 X=±1.800，由 0.500 m 长的六角间隔柱与车体侧基座连接；"
        "运输状态可整组隐藏/拆除，此时整车保持 D03 的 2.600 m 限宽。基础侧裙分 6 段，不承担展宽功能，禁止把基础侧裙直接拉宽来凑 D04。", ST_SMALL))

    add_h2(story, "2.3", "2.3", "建模公差与检验")
    tol_rows = [
        ["控制对象", "允许偏差", "检验方法 / 说明"],
        ["主包络尺寸（D01–D07）", "±0.020 m", "Blender 包围盒 / MeasureIt；交付前导出 manifest 自动核对。"],
        ["关键装配与运动副（D10–D12、D15–D18）", "±0.005 m", "游标测量 + 控制点坐标核对；旋转中心必须落在空物体原点。"],
        ["外挂模块与面板拼缝", "4–8 mm（名义 6 mm）", "装甲分块缝 10–12 mm；基础侧裙段间 50 mm ± 5 mm。"],
        ["倒角尺寸", "主边 4–8 mm；次边 2–4 mm；微边 1–2 mm", "倒角宽度必须大于零；禁止出现剃刀边（贴花面除外）。"],
        ["螺栓 / 圆孔等局部特征", "±1 mm", "外观 LOD0 使用实例化螺栓；LOD1 用贴图/法线替代。"],
        ["对称面偏差", "≤ 1 mm", "以 X=0 镜像；如发现非对称，必须为功能性非对称并登记。"],
        ["穿插与漏光", "无可见穿插 / 漏光", "在 0.5 m 近景下检查；装配缝隙允许 ≤ 0.5 mm 的结构暗缝。"],
        ["法线与面朝向", "0 个反向面 / 0 个重叠共面", "Face Orientation 检查；相邻共面贴花沿法线偏移 0.5 mm。"],
    ]
    story.append(make_table(tol_rows, [52, 50, 74], font_size=7.7, first_col_bold=True))
    story.append(Spacer(1, 2 * MM))
    story.append(P(
        "<b>默认公差：</b>未在表中列出的线性尺寸按 ±0.010 m 执行；角度按 ±0.5° 执行；圆角/倒角按 ±0.5 mm 执行。"
        "超出公差但有利于轮廓还原的改动，需要先更新本说明书或发起偏差记录，不得在模型中静默修改。", ST_SMALL))


def sec3(story):
    add_section(story, "3", "03", "场景组织、命名与父级结构")
    add_h2(story, "3.1", "3.1", "集合（Collection）结构")
    story.append(P(
        "主文件以 <font name='MONO' size='7.8'>ARK9_MASTER</font> 集合为唯一顶层组织单位，内部按系统拆分为下列子集合。"
        "集合必须平铺于 Master 之下，不得出现无归属对象；每个网格对象必须且只能位于一个功能集合中。"))
    coll_rows = [
        ["集合名", "内容", "渲染/导出规则"],
        ["00_CTRL", "全部控制器、空物体、驱动属性；不含可见网格。", "随主文件导出；辅助显示用。", ],
        ["10_Hull", "车体、首上/顶部装甲、侧裙、灯具、拖钩、外挂侧甲。", "LOD0 导出；对称件左右共用网格。", ],
        ["20_RunningGear_L / 21_RunningGear_R", "负重轮、主动轮、诱导轮、托带轮、悬挂臂、履带（左侧为 -X）。", "按侧分集合；右组由左组镜像生成。", ],
        ["30_Turret", "炮塔壳体、楔形装甲、尾舱外壳、顶盖、编号与附件。", "不包含主炮与 RCWS 的可动部件。", ],
        ["31_MainGun", "炮盾、后坐护套、炮管、抽烟装置、加强箍、炮口制退器、炮尾。", "挂在 RIG_Gun_Pitch 下；后坐滑块单独分组。", ],
        ["32_RCWS", "30 mm 遥控武器站底座、摇架、供弹箱、炮管。", "挂在 RIG_RCWS_* 下。", ],
        ["33_SensorMast", "综合桅杆底座、伸缩筒、传感器头、光学窗口。", "挂在 RIG_Mast_Lift 下。", ],
        ["34_APS_Smoke", "4 面相控阵、左右 4 联拦截弹、12 管烟幕/诱饵、告警窗口。", "可动盖板单独命名；外壳固定在炮塔。", ],
        ["35_DroneBay", "无人机巢壳体、6 个发射筒（D01–D06）、舱盖与锁扣、折叠无人机占位。", "折叠无人机仅 LOD0 保留外形；内构简化。", ],
        ["40_Interior", "乘员舱、3 座椅、全景屏、自动装弹机、动力舱、冷却与氢瓶。", "默认视口/渲染关闭；不计入外观 LOD0 预算。", ],
        ["50_Drones_Action", "动态图中起飞的 2 架展开无人机及旋翼。", "仅动作/渲染使用，不进入外观导出。", ],
        ["80_Reference", "四视图参考图空物体与对齐标尺。", "视口/渲染关闭；导出排除。", ],
        ["90_Cameras_Lights", "全部相机、区域光、太阳光、背景板与地面。", "不进入 GLB/FBX；.blend 内保留。", ],
        ["99_Export_Temp", "导出前临时对象（应用修改器副本、碰撞代理等）。", "交付时必须为空。", ],
    ]
    story.append(make_table(coll_rows, [42, 84, 50], font_size=7.6, first_col_bold=True))

    add_h2(story, "3.2", "3.2", "对象命名规范")
    story.append(P(
        "命名必须语义清晰、可检索、可脚本校验。所有正式对象、材质、贴图、控制器与相机必须以下列前缀开头，禁止保留 Blender 默认名称"
        "（Cube、Sphere、Plane、Empty、Object 等）或无意产生的 .001 后缀。"))
    name_rows = [
        ["类别", "命名格式", "示例"],
        ["网格对象", "ARK9_<SYS>_<Part>[_<L|R>][_<NN>]", "ARK9_TUR_ArmorCheek_L_01；ARK9_RUN_RoadWheel_R_04"],
        ["静态总成根", "ARK9_<SYS>_Root[_<L|R>]", "ARK9_HUL_Root；ARK9_GUN_Root；ARK9_RUN_Root_L"],
        ["可动控制器", "RIG_<Name>[_<Side>][_<NN>]", "RIG_Turret_Yaw；RIG_Gun_Pitch；RIG_Wheel_L_01"],
        ["自定义属性", "prop_<name>", "prop_gun_pitch；prop_recoil；prop_mast_ext"],
        ["材质", "M_ARK9_<Family>_<Name>", "M_ARK9_Armor_CeramicWhite；M_ARK9_Metal_Gunmetal"],
        ["贴图文件", "T_ARK9_<Mat>_<Map>_<Res>.<ext>", "T_ARK9_Armor_N_4K.png；T_ARK9_Armor_ORM_4K.png"],
        ["参考图 / 相机 / 灯光", "REF_ / CAM_ / LGT_ + 语义名", "REF_Side；CAM_Hero_3Q；LGT_Key_Area"],
    ]
    story.append(make_table(name_rows, [30, 58, 88], font_size=7.6, first_col_bold=True))
    story.append(Spacer(1, 1.5 * MM))
    story.append(P(
        "<b>系统代码（SYS）：</b>HUL 车体 · ARM 装甲 · RUN 行走 · TRK 履带 · TUR 炮塔 · GUN 主炮 · RCW 遥控武器站 · "
        "MST 桅杆 · APS 主动防护 · SMK 烟幕 · DRB 无人机舱 · INT 内构 · CTR 控制器 · REF 参考 · CAM 相机 · LGT 灯光。"
        "侧别代码 L 固定表示 -X 左侧，R 固定表示 +X 右侧；序号统一使用两位数字（01–99）。", ST_SMALL))
    story.append(code_box(
        "Regex (objects):   ^ARK9_[A-Z]{3,4}_[A-Za-z0-9]+(?:_[LR])?(?:_\\d{2})?$\n"
        "Regex (controls):  ^(RIG|CTRL)_[A-Za-z0-9]+(?:_[LR])?(?:_\\d{2})?$\n"
        "Regex (materials): ^M_ARK9_[A-Za-z0-9]+_[A-Za-z0-9]+$\n"
        "Regex (textures):  ^T_ARK9_[A-Za-z0-9]+_(BC|N|ORM|E|AO)_(1K|2K|4K)\\.(png|jpg|exr)$",
        width_mm=176))

    add_h2(story, "3.3", "3.3", "父级、原点与旋转中心")
    story.append(P(
        "父级结构必须保证“旋转/移动控制器时，所有从属零件同步运动且不产生非预期偏移”。所有刚性网格在父级绑定前必须应用缩放为 (1,1,1)、"
        "旋转为 (0,0,0)（可动件的局部轴除外），再将其原点（Origin）移动到逻辑旋转中心。禁止使用负缩放；镜像优先使用 Mirror 修改器或带法线修正的镜像网格。"))
    tree = (
        "ARK9_ROOT  (0, 0, 0)\n"
        "|-- ARK9_HUL_Root\n"
        "|   |-- ARK9_HUL_Shell / Armor / SideSkirt / SideArmor / Lights / Hatches\n"
        "|   `-- ARK9_CTR_Hull_*  (static helper empties)\n"
        "|-- ARK9_RUN_Root_L   &   ARK9_RUN_Root_R\n"
        "|   |-- RIG_Wheel_<L|R>_01..07        pivot = hub center\n"
        "|   |-- RIG_Idler_<L|R>               pivot = (x, -2.950, 0.560)\n"
        "|   |-- RIG_Sprocket_<L|R>            pivot = (x, +2.950, 0.560)\n"
        "|   |-- RIG_ReturnRoller_<L|R>_01..04 pivot = (x, Y, 0.700)\n"
        "|   `-- ARK9_TRK_Root_<L|R>           Geometry Nodes track (74 links)\n"
        "`-- RIG_Turret_Yaw                   pivot = (0, -0.100, 1.450)\n"
        "    |-- ARK9_TUR_Root  (shell / armor / bustle / hatch)\n"
        "    |-- RIG_Gun_Pitch                 pivot = (0, -0.850, 1.880)\n"
        "    |   `-- ARK9_GUN_Root  ->  RIG_Gun_Recoil  ->  barrel group\n"
        "    |-- RIG_RCWS_Yaw                  pivot = (+0.620, +0.150, 2.100)\n"
        "    |   `-- RIG_RCWS_Pitch            pivot = (+0.620, +0.150, 2.280)\n"
        "    |-- RIG_Mast_Lift                 pivot = (-0.550, +0.550, 2.100)\n"
        "    |-- RIG_Bustle_Hatch              hinge = (0, +1.750, 2.060)\n"
        "    `-- RIG_Drone_D01..D06_Slide      pivot = cell axis, local Z\n"
        "[separate] 40_Interior : ARK9_INT_Root -> seats / carousel / powerpack / cooling"
    )
    story.append(code_box(tree, width_mm=176))
    story.append(Spacer(1, 2 * MM))
    pivot_rows = [
        ["部位 / 对象", "原点（Origin）位置", "局部轴 / 父级要求"],
        ["炮塔总成", "座圈中心 (0, -0.100, 1.450)", "Z 轴为偏航轴；全部炮塔子件挂在 RIG_Turret_Yaw 下。"],
        ["主炮俯仰组", "炮耳轴 (0, -0.850, 1.880)", "沿 X 轴俯仰；主炮局部 -Y 指向炮口。"],
        ["后坐滑块组", "耳轴后侧基准面；局部 +Y 为后坐方向", "仅炮管、抽烟装置、加强箍、制退器随滑块运动；护套/炮盾固定。"],
        ["遥控武器站", "基座中心 (+0.620, +0.150, 2.100)", "偏航轴 Z；俯仰轴在摇架耳轴 (+0.620, +0.150, 2.280)。"],
        ["综合桅杆", "基座中心 (-0.550, +0.550, 2.100)", "沿局部 Z 平移 0–0.750 m；传感器头正面朝 -Y。"],
        ["尾舱盖", "铰链轴心 (0, +1.750, 2.060)", "绕 X 轴向后上方开启 0–95°。"],
        ["负重轮 / 主动轮 / 诱导轮 / 托带轮", "各自轮毂中心", "旋转轴为局部 X；沿 Y 位置严格按 D17、D18。"],
        ["侧甲板 / 模块装甲", "安装面中心或上缘铰链", "以模块中心为原点便于整体拆换；不得用世界原点。"],
    ]
    story.append(make_table(pivot_rows, [42, 58, 76], font_size=7.6, first_col_bold=True))
    story.append(Spacer(1, 1.5 * MM))
    story.append(P(
        "<b>链接数据规则：</b>M8/M12 螺栓、履带板、同侧 7 个负重轮、左右对称的通用结构件应使用链接复制（Alt+D）共享网格数据；"
        "带独立贴花、编号或磨损差异的零件使用独立数据。链接对象在导出 LOD1/LOD2 前统一 Realize/Apply，确保导出文件不携带未解析实例。", ST_SMALL))


def sec4(story):
    add_section(story, "4", "04", "分总成建模规格")
    story.append(P(
        "本章按总成给出可直接落模的尺寸、数量、分块与建模顺序。除注明外，所有尺寸为米；建议先完成 4.1–4.3 的一级体块并锁定轮廓，"
        "再进入 4.4–4.7 的二级细节与表面处理。任何细节不得改变第 2 章主包络。"))

    # 4.1
    add_h2(story, "4.1", "4.1", "车体与装甲模块")
    story.append(P(
        "车体为全焊接承载结构，平面呈矩形、侧面呈前倾楔形。纵向划分为前乘员舱（0–2.2 m）、中战斗舱（2.2–4.6 m）与后动力舱（4.6–7.0 m）。"
        "上装采用“低矮车体 + 两侧翼子板”布局：中央下车体宽 1.20 m，两侧翼子板外缘达 X=±1.300，履带位于翼子板下方。"))
    hull_rows = [
        ["区域 / 部件", "范围或尺寸", "建模要求"],
        ["前乘员舱（装甲堡垒）", "X=±0.950；Y=-3.050…-1.450；Z=0.550…1.380", "内构用；外壳顶部设 2 个低矮检修/逃生舱盖：左前 0.62 m 方形（Z 向凸起 0.030），中后 Ø0.58 m 圆形。"],
        ["中战斗舱 / 座圈区", "座圈中心 (0,-0.100,1.450)；座圈 Ø1.900", "顶甲板在 Z=1.450；座圈护圈高 0.040、外径 1.900，内圈留 5 mm 阴影缝。"],
        ["后动力舱", "X=±0.950；Y=+1.150…+3.350；Z=0.550…1.400", "顶部设 2 组散热百叶格栅（各 0.82×0.62 m，9 片叶片，叶片 25° 倾斜）；尾部设 1.80×0.38 m 主散热格栅。"],
        ["首上复合装甲", "2 块，单块宽 1.150、厚 0.160；倾角约 78°", "沿 X=0 分缝 10 mm；周边 18 颗 M12 螺栓；外形随首上斜面 (-3.50,0.76) → (-2.15,1.45)。"],
        ["侧翼子板 / 侧基座", "上表面 Z=1.450；外侧 X=±1.300；下缘 Z≈0.950", "翼子板前段向下收窄形成前轮眉；不得与履带外缘（X=±1.2175）穿插，保留 ≥ 20 mm 间隙。"],
        ["基础侧裙（6 段/侧）", "每段长 1.100、高 0.600；Z=0.550…1.150；段中心 Y=-2.900 / -1.750 / -0.600 / +0.550 / +1.700 / +2.850", "前 2 段厚 0.090、后 4 段厚 0.060；段间 50 mm 缝；基座位于 X=±1.275 内，不得超出 X=±1.300。"],
        ["外挂重型侧甲板（4 块/侧）", "单块约 1.20×0.56×0.050；外表面 X=±1.800", "与车体间隔 0.500 m，用 6 根 Ø0.045 m 六角间隔柱连接；运输状态可整组隐藏。"],
        ["车首灯带", "2 组，0.420×0.035×0.025", "位置 (±1.050, -2.950, 1.160)，沿轮眉方向内收 10°；冰蓝发光，外罩深色透明。"]
    ]
    # fix missing comma tuple by reconstructing properly below
    hull_rows = [
        ["区域 / 部件", "范围或尺寸", "建模要求"],
        ["前乘员舱（装甲堡垒）", "X=±0.950；Y=-3.050…-1.450；Z=0.550…1.380", "内构用；外壳顶部设 2 个低矮检修/逃生舱盖：左前 0.62 m 方形（Z 向凸起 0.030），中后 Ø0.58 m 圆形。"],
        ["中战斗舱 / 座圈区", "座圈中心 (0,-0.100,1.450)；座圈 Ø1.900", "顶甲板在 Z=1.450；座圈护圈高 0.040、外径 1.900，内圈留 5 mm 阴影缝。"],
        ["后动力舱", "X=±0.950；Y=+1.150…+3.350；Z=0.550…1.400", "顶部设 2 组散热百叶格栅（各 0.82×0.62 m，9 片叶片，叶片 25° 倾斜）；尾部设 1.80×0.38 m 主散热格栅。"],
        ["首上复合装甲", "2 块，单块宽 1.150、厚 0.160；倾角约 78°", "沿 X=0 分缝 10 mm；周边 18 颗 M12 螺栓；外形随首上斜面 (-3.50,0.76) → (-2.15,1.45)。"],
        ["侧翼子板 / 侧基座", "上表面 Z=1.450；外侧 X=±1.300；下缘 Z≈0.950", "翼子板前段向下收窄形成前轮眉；不得与履带外缘（X=±1.2175）穿插，保留 ≥ 20 mm 间隙。"],
        ["基础侧裙（6 段/侧）", "每段长 1.100、高 0.600；Z=0.550…1.150；段中心 Y=-2.900 / -1.750 / -0.600 / +0.550 / +1.700 / +2.850", "前 2 段厚 0.090、后 4 段厚 0.060；段间 50 mm 缝；基座位于 X=±1.275 内，不得超出 X=±1.300。"],
        ["外挂重型侧甲板（4 块/侧）", "单块约 1.20×0.56×0.050；外表面 X=±1.800", "与车体间隔 0.500 m，用 6 根 Ø0.045 m 六角间隔柱连接；运输状态可整组隐藏。"],
        ["车首灯带", "2 组，0.420×0.035×0.025", "位置 (±1.050, -2.950, 1.160)，沿轮眉方向内收 10°；冰蓝发光，外罩深色透明。"],
    ]
    story.append(make_table(hull_rows, [37, 55, 84], font_size=7.45, first_col_bold=True))
    story.append(Spacer(1, 1.8 * MM))
    add_h3(story, "侧面轮廓控制点（Y, Z）")
    story.append(P(
        "主侧视轮廓以 8 个控制点锁定（从车首上缘顺时针）：A(-3.500, 0.760) → B(-2.150, 1.450) → C(+1.050, 1.450) → D(+3.500, 1.320) → "
        "E(+3.450, 0.920) → F(+2.600, 0.450) → G(-2.600, 0.450) → H(-3.400, 0.620) → 回到 A。控制点之间为直线或大半径过渡；"
        "A–B 为首上楔形主斜面，必须保持大平面干净，不得在首上主斜面布置随机凸起；所有舱盖、装甲块与螺栓沿该轮廓装配。"))
    story.append(B("<b>首上斜面：</b>从 A(-3.500, 0.760) 至 B(-2.150, 1.450)，水平投影 1.350、垂直升高 0.690；复合装甲块覆盖其上，前缘距 A 点 0.080 m。"))
    story.append(B("<b>顶甲板：</b>B→C 段 Z=1.450 水平；中段被炮塔座圈占据；C→D 段为动力舱甲板，略向下倾 0.130 m，不得做成完全水平。"))
    story.append(B("<b>车尾与腹甲：</b>D→E 段为尾板；E→F 为后下斜甲；F→G 为 Z=0.450 的平腹甲；G→H→A 为首下折线，H 点处为拖曳钩安装区。"))
    story.append(B("<b>分块与分缝：</b>所有面板分缝必须对齐装甲模块边界或舱盖轮廓，缝宽 6 mm、深 2 mm；禁止在无结构理由处切随机线条。"))
    story.append(B("<b>拖曳与系固：</b>车首 2 个、车尾 2 个拖曳钩（开口 Ø0.090、深 0.070）；翼子板两侧各 4 个系固环；位置左右对称。"))
    story.append(Spacer(1, 1.2 * MM))
    story.append(P(
        "<b>建模顺序：</b>① 先以 8 个控制点建出侧面封闭轮廓并挤出下部车体与翼子板；② 切出轮舱/履带通道（内侧 X=±0.583、外侧 X=±1.218）；"
        "③ 切出首上装甲安装面与顶甲板座圈区域；④ 布置装甲块、舱盖、格栅、灯带与拖钩；⑤ 最后进行倒角、法线与材质分配。", ST_SMALL))

    # 4.2
    add_h2(story, "4.2", "4.2", "行走机构与履带")
    story.append(P(
        "行走机构是侧面识别度最高的部分：每侧 7 个负重轮、前置诱导轮、后置主动轮与 4 个托带轮。所有轮系轴线均平行于 X 轴，"
        "左右轮心以 X=±0.900 对称。建议先建左侧完整组件（-X），确认无误后镜像生成右侧，避免逐件手工复制造成偏差。"))
    run_rows = [
        ["部件", "数量", "尺寸 / 坐标", "建模要点"],
        ["负重轮 Road Wheel", "7 / 侧（共 14）", "Ø0.620；宽 0.560；中心 X=±0.900，Z=0.360；Y=-2.160 起步长 0.720 均布", "双轮缘结构，中间留 0.050 凹槽；外圈橡胶胎厚 0.060；轮毂盖 Ø0.150、8 颗 M10 螺栓。"],
        ["主动轮 Sprocket", "1 / 侧（后置）", "中心 (±0.900, +2.950, 0.560)；12 齿；节圆 Ø0.588，外径 0.640，宽 0.580", "齿形必须与履带节距 0.152 匹配；外侧终传动轮毂 Ø0.280；可旋转测试。"],
        ["诱导轮 Idler", "1 / 侧（前置）", "中心 (±0.900, -2.950, 0.560)；Ø0.600；宽 0.540", "6 个减重孔；轮缘与履带内侧接触；张紧器隐藏在首下装甲内侧。"],
        ["托带轮 Return Roller", "4 / 侧（共 8）", "Ø0.180；宽 0.380；Y=-1.800、-0.600、+0.600、+1.800；Z=0.700", "位于履带上段内侧；带小型橡胶轮缘，LOD1 可减为 8 边圆柱。"],
        ["悬挂臂 + 减震作动器", "7 / 侧", "摆臂枢轴 (±0.580, Yw+0.200, 0.520)；作动器 Ø0.085，行程 0.300", "作动器位于轮后上方、侧裙遮挡内；外观仅露出下摆臂；每个轮组独立绑至 RIG_Susp_Carrier。"],
        ["履带 Track", "74 ± 1 节 / 侧", "节距 0.152；宽 0.635；厚 0.046；闭环中心线长度约 11.25 m", "橡胶-金属复合；每节板 2 块橡胶垫、1 个内侧导向齿；后侧主动轮啮合处做轻微贴合。"],
    ]
    story.append(make_table(run_rows, [34, 22, 57, 63], font_size=7.35, first_col_bold=True))
    story.append(Spacer(1, 1.6 * MM))
    story.append(callout(
        "履带建模方法（Blender 4.2+）",
        "① 以 Y-Z 平面绘制闭合履带中心线曲线，取点贴合 7 个负重轮下缘、前后主动/诱导轮外缘及上段托带轮；"
        "② 创建单节履带板集合 TRK_Link（约 200–350 tris，LOD0），含橡胶垫与导向齿；"
        "③ 用 Geometry Nodes：Curve to Points（Count=74，Length 模式）→ Instance on Points（TRK_Link）→ Align Rotation to Vector（切线）→ Realize Instances；"
        "④ 微调 Count 使首尾闭合、无重叠缝隙；⑤ 导出前 Realize，LOD0 必须显示 74 节完整履带（链接实例可共享网格数据），LOD1 将履带简化为 1 条连续带 + 法线贴图。",
        kind="info"))
    story.append(Spacer(1, 1.6 * MM))
    story.append(P(
        "<b>接地与滚转关系：</b>负重轮半径 0.310、履带板厚 0.046，轮心 Z=0.360 时履带下缘恰好位于 Z≈0.004（贴地）；"
        "主动轮/诱导轮中心抬高至 Z=0.560，使履带上段从前端上扬并经过 4 个托带轮。履带最前端 Y≈-3.250、最后端 Y≈+3.250，"
        "均在车体 Y=±3.500 包络内，距车首/车尾各留约 0.250 m。左右履带外缘 X=±1.2175，距翼子板外缘 X=±1.300 留 0.0825 m 间隙。", ST_SMALL))
    story.append(P(
        "<b>对称与实例化：</b>先建 <font name='MONO' size='7.8'>20_RunningGear_L</font>（-X），完成轮系与履带后，以 X=0 为镜面复制为 "
        "<font name='MONO' size='7.8'>21_RunningGear_R</font>（+X）；镜像后统一翻转法线并修正文字/贴花方向（若使用非对称贴花）。"
        "7 个负重轮共享同一网格数据，主动轮与诱导轮各自独立数据；材质与螺栓可实例化。", ST_SMALL))
    story.append(Paragraph("表 4-2a  负重轮与轮系纵向位置校核", ParagraphStyle(
        "t42", fontName="YHB", fontSize=8.0, leading=11, textColor=C_NAVY, spaceBefore=4, spaceAfter=2, keepWithNext=True)))
    pos_rows = [
        ["序号", "01", "02", "03", "04", "05", "06", "07", "诱导轮", "主动轮"],
        ["Y 坐标", "-2.160", "-1.440", "-0.720", "0.000", "+0.720", "+1.440", "+2.160", "-2.950", "+2.950"],
        ["Z 坐标", "0.360", "0.360", "0.360", "0.360", "0.360", "0.360", "0.360", "0.560", "0.560"],
    ]
    story.append(make_table(pos_rows, [20] + [16] * 7 + [20, 20], header=True, font_size=7.2,
                            col_align=["LEFT"] + ["CENTER"] * 9, header_align=["LEFT"] + ["CENTER"] * 9,
                            first_col_bold=True, zebra=False, padding_h=2.5))

    # 4.3
    add_h2(story, "4.3", "4.3", "无人炮塔与 140 mm 主炮")
    story.append(P(
        "炮塔为无人化、低矮扁平箭头形结构，座圈中心 C=(0, -0.100, 1.450)，炮塔顶面 Z=2.100。炮塔外轮廓由正面楔形装甲、两侧肩部与尾舱组成；"
        "前端最前点 Y=-1.550，尾舱后端 Y=+2.150，最大宽度 X=±1.125（不含外挂 APS 发射器），尾舱段宽 X=±0.950。炮塔与车体之间留 6–8 mm 旋转阴影缝。"))
    tur_rows = [
        ["分区", "尺寸 / 范围", "细节要求"],
        ["炮塔基体", "X=±1.125；Y=-1.550…+2.150；Z=1.450…2.100", "底部开口与座圈匹配；内壁厚度 0.060；前部留炮盾摆动腔，摆动包络 ±20° 不穿插。"],
        ["座圈护圈", "Ø1.900 × 高 0.040；顶部 Z=1.490", "外露金属环；沿圆周均布 24 颗 M12 螺栓；与车体顶甲板留 5 mm 阴影缝。"],
        ["正面楔形装甲（左右）", "单块约 0.95×0.85×0.22；对称布置", "前倾 20°–30°，尖端朝前；两块在 X=0 留 10 mm 缝；每块 12 颗沉头螺栓。"],
        ["炮塔肩部/侧面", "X=±1.125；Y=-0.300…+0.850", "大平面保持干净；在 X=±1.128 贴橙色识别条（150×28 mm，见 4.7）。"],
        ["炮塔顶甲板", "Z=2.100；顶面面板分缝 6 mm", "预留桅杆座 (−0.550, +0.550)、RCWS 座 (+0.620, +0.150) 与 AESA 四个安装角。"],
        ["尾舱", "X=±0.950；Y=+0.850…+2.150；Z=1.560…2.100", "与炮塔基体一体建模，但尾舱顶部/尾部面板单独分块；详见 4.4。"],
    ]
    story.append(make_table(tur_rows, [36, 59, 81], font_size=7.4, first_col_bold=True))
    story.append(Spacer(1, 1.5 * MM))
    story.append(Paragraph("140 mm L/55 主炮分段规格（轴线 X=0，0° 射角 Z=1.880）", ParagraphStyle(
        "t43", fontName="YHB", fontSize=8.0, leading=11, textColor=C_NAVY, spaceBefore=3, spaceAfter=2, keepWithNext=True)))
    gun_rows = [
        ["段号", "部件", "Y 范围（m）", "外径 / 截面", "建模要点"],
        ["G1", "炮尾 / 炮闩", "-0.550 … -0.100", "约 0.340 宽 × 0.360 高", "位于炮塔内部；后坐时整体向 +Y 移动 0.320；LOD0 在外观不可见时可简化。"],
        ["G2", "炮盾 / 后坐护套", "-2.350 … -1.500", "Ø0.300，长 0.850", "固定不随炮管后坐；表面 4 条纵向加强筋；与炮塔前开口留 8 mm 摆动缝。"],
        ["G3", "炮管身管 + 热护套", "-7.380 … -1.500", "Ø0.190 → Ø0.165 渐缩", "长 5.880；沿身管均匀布置 8 道 2 mm 环向分缝；表面哑光枪灰。"],
        ["G4", "抽烟装置", "中心 Y=-4.150，长 0.480", "最大 Ø0.260", "同轴偏心鼓包；前后各 1 道 3 mm 分缝；与身管平滑过渡。"],
        ["G5", "加强箍（2 道）", "Y=-3.050 与 -5.450，宽 0.070", "Ø0.215", "倒角 3 mm；每道 6 颗 M8 螺栓；颜色比身管略深。"],
        ["G6", "炮口制退器", "-7.800 … -7.380", "长 0.420，最大 Ø0.340", "三室结构，两侧开 2 组侧窗；12 颗 M8 螺栓；最前端为 D02 控制点 Y=-7.800。"],
    ]
    story.append(make_table(gun_rows, [10, 30, 34, 34, 68], font_size=7.3, first_col_bold=True,
                            col_align=["CENTER", "LEFT", "LEFT", "LEFT", "LEFT"]))
    story.append(Spacer(1, 1.5 * MM))
    story.append(B("<b>轴线圈检查：</b>炮尾端面中心、耳轴中心 G、抽烟装置中心与炮口中心必须在同一条 Y 轴线上（X=0, Z=1.880，0° 射角）；"
                   "任意截面中心横向偏差 ≤ 2 mm，否则俯仰时会与炮盾发生刮擦。"))
    story.append(B("<b>后坐滑块分组：</b>把 G3 + G4 + G5 + G6 归入 <font name='MONO' size='7.8'>RIG_Gun_Recoil</font> 子级；G1 炮尾可一并随动；G2 炮盾/护套保持在 <font name='MONO' size='7.8'>ARK9_GUN_Root</font>。"))
    story.append(B("<b>与炮塔间隙：</b>炮管在 0° 射角时，炮盾上/下缘与炮塔开口各留 ≥ 8 mm；俯仰至 +20° 与 -10° 时仍不得穿插，必要时在炮塔开口内壁做 5 mm 避让倒角。"))
    story.append(B("<b>表面清洁度：</b>主炮为视觉焦点，身管表面只保留热护套环缝、抽烟装置与加强箍；禁止在炮管上堆叠无关线缆或外挂箱体。"))
    story.append(Spacer(1, 1.2 * MM))
    table_title(story, "表 4-3a  炮塔—主炮—车体装配间隙检查")
    chk_rows = [
        ["检查界面", "名义数值 / 状态", "检查条件", "通过标准"],
        ["炮塔基体 / 车体顶甲板", "座圈底 Z=1.450；护圈高 0.040；周边阴影缝 6–8 mm", "偏航 0° / 90° / 180° / 270°", "无穿插、无漏光；护圈与顶甲板不共面闪烁。"],
        ["炮盾 / 炮塔前开口", "开口约 0.520 宽 × 0.440 高；周边间隙 8 mm", "俯仰 -10° / 0° / +20°", "炮盾在开口内自由摆动，边缘不切入炮塔装甲。"],
        ["尾舱 / 车体后甲板", "尾舱底 Z=1.560；车体顶甲板 Z=1.450；间隙 0.110 m", "偏航 360° 连续", "尾舱悬于后甲板上方，不与散热格栅/顶部舱盖干涉。"],
        ["主炮 / 车首 / 地面", "0° 炮口 (0,-7.800,1.880)；-10° 炮口高度约 0.67 m", "俯仰 -10° / 0° / +20°", "炮口不触地，炮管在首上斜面前方无遮挡。"],
        ["RCWS / 桅杆 / 尾舱盖", "RCWS 基座 (+0.620,+0.150)；桅杆 (-0.550,+0.550)；最小净距 ≥ 0.050 m", "RCWS 偏航 ±170°、俯仰 -15°…+70°", "任意组合姿态不与桅杆、舱盖干涉。"],
    ]
    story.append(make_table(chk_rows, [34, 59, 40, 43], font_size=7.25, first_col_bold=True))
    story.append(Spacer(1, 1.8 * MM))
    story.append(callout(
        "4.3 建模顺序（建议严格执行，避免返工）",
        "① 以座圈中心 C=(0,-0.100,1.450) 建立炮塔平面与顶/底基准，先锁定最大宽度 X=±1.125、前端 Y=-1.550 与尾舱后端 Y=+2.150；"
        "② 切出前部炮盾摆动腔与尾舱顶面 0.040 m 台阶，再布置左右楔形装甲与座圈护圈；"
        "③ 在炮耳轴 G=(0,-0.850,1.880) 建立主炮轴线，按 G1–G6 分段完成炮管、抽烟装置、加强箍与炮口制退器；"
        "④ 将 G3–G6 归入 RIG_Gun_Recoil，先测试后坐 0.320 m 与 -10°…+20° 俯仰，再继续细化表面倒角；"
        "⑤ 最后布置顶部舱盖、AESA 基座、APS 与 RCWS/桅杆安装孔，复核 360° 偏航与炮塔—尾舱—后甲板间隙。",
        kind="info"))

    # Plate 2
    fig_plate(
        story, "PLATE 02  /  KEY COMPONENT DETAILS",
        "图 3  ARK-9 关键部件细节图（四分区）",
        IMG["detail"],
        "图 3  关键部件细节图：A 炮塔与主炮；B 行走与悬挂；C 无人机舱与桅杆；D 乘员舱与装甲分层样块。",
        [
            "A 区：核对主炮分段直径比例、炮塔楔形装甲切面、顶部舱盖与炮盾开口；主炮分段建模以表 4-3 的 Y 范围为准。",
            "B 区：核对 7 个负重轮、后置主动轮、前置诱导轮、4 个托带轮与分段侧裙；悬挂摆臂在侧裙遮挡内，可只做可见下臂。",
            "C 区：核对尾舱 6 联发射筒（2×3）、舱盖铰链、升降桅杆与 30 mm 遥控武器站；尾舱顶面与炮塔顶面的高差为 0.040 m（Z=2.060 对 2.100）。",
            "D 区：乘员舱 2+1 布局与装甲分层样块仅用于内构/剖视表达，不建入外观 LOD0；装甲分层为示意，不作为实际贴图。",
        ])

    # 4.4
    story.append(PageBreak())
    add_h2(story, "4.4", "4.4", "尾舱、无人机巢与快换模块")
    story.append(P(
        "炮塔尾舱是 ARK-9 的核心识别特征之一，集成 6 联无人机巢、两侧弹药隔舱、尾部百叶格栅与快换起吊接口。尾舱顶面 Z=2.060（略低于炮塔顶 2.100），"
        "底面 Z=1.560，后端面 Y=+2.150；两侧弹药/格栅外罩外表面 X=±0.950。"))
    bustle_rows = [
        ["部件", "尺寸 / 位置", "建模要点"],
        ["尾舱壳体", "X=±0.950；Y=+0.850…+2.150；Z=1.560…2.060", "顶面与炮塔顶之间做 0.040 m 台阶；尾端面略向后倾 3°；外表面分 4 块面板，缝宽 6 mm。"],
        ["无人机巢模块", "X=-0.420…+0.420；Y=+1.150…+1.750；Z=1.560…2.060", "内嵌 6 个发射筒，2 排 × 3 列；模块四周留 4 mm 安装缝；四角各 1 颗 M10 快锁螺栓。"],
        ["发射筒 D01–D06", "内径 Ø0.220；深 0.520；X=-0.280 / 0 / +0.280；Y=+1.320 / +1.580", "孔口 10 mm 倒角；筒口齐平 Z=2.060；编号定义：D01–D03 为前/第一排（Y=+1.320），D04–D06 为第二排（Y=+1.580），每排均按 X=-0.280 → 0 → +0.280 从左到右编号。"],
        ["尾舱盖", "覆盖无人机巢，约 0.90×0.66×0.040", "铰链轴心 (0, +1.750, 2.060)，向车尾上方开启 0–95°；外表面与尾舱顶面齐平，留 6 mm 轮廓缝；表面贴 20 mm 宽橙色警示带。"],
        ["弹药隔舱（左 / 右）", "X=±0.460…±0.920；Y=+1.100…+2.050；Z=1.570…2.020", "外观只做外罩与顶部泄压板（左/右各 1 块，四周 6 mm 缝）；内构集合中放置 33 发弹架（示意排布 3×5 + 3×6）。"],
        ["尾部百叶格栅", "宽 1.400 × 高 0.300；位于 Y=+2.156；Z=1.650…1.950", "2 行 × 9 片水平叶片，叶片厚 0.012、间距 0.032、下倾 25°；深色内腔 0.060；外框 0.030。"],
        ["快换起吊接口", "4 个吊耳，位于 (±0.400, +1.150 / +1.750, Z=2.060)", "吊耳厚 0.020、孔径 Ø0.045；不突出于炮塔顶面以上，颜色为警示橙。"],
    ]
    story.append(make_table(bustle_rows, [35, 61, 80], font_size=7.3, first_col_bold=True))
    story.append(Spacer(1, 1.5 * MM))
    story.append(P(
        "<b>折叠无人机占位：</b>尾舱内每架折叠无人机的外形包络为 Ø0.200 × 0.500 m；LOD0 仅在舱盖开启/剖视时可见，可做简化折叠旋翼与机身占位；"
        "LOD1/LOD2 删除折叠无人机，仅保留发射筒口与内腔。展开无人机（50_Drones_Action）单独按成品小无人机建模，不放入发射筒。", ST_SMALL))
    story.append(P(
        "<b>与炮塔的装配关系：</b>尾舱与炮塔同属 <font name='MONO' size='7.8'>RIG_Turret_Yaw</font> 的子级；尾舱盖、快锁螺栓与 UAV 发射筒不单独绑定偏航，"
        "只有 D01–D06 的弹出滑块各自独立，且在炮塔偏航时随炮塔整体运动。", ST_SMALL))

    # 4.5
    add_h2(story, "4.5", "4.5", "遥控武器站、桅杆与主动防护")
    story.append(P(
        "炮塔顶部的设备决定“有人-无人协同”的科技感，必须保持轮廓清晰、高低错落：桅杆位于左后（-X, +Y），遥控武器站位于右前（+X, +Y），"
        "4 面相控阵位于四角，两侧 APS 发射器与 12 管烟幕发射器围绕炮塔肩部布置。所有顶部设备均不得超出全高 D05 的 2.100 m 基准（除桅杆与 RCWS 外）。"))
    top_rows = [
        ["设备", "数量", "位置 / 尺寸", "建模要点"],
        ["综合桅杆", "1", "基座 (−0.550, +0.550, 2.100)；基座 Ø0.280×0.200", "两段伸缩筒 Ø0.180 / Ø0.140，行程 0.750；传感器头 0.380×0.300×0.280；收起顶 Z=2.650，升起顶 Z=3.400。"],
        ["传感器头窗口", "3 主窗 + 1 测距 + 1 顶盖", "正面（-Y）3 个并排光学窗；右侧 1 个激光测距窗 Ø0.090；顶部激光雷达罩 Ø0.120", "窗口为深色高光玻璃，内部传感器用深色哑光几何暗示，禁止发光过曝；正面朝 -Y，不得反转。"],
        ["30 mm 遥控武器站", "1", "基座 (+0.620, +0.150, 2.100)；基座 Ø0.560×0.180", "摇架中心 Z=2.280；30 mm 炮管长 1.200，炮口朝 -Y；俯仰 -15°…+70°，偏航 ±170°；右侧供弹箱 0.340×0.260×0.220。"],
        ["相控阵面板（AESA）", "4", "炮塔四角，面板 0.360×0.240×0.035，向上倾 10°", "位置约 (±0.850, -0.550) 与 (±0.850, +0.650)，Z≈1.950；表面为细密网格介质罩，不得发光。"],
        ["主动拦截弹发射器", "2 组 × 4 发", "左/右各 1 组，中心 (±1.060, +0.100, 1.700)", "单组外壳 0.300×0.420×0.280；2×2 发射筒，筒口 Ø0.110；向外倾斜 12°、向上仰 8°；保护盖可开 90°。"],
        ["烟幕 / 诱饵发射器", "12 管（左右各 6）", "左右各 2×3 簇，中心 (±0.930, +0.660, 1.820)", "单管 Ø0.080×0.260，向前外上方倾斜 35°；管口倒角 2 mm；颜色深枪灰。"],
        ["激光告警窗口", "6", "炮塔四角 4 个 + 车尾 2 个，Ø0.070 八边形", "嵌入式，齐平安装；深色玻璃配冷色细环，不突出轮廓。"]
    ]
    # Note: row 3 etc; fix trailing issue by reconstructing final row already has no comma problem.
    top_rows = [
        ["设备", "数量", "位置 / 尺寸", "建模要点"],
        ["综合桅杆", "1", "基座 (−0.550, +0.550, 2.100)；基座 Ø0.280×0.200", "两段伸缩筒 Ø0.180 / Ø0.140，行程 0.750；传感器头 0.380×0.300×0.280；收起顶 Z=2.650，升起顶 Z=3.400。"],
        ["传感器头窗口", "3 主窗 + 1 测距 + 1 顶盖", "正面（-Y）3 个并排光学窗；右侧 1 个激光测距窗 Ø0.090；顶部激光雷达罩 Ø0.120", "窗口为深色高光玻璃，内部传感器用深色哑光几何暗示，禁止发光过曝；正面朝 -Y，不得反转。"],
        ["30 mm 遥控武器站", "1", "基座 (+0.620, +0.150, 2.100)；基座 Ø0.560×0.180", "摇架中心 Z=2.280；30 mm 炮管长 1.200，炮口朝 -Y；俯仰 -15°…+70°，偏航 ±170°；右侧供弹箱 0.340×0.260×0.220。"],
        ["相控阵面板（AESA）", "4", "炮塔四角，面板 0.360×0.240×0.035，向上倾 10°", "位置约 (±0.850, -0.550) 与 (±0.850, +0.650)，Z≈1.950；表面为细密网格介质罩，不得发光。"],
        ["主动拦截弹发射器", "2 组 × 4 发", "左/右各 1 组，中心 (±1.060, +0.100, 1.700)", "单组外壳 0.300×0.420×0.280；2×2 发射筒，筒口 Ø0.110；向外倾斜 12°、向上仰 8°；保护盖可开 90°。"],
        ["烟幕 / 诱饵发射器", "12 管（左右各 6）", "左右各 2×3 簇，中心 (±0.930, +0.660, 1.820)", "单管 Ø0.080×0.260，向前外上方倾斜 35°；管口倒角 2 mm；颜色深枪灰。"],
        ["激光告警窗口", "6", "炮塔四角 4 个 + 车尾 2 个，Ø0.070 八边形", "嵌入式，齐平安装；深色玻璃配冷色细环，不突出轮廓。"],
    ]
    story.append(make_table(top_rows, [36, 28, 56, 56], font_size=7.25, first_col_bold=True))
    story.append(Spacer(1, 1.4 * MM))
    story.append(B("<b>高度控制：</b>RCWS 顶面 Z=2.520、AESA 顶面 Z≈2.010、APS 发射器顶面 Z≈1.880；只有桅杆可由 2.650 升至 3.400，其余顶部设备在运输与行驶状态下不得超出 2.560。"))
    story.append(B("<b>可读性：</b>顶部设备密集，但各组件之间至少保留 25 mm 空隙；从主侧视与顶视方向必须有清晰轮廓分离，禁止互相穿插。"))
    story.append(B("<b>材质对比：</b>桅杆传感器头为深枪灰壳 + 玻璃窗；RCWS 为钛灰与枪灰；APS 发射器为象牙白外壳 + 深色筒口；烟幕筒为深枪灰；用明度差区分功能。"))

    # 4.6
    add_h2(story, "4.6", "4.6", "乘员舱、装弹机与动力舱（内构）")
    story.append(P(
        "内构集合 <font name='MONO' size='7.8'>40_Interior</font> 用于内部剖视图、近景特写和后续动画，不参与外观 LOD0 面数统计。"
        "内构以外形可读性为第一目标：在 2–3 m 视距下能清楚辨认三名乘员座椅、自动装弹机转盘、动力电堆与双回路冷却，不要求逐颗螺栓级精度。"))
    int_rows = [
        ["系统", "位置 / 范围", "数量与尺寸", "建模要点"],
        ["乘员舱（装甲堡垒）", "X=±0.950；Y=-3.050…-1.450；Z=0.550…1.380", "3 座椅：驾驶员 (-0.450, -2.450)，炮手 (+0.450, -2.450)，车长 (0.000, -1.850)", "2+1 错位；座垫面 Z≈0.780 / 0.860；每座宽 0.520；悬浮式底座 + 五点式安全带几何示意。"],
        ["全景显示界面", "前舱壁内侧 Y≈-2.950；3 块 MFD", "每块 0.620×0.360，向外倾 15°", "屏幕发微暖白光（不强于车外冰蓝灯）；显示内容用抽象线框纹理，不使用真实 UI 文字。"],
        ["自动装弹机", "座圈下方中心 (0,-0.100,1.100)", "外径 Ø1.700；12 个径向弹位", "转盘厚 0.080；待发弹 Ø0.142×1.120，半径方向布置；允许 30° 分度旋转测试。"],
        ["氢燃料电堆 + 固态电池", "动力舱 X=±0.950；Y=+1.150…+3.350；Z=0.550…1.400", "电堆 0.650×0.950×0.420 位于 (-0.400,+1.750,1.100)；电池包 0.640×0.780×0.300 位于 (+0.450,+1.650,0.950)", "电堆做多层电芯堆叠与端板；电池包做 6 个模组块；外壳开检修口与管线接口。"],
        ["牵引电机与终传动", "后部两侧", "Ø0.320×0.520 × 2，中心 (±0.520,+2.560,0.780)", "圆柱 + 散热肋；输出轴接至主动轮中心 (±0.900,+2.950,0.560)。"],
        ["冷却与散热", "尾部甲板下方与尾部格栅内侧", "散热器 2×0.780×0.420×0.100；风扇 Ø0.460 × 2", "双回路管路用两种线径/颜色示意；管路走线避免穿过乘员舱与弹药舱。"],
    ]
    int_rows = [row for row in int_rows if isinstance(row, list) and len(row) == 4]
    # ensure table rows valid: first header and 6 rows
    story.append(make_table(int_rows, [32, 43, 51, 50], font_size=7.2, first_col_bold=True))
    story.append(Spacer(1, 1.4 * MM))
    story.append(P(
        "<b>剖视实现：</b>内部剖视图采用“隐藏外壳 + 剖切面”方式：将靠近镜头一侧（+X 侧）的外壳、侧裙、炮塔侧壳隐藏或布尔切开，"
        "在剖切边缘赋予 <font name='MONO' size='7.8'>M_ARK9_Cutaway_Orange</font> 材质并加斜线纹理；保留远侧内壁形成深色背景。"
        "剖切不得破坏主模型：剖切布尔仅作用于复制出的渲染集合，原 LOD0 保持封闭完整。"))
    story.append(B("<b>乘员舱安全隔离：</b>内构示意中，前乘员舱后壁（Y=-1.450）与中战斗舱之间有 0.080 m 厚隔板；弹药舱与乘员舱之间应有明显隔板，强调“乘员—弹药物理隔离”的设计逻辑。"))
    story.append(B("<b>细节等级：</b>内构整体面数上限 400k tris；座椅、电堆、电池包可做 8–12 边圆角；螺栓与细管线用材质/法线替代，不要在不可见内壁堆细节。"))
    story.append(B("<b>命名与可见性：</b>内构对象仍使用 <font name='MONO' size='7.8'>ARK9_INT_*</font> 命名；在 <font name='MONO' size='7.8'>40_Interior</font> 集合上默认关闭视口与渲染开关，剖视图渲染时再打开。"))

    # Plate 3
    fig_plate(
        story, "PLATE 03  /  INTERNAL STRUCTURE CUTAWAY",
        "图 4  ARK-9 内部结构剖视图",
        IMG["cutaway"],
        "图 4  内部结构剖视图：前置三人装甲乘员舱、中部无人炮塔吊篮与自动装弹机、尾舱无人机巢、后部全电动力舱与 7 组主动悬挂。",
        [
            "剖视采用深海军蓝底色 + 象牙白线稿 + 橙色剖切线 + 冰蓝能量/数据线路；剖切面斜线角度 45°、间距 4 mm。",
            "内构建模时优先保证四个大体块可读：① 前部三座椅；② 中部转盘/炮塔吊篮；③ 尾舱 6 联无人机巢；④ 后部电堆与电池包。",
            "所有剖视区域必须来自 40_Interior 集合；不得把内构直接并入 10_Hull / 30_Turret 外观网格，以保证外观总成封闭、可导出。",
            "图中尺寸线仅作视觉参考；内部零件定位以 4.6 表与第 7 章控制器坐标为准。",
        ])

    # 4.7
    story.append(PageBreak())
    add_h2(story, "4.7", "4.7", "涂装、标识与表面细节")
    story.append(P(
        "涂装遵循“钛灰机械基底 + 象牙白装甲块 + 深枪灰机构 + 少量橙色识别 + 冰蓝功能光”的五色体系。"
        "大色块面积比例建议：钛灰 38%、象牙白 30%、深枪灰 22%、橙色不超过 5%、冰蓝发光区域不超过 2%。"
        "橙色是识别色，不是装饰色，只允许出现在下列固定位置与贴花区域。"))
    paint_rows = [
        ["涂层 / 标识", "位置与尺寸", "颜色 / 材质", "规则"],
        ["象牙白陶瓷装甲", "首上装甲 2 块、炮塔正面楔形装甲 2 块、侧甲外板可选", "#C9C6B9；M_ARK9_Armor_CeramicWhite", "大块面、低饱和；不得整体纯白，表面粗糙度 0.48。"],
        ["钛灰主装甲 / 壳体", "车体其余外壳、炮塔肩部、尾舱外罩", "#5E6770；M_ARK9_Armor_TitaniumGrey", "金属度 0.72；边缘做 0.1–0.3 mm 磨损露底。"],
        ["深枪灰机械", "行走机构、主炮、RCWS、桅杆、APS 发射筒、格栅内腔", "#2B3037；M_ARK9_Metal_Gunmetal", "金属度 0.90；粗糙度 0.30–0.36；履带为橡胶黑。"],
        ["橙色识别条", "炮塔左右两侧，各 1 条 150×28 mm；位置 X=±1.128，Y≈+0.250，Z≈1.940", "#D65A1E；M_ARK9_Accent_Orange", "沿炮塔侧面略前倾 12°；禁止围绕整车成圈。"],
        ["橙色前部识别", "左右轮眉前段各 1 条 90×20 mm；无人机舱盖 20 mm 警示带", "#D65A1E", "贴花/独立贴片，厚度 0.001；沿法线偏移 0.5 mm。"],
        ["冰蓝灯带 / 光学环", "车首灯带 2 条、传感器窗口细环、尾灯细条", "#58E7FF；M_ARK9_Emission_Cyan", "发光强度 8（预览 3）；面积克制，禁止把整个格栅做成发光。"],
        ["文字与编号", "炮塔侧面“ARK-09”，首上/尾舱“017”，尾舱盖“UAV ×6”", "#E6E2D7；M_ARK9_Markings_White", "使用窄体工业无衬线（Bahnschrift/DIN 风格），转曲后导出；不得出现真实国家/部队/厂商标志。"],
        ["虚构棱镜徽记", "炮塔肩部后侧，可选 1 个，高 120 mm", "白色 + 橙色三角折射图形", "仅限原创几何徽记；不得与真实品牌或军事徽章相似。"],
    ]
    # filter any comment lines accidentally included (none except all proper lists)
    paint_rows = [r for r in paint_rows if isinstance(r, list) and len(r) == 4]
    story.append(make_table(paint_rows, [33, 61, 38, 44], font_size=7.2, first_col_bold=True))
    story.append(Spacer(1, 1.5 * MM))
    add_h3(story, "表面细节清单")
    story.append(B("<b>面板与舱盖：</b>装甲模块缝 10–12 mm、普通面板缝 6 mm、侧裙段间 50 mm；缝深 2 mm（LOD0 真几何，LOD1 烘焙法线）。"))
    story.append(B("<b>紧固件：</b>M8 六角螺栓头 Ø13 mm、高 5 mm；M12 六角螺栓头 Ø19 mm、高 7 mm；倒角 1 mm；沿周边均匀布置，间距 0.16–0.24 m。"))
    story.append(B("<b>格栅与百叶：</b>动力舱顶 2 组 × 9 片叶片，尾舱后 2×9 片，尾部主格栅 1 组；叶片厚 0.012、间距 0.032、下倾 25°，内腔深 0.060 并做深色处理。"))
    story.append(B("<b>线缆与软管：</b>仅在外露铰链、桅杆基座、车尾拖钩附近出现少量短线缆；使用 Bezier 曲线 + 圆形倒角（0.008–0.012 m），不得在装甲大平面乱拉线缆。"))
    story.append(B("<b>使用痕迹：</b>控制履带/负重轮下缘泥尘、炮口制退器周边烟熏、格栅内侧积尘与舱盖边缘轻磨损；车体上半部保持相对干净，避免“全身均匀脏旧”。"))

    # Plate 4? no, dynamic goes in sec8


def sec5(story):
    add_section(story, "5", "05", "网格拓扑、修改器与细节等级")
    add_h2(story, "5.1", "5.1", "硬表面建模与拓扑规则")
    story.append(P(
        "ARK-9 属于硬表面载具资产，拓扑以“剪影准确、倒角真实、法线干净、可绑定、可减面”为目标。"
        "大平面优先用规则四边面；圆弧和开孔半径至少 8 段；不允许用高密度细碎三角面去模拟本可倒角表达的边缘。"))
    topo_rows = [
        ["检查项", "规则（MUST）", "建议做法"],
        ["面类型", "曲面与倒角区域四边面优先；平面区允许三角面；曲面上禁止 ≥ 5 边面。", "用 Loop Cut / Knife Project 保持边缘环；避免在曲面上直接 Boolean。"],
        ["流线", "倒角两侧保持至少 1 条支撑环线；开孔周围拓扑呈环形扩散。", "先大形后开孔；圆孔用 8–16 段圆柱布尔后清理。"],
        ["流形", "所有实体外壳必须 watertight（无非流形边、无边界开口）；薄片仅限贴花/玻璃。", "用 3D-Print Toolbox 或 Mesh Analysis 检查；修复后再倒角。"],
        ["三角面质量", "可见区域禁止细长三角面（长宽比 > 8:1）；禁止零面积面与重叠面。", "Export 前 Mesh Clean Up：Merge by Distance 0.0005 m，Degenerate Dissolve。"],
        ["法线与着色", "外侧法线一致；使用 Smooth by Angle 30° + Weighted Normal；不得整面全平滑。", "Blender 4.1+ 用修改器而非旧 Auto Smooth；锐边用 Bevel 或 Mark Sharp。"],
        ["倒角宽度", "主边 4–8 mm；次边 2–4 mm；小边 1–2 mm；所有倒角 > 0。", "同对象内保持倒角层级统一；禁止只在渲染时开 Bevel 而导出丢失。"],
        ["分缝与接缝", "LOD0 面板缝真实建模（宽 6 mm、深 2 mm）；LOD1/LOD2 用 Normal 烘焙。", "分缝沿结构边界布置，形成“装甲块—子面板—螺栓”的三级层次。"],
        ["布尔与清理", "布尔后必须清理：删除内部面、合并重复点、重算法线、消除 n-gon。", "优先 Exact 求解器；连续布尔不超过 3 层，必要时分对象后再合并。"],
    ]
    story.append(make_table(topo_rows, [27, 79, 70], font_size=7.35, first_col_bold=True))
    story.append(Spacer(1, 1.5 * MM))
    story.append(callout(
        "禁止的“假细节”",
        "禁止用 Displace/Noise 在首上装甲、炮塔正面楔形装甲、炮管等大平面制造随机凹凸；禁止用数组堆叠无关小方块、线缆或“科幻杂物”填满表面；"
        "禁止用贴图假倒角、假分缝代替 LOD0 的真实几何（LOD1/LOD2 除外）。装甲大平面必须干净平整，让倒角高光与面板分缝承担结构表达。",
        kind="warn"))

    add_h2(story, "5.2", "5.2", "修改器堆栈与实例化")
    story.append(P(
        "LOD0 源文件允许保留非破坏性修改器，但进入导出阶段前必须按本规范整理。修改器顺序错误会导致倒角穿帮、法线异常或导出结果与视口不一致。"))
    mod_rows = [
        ["部位 / 场景", "修改器顺序（自上而下）", "关键参数 / 说明"],
        ["对称静态件（车体、炮塔壳、基础侧裙）", "Mirror → Bevel → Smooth by Angle → Weighted Normal", "Mirror：X 轴，Clipping 开，Merge 0.001；Bevel：Angle 30°，宽度按层级；导出前全部 Apply。"],
        ["非对称带开孔件（炮塔顶甲板、格栅框）", "Bevel → Boolean（尽量少） → Bevel（微边） → Weighted Normal", "布尔对象独立隐藏；Boolean 后清理 n-gon；微边宽度 1–2 mm。"],
        ["百叶 / 格栅叶片", "Array → Bevel → Weighted Normal", "Array 固定数量与常量偏移（如 0.032 m），不用 Scale 变化；Bevel 宽度 1 mm。"],
        ["履带", "Geometry Nodes（GN_ARK9_Track）→ Weighted Normal", "Curve to Points（Count=74）→ Instance on Points → Align to Tangent → Realize；导出前 Apply。"],
        ["轮胎 / 软管 / 座椅软垫", "Subdivision（可选）→ Bevel（小）→ Smooth by Angle", "细分仅用于有机曲面，细分级别视口 1 / 渲染 2；导出 LOD0 应用 1 级。"],
        ["贴花 / 编号", "无（纯平面网格）", "沿法线偏移 0.5–1.0 mm；Transforms Apply；从外轮廓切出 alpha；不得使用负缩放。"],
    ]
    story.append(make_table(mod_rows, [43, 62, 71], font_size=7.35, first_col_bold=True))
    story.append(Spacer(1, 1.5 * MM))
    story.append(B("<b>应用策略：</b>.blend 源文件可保留 Mirror / Bevel / Array / Geometry Nodes 以便编辑；"
                   "导出 GLB/FBX 的副本必须应用全部修改器，并确保应用前后三角面数一致（Geometry Nodes 需 Realize Instances）。"))
    story.append(B("<b>实例化对象：</b>履带板（TRK_Link）、M8/M12 螺栓、负重轮网格、通用连接件使用链接复制；"
                   "同一网格的 4K 贴图只需 1 套，UV 与材质槽保持一致。"))
    story.append(B("<b>禁止：</b>不可见对象仍保留高模修改器；Array 使用缩放变化造成叶片厚度渐变；Weighted Normal 放在 Bevel 之前；Mirror 未合并中线顶点。"))

    add_h2(story, "5.3", "5.3", "面数预算与 LOD 规范")
    story.append(P(
        "面数按三角面（tris）统计，包含所有可见与隐藏但参与导出的几何；内构集合、参考图与动作无人机不计入外观 LOD0。"
        "目标是“LOD0 足以支撑 4K 特写，LOD1 能进入实时引擎，LOD2 用于远景与编队”。"))
    poly_rows = [
        ["总成", "LOD0 目标面数", "LOD1 目标面数", "LOD2 目标面数", "减面策略"],
        ["车体、装甲模块、侧裙、外挂侧甲", "300,000", "42,000", "11,000", "删除螺栓/面板缝实体，法线烘焙；侧裙合并为整片。"],
        ["行走机构（14 负重轮、主动/诱导轮、托带轮、摆臂、履带）", "600,000", "82,000", "24,000", "负重轮保留 16–20 边圆柱；履带变连续带；托带轮 8 边。"],
        ["炮塔、楔形装甲、尾舱外壳", "360,000", "48,000", "12,000", "删除舱盖内部结构与快锁螺栓；格栅叶片减半并烘焙。"],
        ["主炮（炮盾、护套、身管、抽烟装置、加强箍、制退器）", "150,000", "18,000", "5,000", "圆柱边数 32→16→10；制退器侧窗保留剪影。"],
        ["RCWS、桅杆、AESA、APS、烟幕与告警", "180,000", "24,000", "6,000", "炮管、桅杆、发射筒圆柱减边；细线缆删除。"],
        ["尾舱无人机巢、舱盖、折叠无人机占位", "60,000", "8,000", "2,000", "删除发射筒内部与折叠无人机，仅保留盖板与筒口。"],
        ["外观 LOD0 合计", "≤ 2,200,000（目标 1.90M）", "220k–300k", "60k–80k", "LOD0 硬上限 2.20M tris；超出必须删减微细节，不得突破。"],
        ["内构 40_Interior（不计入外观）", "≤ 400,000", "≤ 90,000", "—", "仅剖视/特写使用；LOD1 可选保留。"],
        ["碰撞代理（凸包/盒体）", "≤ 1,000", "—", "—", "约 12 个凸包：车体、炮塔、主炮、7 轮组、主动轮/诱导轮；不封顶细节。"],
    ]
    story.append(make_table(poly_rows, [49, 28, 22, 22, 55], font_size=7.1, first_col_bold=True,
                            col_align=["LEFT", "CENTER", "CENTER", "CENTER", "LEFT"],
                            header_align=["LEFT", "CENTER", "CENTER", "CENTER", "LEFT"]))
    story.append(Spacer(1, 1.5 * MM))
    story.append(B("<b>统计口径：</b>使用 Blender Statistics 或导出后 glTF 三角面数双重确认；Geometry Nodes 履带与 Array 叶片必须在 Realize/Apply 之后统计。"))
    story.append(B("<b>LOD 命名：</b>对象后缀 <font name='MONO' size='7.8'>_LOD0 / _LOD1 / _LOD2</font>，或按文件拆分 <font name='MONO' size='7.8'>ARK9_LOD1.glb</font>；不得把多套 LOD 混在同一导出文件中。"))
    story.append(B("<b>法线烘焙：</b>LOD1/LOD2 由 LOD0 烘焙 Normal / AO / Curvature；倒角宽度 < 2 mm 的细节必须烘焙，不得指望低模保留。"))
    story.append(B("<b>碰撞代理：</b>独立集合 <font name='MONO' size='7.8'>ARK9_COLLISION</font>，命名 <font name='MONO' size='7.8'>COL_ARK9_*</font>，不赋材质、不参与渲染。"))

    add_h2(story, "5.4", "5.4", "UV 与贴图密度")
    story.append(P(
        "外观件使用两套 UV：UV0 为独立材质图集（用于 BaseColor / Roughness / Normal / ORM）；UV1 可选，仅用于光照贴图或整体 AO。"
        "贴花、编号与警示条使用独立平面网格，允许共享 UV 图集，但不得与母材重叠出血。"))
    uv_rows = [
        ["项目", "规范值", "说明 / 检验"],
        ["Texel Density（LOD0）", "主视觉件 1024 px/m；次级件 512 px/m；小五金 256–512 px/m", "使用 TexTools / UV Toolkit 统一密度，偏差 ≤ ±10%。"],
        ["图集分辨率", "主图集 4K；次级 2K；装饰/贴花 2K；Trim Sheet 2K", "主图集：Hull_A / Turret_A / Gun_A / RunningGear_A 四套；避免单对象一张 4K。"],
        ["UV 接缝", "布置在面板分缝、折角背面、轮毂内侧与遮挡区", "正面大平面内不得出现斜向接缝；接缝两侧留 16 px 边距（4K）。"],
        ["拉伸与重叠", "UV 拉伸 ≤ 10%；UV0 独立区零重叠", "Checker 贴图检查；镜像 UV 需翻转法线或使用独立贴花。"],
        ["贴图命名 / 通道", "T_ARK9_<Set>_BC/N/ORM/E_<Res>.png", "BC sRGB；N OpenGL（Y+）；ORM 打包 R=AO、G=Roughness、B=Metallic；E sRGB。"],
        ["导出贴图", "LOD1 使用 2K；LOD2 使用 1K", "GLB 内嵌 ORM；FBX 使用相对路径 textures/；禁止绝对路径。"],
    ]
    story.append(make_table(uv_rows, [34, 64, 78], font_size=7.35, first_col_bold=True))
    story.append(Spacer(1, 1.4 * MM))
    story.append(P(
        "<b>Trim Sheet 使用：</b>螺栓、铰链、小型散热孔、警示线等重复细节优先进入 2K Trim Sheet，以平铺 UV 复用；"
        "4K 主图集只保留大块面、渐缩炮管、炮塔装甲、履带与负重大件等需要独特细节的区域。", ST_SMALL))


def sec6(story):
    add_section(story, "6", "06", "材质与着色规范")
    add_h2(story, "6.1", "6.1", "PBR 材质库")
    story.append(P(
        "外观材质分为“装甲涂层—金属机械—橡胶聚合物—光学/发光—标识”五类。所有导出用材质必须可转换为 Principled BSDF 的标准 PBR 通道；"
        "程序化旧化节点仅用于 Cycles / EEVEE 渲染，导出前必须烘焙为贴图。"))
    mat_rows = [
        ["材质名", "用途", "Base Color", "Metallic", "Roughness", "特殊参数 / 备注"],
        ["M_ARK9_Armor_CeramicWhite", "象牙白陶瓷复合装甲", "#C9C6B9", "0.00", "0.48", "Clearcoat 0.08；细微噪声凹凸 0.015；边缘磨损轻。"],
        ["M_ARK9_Armor_TitaniumGrey", "钛灰车体/炮塔主装甲", "#5E6770", "0.72", "0.40", "Anisotropic 0.25；金属漆感，AO 凹槽加深 15%。"],
        ["M_ARK9_Metal_Gunmetal", "主炮、炮管、机械外露件", "#2B3037", "0.90", "0.32", "边缘磨损露亮钢 #8C939B；炮口烟熏渐变。"],
        ["M_ARK9_Metal_Structure", "内构、悬挂臂、格栅内腔", "#1E2329", "0.65", "0.55", "深色氧化金属；内构可提高到 0.60 粗糙度。"],
        ["M_ARK9_Accent_Orange", "识别条、警示带、吊耳", "#D65A1E", "0.05", "0.42", "Clearcoat 0.12；面积 ≤ 5%；不参与大面积旧化。"],
        ["M_ARK9_Rubber_Track", "履带胶块、轮缘、密封件", "#15181C", "0.00", "0.84", "Specular 0.30；细颗粒噪声凹凸 0.03；无金属感。"],
        ["M_ARK9_Polymer_Cable", "线缆、软管、护套", "#0F1216", "0.00", "0.62", "轻微各向异性；不反光。"],
        ["M_ARK9_Radar_Radome", "AESA 阵面、雷达罩", "#3A444D", "0.00", "0.64", "介质罩；细网格凹凸 0.01；不得发光。"],
        ["M_ARK9_Glass_Optics", "光学窗口、传感器玻璃", "#06141C", "0.00", "0.06", "IOR 1.52；Coat 1.0；Transmission 0–0.15；内部深色。"],
        ["M_ARK9_Emission_Cyan", "车首灯带、传感器细环", "#58E7FF", "0.00", "0.25", "Emission #58E7FF，强度 8（EEVEE 预览 3）；AgX 下不得裁切成纯白。"],
        ["M_ARK9_Markings_White", "编号、文字、虚构徽记", "#E6E2D7", "0.00", "0.60", "独立贴花/薄片；轻微粗糙，不反光。"],
        ["M_ARK9_Cutaway_Orange", "剖切面（仅剖视图）", "#F07A2A", "0.00", "0.60", "叠加 45° 斜线纹理；Emission 0.2 可选。"],
    ]
    story.append(make_table(mat_rows, [43, 35, 23, 16, 17, 42], font_size=7.0, first_col_bold=True,
                            col_align=["LEFT", "LEFT", "CENTER", "CENTER", "CENTER", "LEFT"],
                            header_align=["LEFT", "LEFT", "CENTER", "CENTER", "CENTER", "LEFT"]))
    story.append(Spacer(1, 2.2 * MM))
    # swatches
    sw = [
        ("#C9C6B9", "陶瓷白"), ("#5E6770", "钛灰"), ("#2B3037", "枪灰"),
        ("#D65A1E", "橙色"), ("#15181C", "履带黑"), ("#58E7FF", "冰蓝"),
        ("#3A444D", "雷达罩"), ("#F07A2A", "剖切橙"),
    ]
    sw_cells = []
    for hx, name in sw:
        txt_col = "#0F2137" if hx in ("#C9C6B9", "#58E7FF") else "#FFFFFF"
        cell = Table([[Paragraph(f'<font name="YHB" size="7.2" color="{txt_col}">{name}</font>', ParagraphStyle("sw", alignment=TA_CENTER))],
                      [Paragraph(f'<font name="MONO" size="6.4" color="{txt_col}">{hx}</font>', ParagraphStyle("sw2", alignment=TA_CENTER))]],
                     colWidths=[21.4 * MM], rowHeights=[9 * MM, 5.2 * MM])
        cell.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), HexColor(hx)),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
            ("LEFTPADDING", (0, 0), (-1, -1), 1),
            ("RIGHTPADDING", (0, 0), (-1, -1), 1),
            ("BOX", (0, 0), (-1, -1), 0.35, C_WHITE),
        ]))
        sw_cells.append(cell)
    swt = Table([sw_cells], colWidths=[21.9 * MM] * 8, hAlign="LEFT")
    swt.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                             ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                             ("VALIGN", (0, 0), (-1, -1), "MIDDLE")]))
    story.append(Paragraph("核心色板（sRGB HEX，供 BaseColor 建立与验收取色；最终渲染受 AgX 与灯光影响会略有偏移）",
                           ParagraphStyle("swc", fontName="YH", fontSize=7.4, leading=10.5, textColor=C_MUTED, spaceAfter=2.5)))
    story.append(swt)
    story.append(Spacer(1, 2.0 * MM))
    story.append(B("<b>PBR 底线：</b>同一材质命名只对应一套通道数值；不要在对象级别覆盖 Principled 参数。玻璃与发光体必须使用独立材质槽，不得与装甲混用。"))
    story.append(B("<b>导出材质：</b>Blender 专有节点（如 Bevel、Ambient Occlusion 混色）仅用于渲染层；导出前用 <font name='MONO' size='7.8'>M_ARK9_Export_*</font> 烘焙替代集，保证 GLB/FBX 在其他引擎中可读。"))

    add_h2(story, "6.2", "6.2", "旧化、污渍与显示管理")
    story.append(P(
        "ARK-9 是“经过使用的原型车”，不是展厅模型：旧化应集中在结构缝、边缘、轮履、炮口与散热格栅，整体保持克制、可读。"
        "建议将旧化封装为节点组 <font name='MONO' size='7.8'>NG_ARK9_Weathering</font>，暴露三个全局控制参数，便于不同渲染图统一调整。"))
    wear_rows = [
        ["层 / 参数", "默认值", "作用区域", "节点做法"],
        ["Dust_Amount（积尘）", "0.35", "车体下部 0.45 m 渐变、履带/负重轮、凹槽与格栅内侧", "Z 向 Gradient × Noise × Cavity/AO；颜色 #8A8173，粗糙度 0.85。"],
        ["Wear_Amount（边缘磨损）", "0.25", "装甲板边缘、舱盖边、螺栓头、主炮加强箍", "Bevel 或 Pointiness × Noise；露出底层金属 #7C838B（钛灰件）或 #9A927F（白甲）。"],
        ["Streak_Amount（流痕）", "0.20", "螺栓下方、格栅下沿、铰链与炮口后方 0.8 m", "纵向拉伸 Noise × AO；向下流动 0.2–0.4 m；透明度 15–25%。"],
        ["Soot（炮口烟熏）", "局部 0.55", "炮口制退器及前 0.8 m 身管", "Object 坐标 Z 向/距离渐变 × Noise；颜色 #14161A，粗糙度 0.88。"],
        ["Mud（履带泥）", "局部 0.40", "履带板、负重轮下半、侧裙下缘", "几何点高度渐变 + 边缘磨损遮罩；颜色 #6E6455；避免覆盖侧裙上半。"],
    ]
    story.append(make_table(wear_rows, [37, 20, 54, 65], font_size=7.3, first_col_bold=True))
    story.append(Spacer(1, 1.8 * MM))
    story.append(B("<b>Not too rusty：</b>禁止整体锈蚀或橙褐色大面积覆盖；橙色只属于识别条与剖切面，不得与锈色混淆。"))
    story.append(B("<b>粗糙度对比：</b>保持陶瓷白（0.48）、钛灰（0.40）、枪灰（0.30–0.36）、橡胶（0.84）、玻璃（0.06）的层级；积尘/泥点会局部抬升粗糙度，但不得把整片装甲变哑光。"))
    story.append(B("<b>显示管理：</b>渲染统一使用 AgX 视图变换；“AgX - Medium High Contrast”，曝光 +0.20，Gamma 1.0，显示设备 sRGB。预览与最终图不得混用 Standard / Filmic，以免材质颜色偏移。"))
    story.append(B("<b>发光控制：</b>冰蓝发光强度统一 8（EEVEE 预览 3），在 AgX 下保留色相与细节；如高光裁切为纯白，优先降低灯带面积或灯光强度，不得降低到失去科技感。"))
    story.append(Spacer(1, 1.5 * MM))
    table_title(story, "表 6-2a  材质节点组、烘焙与通道输出规范")
    matnode_rows = [
        ["环节", "规范", "参数 / 做法"],
        ["节点组端口", "NG_ARK9_Weathering 必须暴露统一入口，不直接改写材质基色", "入口：BaseColor / Metallic / Roughness / Normal；控制：Dust_Amount=0.35、Wear_Amount=0.25、Streak_Amount=0.20、Soot=局部 0.55。"],
        ["程序化节点", "仅用于 Cycles / EEVEE 渲染层，不进入导出材质", "Noise 4D（W 作为随机种子）、Ambient Occlusion（Distance 0.08、Inside 开）、Bevel（Radius 2–4 mm）、Geometry Pointiness；禁止用 Musgrave 等重噪声替代结构细节。"],
        ["凹凸 / 法线", "Bump 仅承担微表面，不承担结构", "Bump Strength 0.02–0.06，Distance 0.002–0.004 m；导出 Normal 使用 OpenGL（Y+）；如目标引擎使用 DirectX（Y-），在导出器中转换并记录。"],
        ["烘焙输出", "导出前把程序化旧化烘焙进标准 PBR 贴图", "Cycles Bake；BaseColor sRGB 8-bit；Normal 16-bit PNG；ORM（R=AO、G=Roughness、B=Metallic）8-bit PNG；Emissive sRGB 8-bit。"],
        ["导出材质接口", "每个材质只保留 Principled BSDF + Image Texture 的标准链路", "移除仅渲染可用节点；glTF 使用 ORM 打包与 KHR_materials_emissive_strength（强度 8）；FBX 使用相对路径贴图目录。"],
        ["色彩抽检", "关键色块抽样复核，避免灯光与旧化造成整体偏色", "在成品图取陶瓷白、钛灰、橙色、冰蓝 4 个点，与 6.1 色板对比；允许受灯光/AgX 影响，但色相不得反转或丢失。"],
    ]
    story.append(make_table(matnode_rows, [27, 54, 95], font_size=7.2, first_col_bold=True))
    story.append(Spacer(1, 1.5 * MM))
    story.append(callout(
        "三种常见失败模式",
        "① 白色装甲变成“纯白塑料”：Clearcoat 过高、粗糙度低于 0.40 或主光过曝；应回到 #C9C6B9 / Roughness 0.48。"
        "② 枪灰机械变成“黑块”：金属度 0.90 但没有环境反射；应加入 HDRI 或大面积反光板，而不是调亮 BaseColor。"
        "③ 冰蓝灯带糊成白色光斑：发光强度过高或 Bloom 过强；应降低发光面积/合成强度，保留蓝色色相与边缘轮廓。",
        kind="warn"))


def sec7(story):
    add_section(story, "7", "07", "可动机构、控制器与动画测试")
    add_h2(story, "7.1", "7.1", "控制器与运动范围")
    story.append(P(
        "绑定采用“空物体层级 + Limit Rotation / Limit Location + 自定义属性驱动”的轻量方案，不依赖 Python 自动运行脚本。"
        "所有驱动表达式使用 Blender 内置简单表达式，打开文件无需启用 Auto Run Python Scripts。控制器必须位于 00_CTRL 集合，"
        "用户只需旋转/移动控制器或调整自定义属性即可完成测试姿态。"))
    rig_rows = [
        ["控制器", "父级", "旋转中心 / 基准", "运动轴", "范围 / 属性", "测试要求"],
        ["RIG_Turret_Yaw", "ARK9_ROOT", "(0, -0.100, 1.450)", "局部/世界 Z", "0–360° 连续；prop_turret_yaw: -180°…+180°", "转至 +35°、+90°、+180° 无穿插。"],
        ["RIG_Gun_Pitch", "RIG_Turret_Yaw", "(0, -0.850, 1.880)", "局部 X", "低俯 -10°，高仰 +20°；prop_gun_pitch: -10…+20", "在 -10° / 0° / +20° 检查炮盾与炮塔间隙。"],
        ["RIG_Gun_Recoil", "RIG_Gun_Pitch", "耳轴后侧基准", "局部 +Y 平移", "0…0.320 m；prop_recoil: 0…1", "拉满 1.0 检查炮尾与吊篮无穿插。"],
        ["RIG_RCWS_Yaw", "RIG_Turret_Yaw", "(+0.620, +0.150, 2.100)", "局部 Z", "±170°；prop_rcws_yaw: -170…+170", "全范围不与桅杆/舱盖碰撞。"],
        ["RIG_RCWS_Pitch", "RIG_RCWS_Yaw", "(+0.620, +0.150, 2.280)", "局部 X（按俯仰轴）", "-15°…+70°；prop_rcws_pitch: -15…+70", "俯仰极限不穿插底座与炮塔顶。"],
        ["RIG_Mast_Lift", "RIG_Turret_Yaw", "(-0.550, +0.550, 2.100)", "局部 Z 平移", "0…0.750 m；prop_mast_ext: 0…1", "0→2.650 m；1→3.400 m，伸缩筒不脱出。"],
        ["RIG_Bustle_Hatch", "RIG_Turret_Yaw", "(0, +1.750, 2.060)", "局部 X", "0°…95°（向后上方开启）；prop_hatch_open: 0…1", "95° 时与尾舱/桅杆无穿插。"],
        ["RIG_Drone_D01..D06_Slide", "RIG_Turret_Yaw", "各发射筒轴线", "局部 Z 平移", "0…0.180 m 弹出；prop_drone_ext: 0…1", "6 筒同时弹出 0.18 m 不顶到舱盖（舱盖需先开 ≥ 80°）。"],
        ["RIG_Wheel_<L|R>_01..07", "对应 RIG_Susp_Carrier", "各轮毂中心", "局部 X 连续旋转", "无限制；前进时正向滚转（+X）", "旋转 360° 轮辐与轮胎贴图不接缝。"],
        ["RIG_Sprocket / Idler / Roller", "RUN_Root_<L|R>", "各自中心", "局部 X 连续旋转", "无限制；与履带节距匹配", "试转 1 圈，齿与履带无严重穿插。"],
        ["RIG_Susp_Carrier_<L|R>_01..07", "RUN_Root_<L|R>", "各悬挂摆臂枢轴", "局部 Z 平移", "-0.150…+0.150 m；prop_susp_xx: -1…+1", "全行程 0.300 m；±0.225 仅作极限测试，允许履带轻微拉伸。"],
        ["RIG_Drone_XX_Prop_A..D", "50_Drones_Action", "各旋翼中心", "局部 Z 连续旋转", "无限制（动作专用）", "仅动态图与转台可选；不进入外观导出。"],
    ]
    story.append(make_table(rig_rows, [34, 25, 31, 21, 32, 33], font_size=6.85, first_col_bold=True,
                            padding_h=3.2))
    story.append(Spacer(1, 1.5 * MM))
    story.append(P(
        "<b>角度符号约定：</b>车体前向为 -Y。主炮俯仰使用 <font name='MONO' size='7.8'>RIG_Gun_Pitch.rotation_euler.x</font>，"
        "正值抬炮时需将局部 X 轴反向或使用驱动表达式 <font name='MONO' size='7.8'>-radians(prop_gun_pitch)</font>；RCWS 同理。"
        "无论采用哪种轴定义，自定义属性 <font name='MONO' size='7.8'>prop_gun_pitch</font> 与 <font name='MONO' size='7.8'>prop_rcws_pitch</font> 的读数必须“正值=抬高”。", ST_SMALL))
    story.append(P(
        "<b>驾驶/炮塔锁定：</b>本资产不建立完整车辆物理驾驶绑定；不做履带差速转向模拟。如无特殊要求，只需保证轮系可独立旋转、悬挂可上下运动、"
        "炮塔/主炮/RCWS/桅杆/尾舱盖/发射筒可独立运动即可。", ST_SMALL))
    story.append(P(
        "<b>限位与保护：</b>所有旋转/平移限位必须用 Limit Rotation / Limit Location 或驱动属性 min/max 双重限制；"
        "不要只靠自定义属性 UI 的 soft min/max 而不加约束，因为用户在 UI 中取消 soft limits 后会破坏姿态。", ST_SMALL))

    add_h2(story, "7.2", "7.2", "测试姿态与转台动画")
    story.append(P(
        "交付前必须在下列 4 个测试姿态下检查穿插、法线、材质与相机可见性，并把姿态截图或渲染存入验收记录。测试姿态不是最终渲染图，"
        "但能证明控制器按预期工作。"))
    pose_rows = [
        ["姿态编号", "姿态名称", "控制器设置", "检查重点"],
        ["POSE_A", "行驶/展示基准", "炮塔偏航 0°；主炮 0°；后坐 0；桅杆收起（prop_mast_ext=0）；尾舱盖关闭；RCWS 朝前；外挂侧甲显示", "主渲染/转台默认状态；主包络 D01–D07 必须达标。"],
        ["POSE_B", "火力射击", "炮塔 +35°；主炮 +12°；后坐 1.0；RCWS 随动；桅杆收起；外挂侧甲显示", "后坐 0.32 m 时炮尾与吊篮/舱壁不穿插；炮盾不脱出炮塔开口。"],
        ["POSE_C", "侦察/无人机展开", "炮塔 0°；桅杆伸出 1.0；尾舱盖 95°；D01–D06 弹出 0.18 m；RCWS 偏航 +45°、俯仰 +15°；1–2 架无人机在 50_Drones_Action 中展开", "桅杆升至 3.400 m；舱盖与弹出筒无穿插；RCWS 不与桅杆/盖板冲突。"],
        ["POSE_D", "运输限宽", "外挂侧甲整组隐藏；桅杆收起；舱盖关闭；炮塔/主炮朝前；悬挂名义高度", "车宽必须回到 2.600 m；全高不超过 2.650 m（桅杆收起）。"],
    ]
    story.append(make_table(pose_rows, [20, 33, 75, 48], font_size=7.25, first_col_bold=True))
    story.append(Spacer(1, 1.8 * MM))
    add_h3(story, "转台动画规范")
    story.append(B("<b>文件 / 时长：</b>动作名 <font name='MONO' size='7.8'>ANIM_ARK9_Turntable</font>；30 fps × 120 帧 = 4.0 s；首尾帧无缝循环（相机 0° 与 360° 画面一致）。"))
    story.append(B("<b>运动方式：</b>旋转相机/转台父级（而非旋转车体），相机绕 Z 轴匀速 360°；车体保持 POSE_A；炮塔、主炮、RCWS 静止；仅开启必要灯光。"))
    story.append(B("<b>输出：</b>2560×1440，PNG 序列 + H.265 MP4；可选追加 10 s 的“系统演示”：0–3 s 炮塔/主炮运动，3–6 s 桅杆升起与尾舱开启，6–10 s 无人机弹出/起飞。"))
    story.append(B("<b>导出：</b>转台动作单独存放于 <font name='MONO' size='7.8'>ANIM_ARK9_Turntable</font> NLA 或 Action，不混入静帧渲染；外观导出不携带动画（除 GLB 可选演示外）。"))
    story.append(Spacer(1, 1.0 * MM))
    story.append(callout(
        "绑定验收三条硬线",
        "① 炮塔可 360° 连续旋转且不与车体/侧甲严重穿插；② 主炮在 -10°…+20° 俯仰与 0.32 m 后坐全过程中，炮盾、炮尾、抽烟装置与炮塔开口无可见穿插；"
        "③ 桅杆 0–0.750 m 伸缩与尾舱盖 0–95° 开启互不干涉。任何一条不满足，绑定不得进入渲染阶段。",
        kind="warn"))
    story.append(Spacer(1, 1.6 * MM))
    table_title(story, "表 7-2a  绑定与动画复检清单")
    rigqa = [
        ["#", "复检项", "操作方法", "通过标准"],
        ["R-01", "控制器命名与集合", "在大纲视图搜索 RIG_ / CTRL_；检查是否全部位于 00_CTRL 或功能集合", "无重复同名、无遗漏控制器、无未归属辅助空物体。"],
        ["R-02", "原点与局部轴", "逐个选中 RIG_Turret_Yaw / RIG_Gun_Pitch / RIG_Mast_Lift", "原点坐标与 7.1 表一致；旋转轴为 Z / X / Z；缩放全为 1。"],
        ["R-03", "炮塔 360° 旋转", "设置 prop_turret_yaw = 0 / 90 / 180 / -90，绕 4 个角度查看", "与车体、外挂侧甲、舱盖无可见穿插；座圈阴影缝连续。"],
        ["R-04", "主炮俯仰与后坐", "prop_gun_pitch = -10 / 0 / +20；prop_recoil = 0 / 1", "炮管不脱出炮盾；后坐 0.320 m 时炮尾不撞击吊篮/舱壁。"],
        ["R-05", "桅杆 / 舱盖 / 发射筒", "prop_mast_ext = 1；prop_hatch_open = 1；prop_drone_ext = 1", "桅杆顶 Z=3.400 m；舱盖 95°；D01–D06 弹出 0.18 m 不穿插。"],
        ["R-06", "无脚本依赖", "在关闭 Auto Run Python Scripts 的新 Blender 会话中打开并测试", "全部驱动与限位正常生效，不出现脚本错误或失效姿态。"],
        ["R-07", "转台输出", "渲染 ANIM_ARK9_Turntable 首/中/尾 3 帧", "首尾帧无缝；主体居中；无闪烁、无材质丢失。"],
    ]
    story.append(make_table(rigqa, [12, 36, 66, 62], font_size=7.2, first_col_bold=True))


def sec8(story):
    add_section(story, "8", "08", "场景、相机、灯光与渲染")
    add_h2(story, "8.1", "8.1", "相机与构图")
    story.append(P(
        "交付渲染图统一使用 3840×2160（16:9）主分辨率；正交四视图拼版使用 3840×2880（4:3）。"
        "相机命名以 <font name='MONO' size='7.8'>CAM_</font> 开头，全部放在 <font name='MONO' size='7.8'>90_Cameras_Lights</font> 集合。"
        "相机坐标以车体地面中心为原点的世界坐标给出（X 右 / -Y 前 / Z 上）。"))
    cam_rows = [
        ["相机名", "类型 / 焦距", "位置 / 朝向", "目标点 / 画幅", "用途"],
        ["CAM_Hero_3Q", "Perspective / 50 mm，f/5.6", "位置 (-7.20, -12.80, 2.50)，朝车体中心偏前", "目标 (0.00, -1.60, 1.05)；3840×2160", "主渲染：左前 3/4，略低机位。"],
        ["CAM_Ortho_Side_R", "Orthographic / scale 12.80 m", "位置 (+20.00, -2.15, 1.70)，朝 -X", "目标 (0, -2.15, 1.70)；3840×2160", "右侧视图（车头朝屏幕左）；用于四视图拼版。"],
        ["CAM_Ortho_Top", "Orthographic / scale 12.80 m", "位置 (0, -2.15, +20.00)，朝 -Z", "目标 (0, -2.15, 1.70)；3840×2160", "顶视图；建议前向朝屏幕下或左，四视图统一。"],
        ["CAM_Ortho_Front", "Orthographic / scale 6.40 m", "位置 (0, -20.00, 1.70)，朝 +Y", "目标 (0, 0, 1.70)；3840×2160", "前视图（车头正对镜头）。"],
        ["CAM_Ortho_Rear", "Orthographic / scale 6.40 m", "位置 (0, +20.00, 1.70)，朝 -Y", "目标 (0, 0, 1.70)；3840×2160", "后视图（车尾正对镜头）。"],
        ["CAM_Detail_Turret", "Perspective / 85 mm，f/8.0", "围绕炮塔的 3/4 特写，距离约 4.5 m", "目标 (0, +0.15, 2.00)；3840×2160", "部件细节图 A 区与主炮特写。"],
        ["CAM_Detail_Gear", "Perspective / 70 mm，f/8.0", "车体右侧近景，低机位", "目标 (1.10, 0.00, 0.65)；3840×2160", "细节图 B 区：行走、悬挂、侧裙与履带。"],
        ["CAM_Cutaway_Side", "Orthographic / scale 12.80 m", "位置 (+20.00, -2.15, 1.70)，朝 -X", "目标 (0, -2.15, 1.70)；3840×2160", "内部剖视：隐藏 +X 侧外壳并使用剖切副本。"],
        ["CAM_Action_Low", "Perspective / 35 mm，f/4.0", "位置 (+6.50, -11.50, 1.10)，低机位", "目标 (0, -1.20, 1.20)；3840×2160", "动态渲染：浅滩黄昏、无人机升空。"],
    ]
    story.append(make_table(cam_rows, [32, 38, 47, 31, 28], font_size=6.95, first_col_bold=True, padding_h=3.2))
    story.append(Spacer(1, 1.6 * MM))
    story.append(B("<b>画幅与安全边距：</b>主渲染主体占画面宽度 62–72%，四边保留 ≥ 8% 安全边距；正交视图四周留 0.5 m 空白，全车不贴边、不裁切炮口/车尾。"))
    story.append(B("<b>焦距：</b>主渲染 50 mm 左右避免过强透视；动态图可用 35 mm 增强俯冲感；细节特写 70–85 mm，避免广角造成炮塔变形。"))
    story.append(B("<b>相机命名：</b>机位调整不要覆盖交付相机名；新增探索机位用 <font name='MONO' size='7.8'>CAM_Test_*</font> 并在交付前删除或移入 99 临时集合。"))

    add_h2(story, "8.2", "8.2", "灯光、渲染与合成")
    story.append(P(
        "渲染分两套灯光模板：展示棚拍（Studio）与黄昏外景（Dusk Action）。两套模板共享同一材质与模型；灯光强度、色温与曝光必须在测试渲染中校准，"
        "确保象牙白装甲不过曝、钛灰不死黑、冰蓝灯带保留色相。"))
    light_rows = [
        ["模板", "灯光设置", "环境 / 地面", "渲染参数"],
        ["Studio 棚拍（主渲染 / 套图 / 转台）", "HDRI：中性低对比 4K，强度 0.55；Key：5×5 m 面光 3500 W / 5200 K，位于相机左前上方；Fill：4×3 m 面光 1200 W / 6500 K，右前低位；Rim：6×1 m 条灯 4500 W / 7500 K，右后上方；白卡反光 8×4 m", "世界背景深灰蓝 #0E1824；地面 12×12 m 哑光深色 #161B22，Roughness 0.55 + 细噪声 0.08", "Cycles 3840×2160，512 samples，Adaptive 0.02，OIDN 降噪；Max Bounces 8（Diffuse 4 / Glossy 4 / Transmission 4 / Volume 1）；Clamp Indirect 10；Caustics 关闭。"],
        ["Dusk Action 外景（动态图）", "HDRI 黄昏 4K，强度 0.6；Sun 高度角 8°，强度 4.0，色温 4300 K，方位右后逆光；冷色天光补光面积光 6×3 m，1500 W / 8000 K，来自左前低角度", "地面：盐碱浅滩平面 40×40 m，Roughness 0.15–0.55 噪声混合，局部水洼镜面；体积雾密度 0.002、高度 0–6 m（噪声控制）；背景远山/雾可用 3D 卡片或 HDRI", "Cycles 3840×2160，512 samples，Adaptive 0.02，OIDN；Motion Blur 开（Shutter 0.5）；Volume Bounces 2；Clamp Indirect 12。"],
    ]
    story.append(make_table(light_rows, [36, 62, 44, 34], font_size=7.1, first_col_bold=True, padding_h=3.2))
    story.append(Spacer(1, 1.6 * MM))
    story.append(B("<b>EEVEE 预览：</b>2048×1152、64 TAA samples、阴影 High、Raytracing 开、Volumetric 分辨率 2；仅用于过程检查，交付图以 Cycles 为准。"))
    story.append(B("<b>合成（Compositor）：</b>Glare（Fog Glow，Threshold 1.0，Strength 0.12–0.18，仅作用于发光/高光）；轻微 Color Balance（高光偏冷、阴影偏青蓝）；Vignette 8–12%；"
                   "禁止过度 Bloom、禁止把暗部压成纯黑。"))
    story.append(B("<b>蓝图风格复刻：</b>若需重新输出结构总图，使用 Workbench 或 Line Art/Freestyle（正交相机、深海军蓝 #0C2038 背景、线稿 #E9F4FF、重点标注 #F07A2A）；"
                   "布线与尺寸文字单独在矢量软件/排版软件中叠加，不要烘进车体贴图。"))
    story.append(B("<b>输出色彩：</b>PNG 8-bit RGB（sRGB，AgX 渲染后输出）；保留 16-bit EXR 仅用于后期调色，不作为最终交付图。"))

    add_h2(story, "8.3", "8.3", "交付渲染图清单")
    out_rows = [
        ["编号", "文件名", "内容", "分辨率 / 格式", "状态"],
        ["R01", "ARK9_RENDER_HERO_3Q_4K.png", "左前 3/4 主渲染，Studio 灯光，POSE_A", "3840×2160 / PNG", "必交"],
        ["R02", "ARK9_ORTHO_4VIEW_4K.png", "四视图结构总图（侧/顶/前/后 + 尺寸与编号）", "3840×2880 / PNG", "必交（另出 SVG/PDF 图层可选）"],
        ["R03", "ARK9_CUTAWAY_INTERIOR_4K.png", "右侧正交内部剖视图，40_Interior 开启", "3840×2160 / PNG", "必交"],
        ["R04", "ARK9_DETAIL_2x2_4K.png", "A 炮塔主炮 / B 行走悬挂 / C 无人机巢桅杆 / D 乘员舱装甲", "3840×2880 / PNG", "必交"],
        ["R05", "ARK9_ACTION_DUSK_4K.png", "黄昏浅滩动态场景；POSE_C 变体（尾舱开启、无人机升空）", "3840×2160 / PNG", "必交"],
        ["R06", "ARK9_TURNTABLE_1440p.mp4", "相机 360° 转台动画，POSE_A，120 帧 30 fps", "2560×1440 / H.265 MP4 + PNG 序列", "可选"],
        ["R07", "ARK9_CLAY_WIRE_4K.png", "灰模 + 线框叠加检查图（验证拓扑/倒角/分缝）", "3840×2160 / PNG", "建议随交付"],
    ]
    story.append(make_table(out_rows, [12, 43, 58, 35, 28], font_size=7.15, first_col_bold=True,
                            col_align=["CENTER", "LEFT", "LEFT", "LEFT", "LEFT"],
                            header_align=["CENTER", "LEFT", "LEFT", "LEFT", "LEFT"]))
    story.append(Spacer(1, 1.4 * MM))
    story.append(P(
        "<b>命名版本：</b>迭代过程使用 <font name='MONO' size='7.8'>v001、v002…</font>；交付版统一 <font name='MONO' size='7.8'>v1.0</font> 并去掉临时版本号。"
        "R02 四视图拼版中的文字、尺寸线与编号必须在矢量排版中生成，禁止把本 PDF 页面直接截图后冒充渲染。", ST_SMALL))
    story.append(Spacer(1, 1.5 * MM))
    table_title(story, "表 8-3a  渲染交付复检清单（R01–R05）")
    rqa = [
        ["检查维度", "复检要求", "不合格处理"],
        ["构图与安全边距", "主体占宽度 62–72%；四边 ≥ 8% 安全边距；炮口、车尾、桅杆顶均不裁切", "调整相机焦距/距离，不移动模型，不改变 D01–D07。"],
        ["曝光与色彩", "AgX Medium High Contrast；陶瓷白保留层次；钛灰不死黑；橙色识别准确；冰蓝保留色相", "回到 8.2 灯光模板校准，禁止在合成中整体拉高对比度。"],
        ["材质与细节", "主甲板干净；倒角高光连续；分缝/螺栓清晰；橡胶履带无塑料高光；无紫色丢图", "检查材质槽、法线方向与 UV，修复后整图重渲。"],
        ["姿态与穿帮", "POSE_A 默认；主炮 0°；桅杆收起；尾舱盖关闭（动作图除外）；无部件穿插/悬浮", "用 POSE 控制器复位，检查父级与原点，必要时重新绑定。"],
        ["文件与命名", "分辨率、格式、文件名与 8.3 清单一致；交付版去 v001 等临时后缀；无多余水印", "统一重命名并重新生成 manifest；旧版本移入归档目录。"],
    ]
    story.append(make_table(rqa, [28, 98, 50], font_size=7.25, first_col_bold=True))

    fig_plate(
        story, "PLATE 04  /  DUSK ACTION RENDER TARGET",
        "图 5  ARK-9 动态渲染目标图（黄昏浅滩）",
        IMG["action"],
        "图 5  动态渲染目标：黄昏浅滩高速机动、尾舱开启、侦察无人机升空。",
        [
            "画面基调：右后/侧逆光黄昏、低机位、浅滩水雾与履带水花；不要出现爆炸、火光或真实部队标识。",
            "动态图中尾舱盖需开启、无人机巢可见、2 架无人机在车体左上方起飞；车体其余部分保持 POSE_A 造型，侧裙外甲展开。",
            "该图承担“氛围与使用场景”说明，不作为尺寸依据；尾部散热格栅与侧裙下部可适当增加泥水与湿润高光，但上半部装甲保持干净。",
            "灯光与渲染设置见 8.2 的 Dusk Action 模板；合成时控制体积雾与 Bloom，避免主体轮廓被雾气吞没。",
        ], max_h_mm=126)


def sec9(story):
    add_section(story, "9", "09", "建模流程、验收与交付")
    add_h2(story, "9.1", "9.1", "阶段计划与工时")
    story.append(P(
        "建议按 10 个阶段推进，每个阶段结束设置可视化检查点；工时以具备中级以上 Blender 硬表面经验的建模师估算，不含渲染排队与反复修改时间。"
        "推荐在阶段 P1、P3、P5、P7、P9 结束后各安排一次评审并冻结对应版本。"))
    plan_rows = [
        ["阶段", "工作内容", "关键产出", "估算工时", "里程碑 / 评审点"],
        ["P0 准备", "收集 5 张参考图；建立 REF 四视图；确认单位、坐标轴、集合与命名；搭建相机模板", "ARK9_MASTER.blend 骨架、参考图对齐", "2 h", "—"],
        ["P1 粗模", "按 D01–D20 与 8 个轮廓控制点搭建车体、炮塔、主炮、行走机构体块；锁定剪影与比例", "Blockout 场景，包络误差 ≤ 20 mm", "8 h", "M1 粗模评审（冻结体量与包络）"],
        ["P2 一级体块", "车体、首上装甲、翼子板、炮塔基体与楔形装甲、尾舱外壳、主炮分段", "一级体块 LOD0，主要分缝成形", "16 h", "—"],
        ["P3 行走与履带", "7 轮/侧、主动/诱导/托带轮、摆臂、油压/电磁作动器、履带 74 节/侧、侧裙 6 段/侧", "完整行走机构、履带阵列", "12 h", "M2 外形冻结评审（轮廓/行走/炮塔）"],
        ["P4 二级细节", "RCWS、桅杆、AESA、APS、烟幕、无人机巢、格栅、舱盖、灯带、拖钩、螺栓与倒角", "外观 LOD0 全细节（面数 ≤ 2.2M）", "18 h", "—"],
        ["P5 内构（可选）", "乘员舱 3 座椅、全景屏、装弹机转盘、动力电堆/电池/电机/冷却、剖切面", "40_Interior 集合（≤ 400k tris）", "12 h", "M3 细节冻结评审（外观 + 内构）"],
        ["P6 UV 与材质", "UV0 展开与 Texel Density、4K 图集、Trim Sheet、PBR 材质库、旧化节点与贴花", "完整材质资产、烘焙贴图", "12 h", "—"],
        ["P7 绑定与测试", "层级、原点、Limit 约束、驱动属性、4 个测试姿态、转台 Action", "ARK9_RIG 完成，POSE_A–D 通过", "8 h", "M4 绑定与材质评审"],
        ["P8 渲染", "Studio / Dusk 两套灯光、相机、Cycles 设置、R01–R05 渲染与合成", "5 张必交渲染图 + 可选转台", "10 h", "—"],
        ["P9 验收与导出", "验收检查表、LOD1/2 烘焙与导出、碰撞代理、manifest、打包与归档", "最终交付包 v1.0", "4 h", "M5 最终验收（签字/交付）"],
        ["合计", "不含渲染排队等待与需求变更", "—", "102 h（≈ 13 人日）", "建议预留 15% 缓冲（≤ 117 h）"],
    ]
    story.append(make_table(plan_rows, [24, 63, 43, 19, 27], font_size=7.15, first_col_bold=True,
                            col_align=["LEFT", "LEFT", "LEFT", "CENTER", "LEFT"],
                            header_align=["LEFT", "LEFT", "LEFT", "CENTER", "LEFT"]))
    story.append(Spacer(1, 1.5 * MM))
    story.append(P(
        "<b>阶段门禁：</b>前一个里程碑未通过，不进入下一阶段。特别是 P1/M1 的包络与剪影、P3/M2 的行走数量、P7/M4 的炮塔/主炮/桅杆运动测试，"
        "一旦后期返工成本极高。每次评审必须保留带日期的截图或渲染，与模型版本一并登记。", ST_SMALL))

    add_h2(story, "9.2", "9.2", "验收检查表")
    story.append(P(
        "交付前逐项勾选下表；“验收标准”列为硬性要求。任一项不通过即视为未完成，需修复后重新验收。建议将本表复制为项目 QA 记录并在签字页归档。"))
    qa = [
        ["#", "检查项", "验收标准", "检验方法"],
        ["01", "单位与缩放", "Unit Scale = 1.0，1 BU = 1 m；所有对象 Scale = (1,1,1)", "N 面板 / 批量检查"],
        ["02", "坐标与原点", "-Y 前 / +X 右 / +Z 上；ARK9_ROOT 在 (0,0,0)；对称面 X=0", "视图 + 坐标检查"],
        ["03", "主包络尺寸", "全长 11.30 ± 0.02；车体 7.00 ± 0.02；车宽 2.60/3.60 ± 0.02；高 2.10 ± 0.015 m", "包围盒 / MeasureIt"],
        ["04", "桅杆与 RCWS 高度", "桅杆 2.65（收）/ 3.40（升）m；RCWS 顶 2.52 m（± 0.010 m）", "顶点 Z 极值"],
        ["05", "行走机构数量", "每侧 7 负重轮 + 1 主动轮 + 1 诱导轮 + 4 托带轮；位置符合 D15–D18", "大纲视图 + 坐标"],
        ["06", "履带", "每侧 74 ± 1 节；节距 0.152 ± 0.001 m；整圈闭合无明显缝隙/重叠", "统计 + 近景检查"],
        ["07", "侧裙与外挂侧甲", "基础侧裙 6 段/侧，缝 50 mm；外挂侧甲 4 块/侧，X 外表面 ±1.800", "测量 + 计数"],
        ["08", "炮塔与主炮基准", "座圈中心 (0,-0.100,1.450) ± 0.005；耳轴 (0,-0.850,1.880) ± 0.005；炮口 Y=-7.800 ± 0.010", "空物体坐标 + 顶点"],
        ["09", "尾舱与无人机巢", "6 个发射筒 2×3，Ø0.220，筒心符合 4.4；舱盖铰链 (0,1.750,2.060)；开启 0–95° 无穿插", "姿态测试"],
        ["10", "顶部设备数量", "AESA 4 面；APS 2 组×4 管；烟幕 12 管（6/侧）；告警 6 个", "大纲计数 + 渲染检查"],
        ["11", "可动限位", "炮塔 360°；主炮 -10°…+20°；后坐 0–0.32 m；RCWS ±170° / -15°…+70°；桅杆 0–0.75 m", "POSE_A–D 测试"],
        ["12", "命名规范", "0 个默认名（Cube/Empty 等）；0 个无意 .001 后缀；符合 3.2 正则", "大纲搜索 + 脚本"],
        ["13", "拓扑", "封闭外壳无非流形；无零面积面；曲面无 n-gon；无反向法线；倒角全部 > 0", "Mesh Analysis / 选择工具"],
        ["14", "修改器", "导出副本中 Mirror/Bevel/Array/Geometry Nodes 已应用；无报错修改器", "Apply All + 重新打开"],
        ["15", "面数预算", "LOD0 ≤ 2.20M tris（目标 1.90M）；内构 ≤ 400k；LOD1 220–300k；LOD2 60–80k；碰撞 ≤ 1k", "Statistics / 导出统计"],
        ["16", "UV 与贴图", "Texel Density 偏差 ≤ ±10%；UV0 无重叠；4K 图集与 Trim Sheet 规范；无缺失贴图", "Checker + UV 工具"],
        ["17", "材质", "12 个标准材质齐全；Principled 参数符合 6.1；发光强度 8；无对象级参数覆盖；无紫色丢图", "材质预览 + 节点检查"],
        ["18", "渲染交付", "R01–R05 必交图齐全、分辨率正确、无穿帮/无噪点/无过曝；POSE_A 默认", "图像检查 + 文件清单"],
        ["19", "导出文件", ".blend 打包；GLB/FBX 可回读；面数/材质/包围盒与 .blend 一致；坐标轴转换已记录", "重新导入校验"],
        ["20", "文件卫生", "无绝对外部路径；Purge Orphans 后 0 孤立数据；99_Export_Temp 为空；80_Reference 不渲染不导出", "File > Clean Up + 导出检查"],
    ]
    story.append(make_table(qa, [10, 31, 90, 45], font_size=7.05, first_col_bold=True,
                            col_align=["CENTER", "LEFT", "LEFT", "LEFT"], padding_v=2.15))
    story.append(Spacer(1, 1.2 * MM))
    story.append(P(
        "<b>验收抽样：</b>除程序化检查外，验收人必须亲自打开 .blend 检查：① 炮塔旋转 360°；② 主炮俯仰 -10° 与 +20°；③ 桅杆升至最高；"
        "④ 隐藏 LOD0 查看 LOD1；⑤ 随机抽查 3 个对象命名与材质。只提交渲染图、不提交可编辑 .blend 的交付不予通过。", ST_SMALL))

    add_h2(story, "9.3", "9.3", "导出、版本与文件包")
    story.append(P(
        "最终交付包按“源文件—导出模型—贴图—渲染图—文档”五层组织。所有路径使用相对路径；交付前在另一台未安装任何插件的 Blender 环境中试开，"
        "确认无缺失贴图、无插件依赖与无脚本报错。"))
    deliv_rows = [
        ["目录 / 文件", "内容", "规格与说明"],
        ["01_Blender/ARK9_MASTER_v1.0.blend", "主工程：外观 LOD0 + 40_Interior + 控制器 + 相机灯光 + 参考图（80_Reference）", "Blender 4.2 LTS+；Pack Resources；Purge Orphans；主场景 ARK9_MASTER；默认 POSE_A。"],
        ["02_Export/ARK9_LOD1.glb、ARK9_LOD2.glb", "实时模型导出", "glTF 2.0 Binary；Include UV/Normal/Tangent/Materials；Apply Modifiers；无相机灯光；+Y Up（按 glTF 规范自动变换）。"],
        ["02_Export/ARK9_LOD1.fbx、ARK9_LOD2.fbx", "通用交换导出", "FBX 7.4；Scale 1.0；-Z Forward / Y Up（按接收引擎确认）；Apply Modifiers；保留层级命名；无动画。"],
        ["02_Export/ARK9_COLLISION.glb", "碰撞代理", "≤ 1k tris；仅凸包/盒体；不导出材质。"],
        ["03_Textures/LOD0、LOD1、LOD2", "PBR 贴图集", "LOD0 4K/2K、LOD1 2K、LOD2 1K；BC/N/ORM/E 通道；命名 T_ARK9_<Set>_<Map>_<Res>.png。"],
        ["04_Renders/", "R01–R05 必交图 + R06/R07 可选", "PNG 8-bit sRGB / H.265 MP4；命名见 8.3；交付版去临时版本号。"],
        ["05_Docs/ARK-9_棱镜_Blender建模设计说明书.pdf", "本说明书（含签字页）", "REV 1.0；PDF/A 或标准 PDF；与模型版本 v1.0 对应。"],
        ["manifest.json", "机器可读交付清单", "记录版本、文件哈希、tris/verts/材质/贴图、bbox、坐标转换、导出日期与操作者。"],
    ]
    story.append(make_table(deliv_rows, [63, 48, 65], font_size=7.15, first_col_bold=True))
    story.append(Spacer(1, 1.6 * MM))
    add_h3(story, "版本控制与提交约定")
    story.append(B("<b>仓库与分支：</b>Blender 主工程、导出模型、贴图与渲染图使用 Git + Git LFS 管理；<font name='MONO' size='7.8'>main</font> 仅接受经评审的里程碑提交；工作分支命名 <font name='MONO' size='7.8'>model/hull-armor</font>、<font name='MONO' size='7.8'>rig/turret</font> 等。"))
    story.append(B("<b>提交信息：</b><font name='MONO' size='7.8'>feat(model): lock hull envelope to D01-D14</font>、<font name='MONO' size='7.8'>feat(rig): add gun pitch limit and recoil driver</font>、<font name='MONO' size='7.8'>fix(mat): correct ceramic white roughness</font>；每次提交仅包含一个主题。"))
    story.append(B("<b>标签：</b><font name='MONO' size='7.8'>v1.0-model</font> 对应最终交付；标签说明中记录 .blend 哈希与渲染图版本；不覆盖历史标签。"))
    story.append(B("<b>备份：</b>每日收工前保存并提交一次 LFS 快照；重大修改前另存 <font name='MONO' size='7.8'>ARK9_MASTER_YYYYMMDD_pre<stage>.blend</font> 到备份目录，保留最近 5 个版本。"))
    story.append(Spacer(1, 1.2 * MM))
    story.append(callout(
        "不要做的四件事（导出前）",
        "① 不要把 40_Interior / 50_Drones_Action / 80_Reference 一起导出到 GLB；② 不要带未应用的 Geometry Nodes 履带或数组；"
        "③ 不要保留下载自网络的真实标识、枪械品牌或不一致比例；④ 不要在场景中保留绝对路径贴图或未打包的 4K 纹理。",
        kind="warn"))


def appendix_a(story):
    add_section(story, "A", "A", "附录 A  结构总图 01–16 部位索引")
    story.append(P(
        "下表将结构总图（图 1）中的 01–16 编号映射到具体部件、尺寸/数量与建模操作。编号仅用于图纸阅读，不参与对象命名；"
        "对象命名仍按 3.2 节的语义规则执行。"))
    rows = [
        ["编号", "部位名称", "尺寸 / 数量", "建模操作与验收要点"],
        ["01", "炮口制退 / 消焰器", "长 0.420；最大 Ø0.340；三室；12 颗 M8", "按 G6 建模；三腔侧窗贯通但不可完全切穿炮管；炮口中心 Y=-7.800。"],
        ["02", "140 mm 身管 + 热护套", "外露段 6.250；Ø0.190→Ø0.165；8 道环缝", "G3；轴线与耳轴同轴（X=0,Z=1.880）；每道环缝宽 2 mm、深 1 mm。"],
        ["03", "抽烟装置与加强箍", "抽烟 Ø0.260×0.480；加强箍 2 道 0.070×Ø0.215", "G4/G5；位置 Y=-4.150、-3.050、-5.450；与身管平滑过渡。"],
        ["04", "炮盾、摇架与后坐护套", "Ø0.300×0.850；后坐 0.320", "G2 固定；G1/G3–G6 装在 RIG_Gun_Recoil；检查 ±20° 俯仰间隙。"],
        ["05", "炮塔正面楔形装甲", "2 块，单块约 0.95×0.85×0.22", "对称布置，X=0 留 10 mm 缝；前倾 20°–30°；与炮塔基体不得共面闪烁。"],
        ["06", "升降式光电/雷达综合桅杆", "基座 Ø0.280×0.200；行程 0.750；头 0.380×0.300×0.280", "RIG_Mast_Lift；收起 2.650 / 升起 3.400；3 个光学窗朝 -Y。"],
        ["07", "30 mm 遥控武器站", "基座 Ø0.560×0.180；炮管 1.200；备弹 200 待发", "RIG_RCWS_Yaw/Pitch；俯仰 -15°…+70°；不与桅杆/尾舱盖碰撞。"],
        ["08", "炮塔有源相控阵雷达（AESA）", "4 面，单面 0.360×0.240×0.035；上倾 10°", "四角布置；细网格介质罩；不发光；不得高出炮塔顶轮廓过多。"],
        ["09", "激光告警与多光谱窗口", "6 个 Ø0.070 八边形窗口", "4 个炮塔角 + 2 个车尾；齐平嵌入；材质 M_ARK9_Glass_Optics。"],
        ["10", "炮塔尾舱（无人机巢/弹药/格栅）", "X=±0.950；Y=+0.850…+2.150；Z=1.560…2.060", "见 4.4；6 联发射筒 2×3；尾部格栅 2×9；快换吊耳 4 个。"],
        ["11", "电磁主动悬挂负重轮组", "7 轮/侧；Ø0.620；Z=0.360；间距 0.720", "双轮缘 + 中央槽；轮毂 8 颗 M10；RIG_Susp_Carrier ±0.150 m。"],
        ["12", "宽幅静音复合履带", "宽 0.635；厚 0.046；节距 0.152；74 ± 1 节/侧", "Geometry Nodes 沿闭合曲线均布；导出前 Realize；LOD1 用连续带 + 法线。"],
        ["13", "后置主动轮与电传动总成", "12 齿；节圆 Ø0.588；外径 0.640；中心 Y=+2.950", "齿形与履带节距匹配；终传动轮毂 Ø0.280；旋转轴 X。"],
        ["14", "六段式复合侧裙 / 外挂侧甲", "6 段/侧，每段 1.100×0.600；外挂 4 块/侧", "基础侧裙在 X=±1.275 内；外挂侧甲外表面 X=±1.800；段间 50 mm 缝。"],
        ["15", "尾舱快换任务模块", "模块 0.840×0.600×0.500；4 颗 M10 快锁", "含 6 个发射筒与锁扣；整体可吊换；与两侧弹药舱留 4 mm 安装缝。"],
        ["16", "尾部动力舱散热格栅", "尾部主格栅 1.40×0.30（2×9 叶片）；顶格栅 2 组", "叶片厚 0.012、间距 0.032、下倾 25°；内腔深 0.060；后部 Y=+2.150 处齐平。"],
    ]
    story.append(make_table(rows, [12, 35, 56, 73], font_size=7.3, first_col_bold=True,
                            col_align=["CENTER", "LEFT", "LEFT", "LEFT"]))


def appendix_b(story):
    add_section(story, "B", "B", "附录 B  关键尺寸与控制器速查")
    story.append(P("本页为建模/绑定过程中的桌面速查页，完整约束见正文。"))
    left_rows = [
        ["关键尺寸", "数值"],
        ["车体长 / 全长", "7.000 / 11.300 m"],
        ["车宽 运输 / 战斗", "2.600 / 3.600 m"],
        ["全高 炮塔顶 / 桅杆", "2.100 / 3.400 m"],
        ["桅杆收起高度", "2.650 m"],
        ["主甲板 / 离地间隙", "1.450 / 0.450 m"],
        ["炮塔座圈 C", "(0, -0.100, 1.450)  Ø1.900"],
        ["炮耳轴 G", "(0, -0.850, 1.880)"],
        ["炮口端点", "(0, -7.800, 1.880)"],
        ["负重轮", "7/侧  Ø0.620  Z=0.360  ΔY=0.720"],
        ["主动轮 / 诱导轮", "Y=+2.950 / -2.950  Z=0.560"],
        ["履带", "宽 0.635  节距 0.152  74±1 节/侧"],
    ]
    right_rows = [
        ["控制器 / 属性", "范围 / 说明"],
        ["RIG_Turret_Yaw", "Z 轴 0–360°"],
        ["RIG_Gun_Pitch", "-10°…+20°（prop_gun_pitch）"],
        ["RIG_Gun_Recoil", "+Y 平移 0…0.320（prop_recoil）"],
        ["RIG_RCWS_Yaw / Pitch", "±170° / -15°…+70°"],
        ["RIG_Mast_Lift", "Z 平移 0…0.750（prop_mast_ext）"],
        ["RIG_Bustle_Hatch", "X 轴 0…95°（prop_hatch_open）"],
        ["RIG_Drone_D01..D06", "Z 弹出 0…0.180（prop_drone_ext）"],
        ["RIG_Susp_Carrier", "Z 平移 ±0.150（prop_susp_*）"],
        ["RIG_Wheel_*", "X 轴连续旋转，前进正向 +X"],
        ["材质库", "12 个 M_ARK9_* 标准材质"],
        ["默认姿态", "POSE_A（行驶/展示基准）"],
    ]
    lt = make_table(left_rows, [41, 47], font_size=7.4, first_col_bold=True)
    rt = make_table(right_rows, [39, 49], font_size=7.4, first_col_bold=True)
    outer = Table([[lt, rt]], colWidths=[88 * MM, 88 * MM], hAlign="LEFT")
    outer.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                               ("LEFTPADDING", (0, 0), (0, 0), 0), ("RIGHTPADDING", (0, 0), (0, 0), 2 * MM),
                               ("LEFTPADDING", (1, 0), (1, 0), 2 * MM), ("RIGHTPADDING", (1, 0), (1, 0), 0),
                               ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    story.append(outer)
    story.append(Spacer(1, 5 * MM))
    story.append(callout(
        "三句话记住 ARK-9",
        "① 7.0 m 楔形车体 + 扁平箭头形无人炮塔，炮口到车尾 11.30 m，炮塔顶 2.10 m；"
        "② 每侧 7 个负重轮 + 6 段基础侧裙 + 74 节履带，炮塔座圈中心 (0,-0.100,1.450)，炮耳轴 (0,-0.850,1.880)；"
        "③ 主炮 -10°…+20°、后坐 0.32 m，炮塔 360°，桅杆 0–0.75 m，尾舱盖 0–95°，6 联无人机巢与 8 联 APS 不得删减。",
        kind="info"))
    story.append(Spacer(1, 7 * MM))
    story.append(Paragraph("交付签核", ParagraphStyle("sign", fontName="YHB", fontSize=12, leading=16,
                                                   textColor=C_NAVY, spaceAfter=3)))
    story.append(P("本说明书对应 ARK-9「棱镜」主战坦克 v1.0 建模交付。以下角色完成检查并签字后，资产可进入渲染、导出与归档。", ST_SMALL))
    sign_rows = [
        ["角色", "检查范围", "姓名 / 日期", "签字"],
        ["建模负责人", "包络、拓扑、命名、LOD、导出", "", ""],
        ["材质 / 着色", "UV、PBR、旧化、颜色管理", "", ""],
        ["绑定 / 动画", "控制器、限位、POSE_A–D、转台", "", ""],
        ["渲染 / 合成", "相机、灯光、R01–R05 交付图", "", ""],
        ["项目验收", "全表 QA、文件包、版本标签", "", ""],
    ]
    data = [[tcell(c, ST_TABLE_HEAD if i == 0 else None) for c in r] for i, r in enumerate(sign_rows)]
    st = Table(data, colWidths=[30 * MM, 64 * MM, 44 * MM, 38 * MM], rowHeights=[9 * MM] + [11 * MM] * 5, hAlign="LEFT")
    sstyle = [
        ("BACKGROUND", (0, 0), (-1, 0), C_NAVY),
        ("GRID", (0, 0), (-1, -1), 0.4, C_BORDER),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("BACKGROUND", (0, 1), (0, -1), C_LIGHT),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ]
    st.setStyle(TableStyle(sstyle))
    story.append(st)


# ----------------------------------------------------------------------------
# Build
# ----------------------------------------------------------------------------
class SpecDoc(BaseDocTemplate):
    def __init__(self, filename, page_map, **kw):
        super().__init__(filename, pagesize=A4, leftMargin=FRAME_LEFT, rightMargin=FRAME_LEFT,
                         topMargin=297 * MM - FRAME_TOP, bottomMargin=FRAME_BOTTOM,
                         title="ARK-9「棱镜」主战坦克 · Blender 建模设计说明书",
                         author="ARK-9 概念设计组", subject="Blender 建模执行规格 REV 1.0",
                         creator="ReportLab / ARK-9 Design Pipeline", **kw)
        self.page_map = dict(page_map)
        cover_frame = Frame(0, 0, 10, 10, id="cover", leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        body_frame = Frame(FRAME_LEFT, FRAME_BOTTOM, CONTENT_W, FRAME_H, id="body",
                           leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        self.addPageTemplates([
            PageTemplate(id="cover", frames=[cover_frame], onPage=draw_cover),
            PageTemplate(id="body", frames=[body_frame], onPage=draw_body_page),
        ])

    def afterFlowable(self, flowable):
        if isinstance(flowable, TocMark):
            self.page_map[flowable.key] = self.page


def build_story(page_map):
    story = [NextPageTemplate("body"), PageBreak()]
    front_matter(story, page_map)
    sec1(story)
    sec2(story)
    sec3(story)
    sec4(story)
    sec5(story)
    sec6(story)
    sec7(story)
    sec8(story)
    sec9(story)
    appendix_a(story)
    appendix_b(story)
    return story


def build_once(out_path, page_map, total_pages):
    global TOTAL_PAGES
    TOTAL_PAGES = total_pages
    doc = SpecDoc(str(out_path), page_map)
    doc.build(build_story(page_map))
    return doc.page_map


def finalize_pdf(src_pdf, out_pdf, page_map):
    doc = fitz.open(str(src_pdf))
    toc = []
    for key, lvl, label in TOC_SPEC:
        if key in page_map:
            toc.append([1 if lvl == 0 else 2, label.replace("  ", " "), int(page_map[key])])
    doc.set_toc(toc)
    doc.set_metadata({
        "title": "ARK-9「棱镜」主战坦克 · Blender 建模设计说明书",
        "author": "ARK-9 概念设计组",
        "subject": "Blender 建模执行规格 REV 1.0（ARK9-BMD-001）",
        "keywords": "ARK-9, 棱镜, Blender, 硬表面建模, 科幻坦克, 建模规范, PBR, LOD",
        "creator": "ReportLab / ARK-9 Design Pipeline",
        "producer": "PyMuPDF",
    })
    doc.save(str(out_pdf), garbage=4, deflate=True)
    doc.close()


def main():
    print("Pass 1 ...")
    m1 = build_once(TMP_PDF, {}, 0)
    d = fitz.open(str(TMP_PDF))
    total = d.page_count
    d.close()
    print("  pages:", total, "mapped:", len(m1))
    missing = [k for k, _, _ in TOC_SPEC if k not in m1]
    if missing:
        print("  WARNING missing TOC keys:", missing)
    print("Pass 2 ...")
    m2 = build_once(TMP_PDF, m1, total)
    d = fitz.open(str(TMP_PDF))
    total2 = d.page_count
    d.close()
    if m2 != m1 or total2 != total:
        print("Pass 3 ... (pagination changed)", total, "->", total2)
        m3 = build_once(TMP_PDF, m2, total2)
        m2, total = m3, total2
    finalize_pdf(TMP_PDF, OUT_PDF, m2)
    print("Done:", OUT_PDF, "pages:", total, "size:", OUT_PDF.stat().st_size)
    return m2, total


if __name__ == "__main__":
    main()