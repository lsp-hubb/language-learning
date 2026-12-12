"""
favorites_png_export.py — 集中视图图片导出（PDF 排版 → PNG → ZIP）

提供两条路径：
  1. export_favorites_png_zip()：仅「句子」（旧接口 /api/export-favorites-images 用）；
  2. export_marked_png_zip()：按界面顺序导出「批注 → 重点 → 句子 → 原文」四块；
     批注章节页面双栏、按正文顺序列优先铺开，每张卡片内原文与注释上下同列；
     原文片段按最终视频正文画面样式（白底深灰 / 两端对齐 / 行高 1.8）排版，
     并把 highlight / underline 批注、收藏句、手画红线按段内字符区间投影成
     红色粗体 / 红色下划线 / 浅蓝底深蓝字 / 红粗或下划线。

两条路径都复用 notes_pdf_export 的 PDF 排版能力，再由 PyMuPDF 逐页栅格化为 PNG，
最后在内存里打包 ZIP。这样天然继承 reportlab 的分页，不会像 DOM 截图那样漏掉
滚动区外 / 后续页的内容。依赖：PyMuPDF + reportlab（与现有 PDF 服务相同，无新增包）。
"""
import io
import os
import zipfile
from typing import Any, Dict, Optional

import fitz  # PyMuPDF
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import Color
from reportlab.lib.enums import TA_JUSTIFY, TA_LEFT
from reportlab.lib.pagesizes import A4, letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (
    BaseDocTemplate, Frame, KeepTogether, PageTemplate, Paragraph, Spacer, Table, TableStyle,
)
import reportlab.platypus.paragraph as _rl_paragraph

from notes_pdf_export import (
    CJK_RE,
    DEFAULTS,
    _annotation_items,
    _ensure_cjk,
    _esc,
    _favorite_items,
    _layout_part,
    _markup_cjk,
    _marked_items,
    _normalize_quotes,
    _normalize_text,
    _pick_options,
)

DEFAULT_SCALE = 2.0
MIN_SCALE = 1.0
MAX_SCALE = 3.0

SECTION_LABELS = {
    "annotations": "批注",
    "marked": "重点",
    "favorites": "句子",
    "source": "原文",
}


def _normalize_scale(options: Optional[dict]) -> float:
    raw = (options or {}).get("scale", DEFAULT_SCALE)
    try:
        scale = float(raw)
    except (TypeError, ValueError):
        scale = DEFAULT_SCALE
    return max(MIN_SCALE, min(MAX_SCALE, scale))


def _ensure_ipa_latin_font(bold: bool = False) -> str:
    """注册覆盖 IPA 音标的西文字体（常规 / 粗体）；失败时退回 Helvetica。

    reportlab 内置 Helvetica 缺 IPA（ː / ə / ɪ 等），STSong-Light 更缺，
    所以批注卡片正文的非中文段改用系统 Arial（实测覆盖常用 IPA 码位）。
    """
    name = "IPA-Latin-Bold" if bold else "IPA-Latin"
    if name in pdfmetrics.getRegisteredFontNames():
        return name
    candidates = (
        (r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
         "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold
         else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
    )
    for path in candidates[0]:
        if not os.path.isfile(path):
            continue
        try:
            pdfmetrics.registerFont(TTFont(name, path))
            return name
        except Exception:
            continue
    return "Helvetica-Bold" if bold else "Helvetica"


def _add_footers(doc: fitz.Document) -> None:
    """整份产物连续页码，页脚写「第 x / y 页」。"""
    total = doc.page_count
    for i, page in enumerate(doc):
        x = page.rect.width - 130
        y = page.rect.height - 30
        label = f"第 {i + 1} / {total} 页"
        try:
            page.insert_text((x, y), label, fontname="china-s", fontsize=9,
                             color=(0.55, 0.55, 0.55))
        except Exception:
            # 老版本 PyMuPDF 可能没有内置 CJK 字体名，退回 ASCII 页码
            page.insert_text((x, y), f"{i + 1} / {total}", fontsize=9,
                             color=(0.55, 0.55, 0.55))


def _zip_pages(doc: fitz.Document, prefixes: list) -> bytes:
    """按 prefixes 把 PDF 页逐页写成 PNG 并打包；prefixes 与页一一对应。"""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for page, prefix in zip(doc, prefixes):
            pix = page.get_pixmap(matrix=fitz.Matrix(prefix[0], prefix[1]), alpha=False)
            zf.writestr(f"{prefix[2]}_第{prefix[3]:02d}页.png", pix.tobytes("png"))
    return buf.getvalue()


def _wrap_plain(text: str, width: float, latin_font: str, size: float,
                cjk_font: str, cjk_ok: bool) -> list:
    """按像素宽度把纯文本拆成行，保留显式换行；中英文分别按实际字体测宽。"""
    lines = []
    for raw in _normalize_text(text).replace("\r\n", "\n").split("\n"):
        if not raw:
            lines.append("")
            continue
        cur, cur_w = "", 0.0
        for ch in raw:
            font = cjk_font if (cjk_ok and CJK_RE.match(ch)) else latin_font
            w = pdfmetrics.stringWidth(ch, font, size)
            if cur and cur_w + w > width:
                lines.append(cur)
                cur, cur_w = ch, w
            else:
                cur += ch
                cur_w += w
        lines.append(cur)
    return lines


def _layout_annotations_with_notes(part: Dict[str, Any], opt: Dict[str, Any]) -> bytes:
    """批注片段：页面双栏，按正文顺序列优先铺开；每条卡片内被标注内容与注释上下同列。

    左、右两个 frame 交给 reportlab 自动流动：左栏填满再进右栏，满页再翻页；
    单条卡片用 KeepTogether 包住，能整条放下就不拆到另一栏 / 另一页。
    被标注内容统一用淡黄底高亮（含原 underline 类型，不画下划线），粗体；
    注释内容（note）纯黑字、无高亮底色、保留原有换行。
    note 必须画进页面像素，不能只写进 PDF 注释 /Contents，否则 PNG 看不到卡片内容。
    """
    items = part.get("items") or []
    base_w, base_h = letter if opt["page_size"] == "letter" else A4
    page_w, page_h = base_w, base_h
    left = opt["margin_x"]
    frame_w = page_w - left * 2
    frame_h = page_h - opt["margin_top"] - opt["margin_bottom"]

    cjk_font = opt["cjk_font"]
    sample = [part.get("title") or ""]
    sample += [str(it.get("text") or "") + str(it.get("note") or "") for it in items]
    cjk_ok = any(CJK_RE.search(s or "") for s in sample) and _ensure_cjk(cjk_font)
    # 非中文段（含 IPA 音标）用注册过的 Arial，避免 Helvetica / STSong-Light 缺字形变黑框
    latin_font = _ensure_ipa_latin_font()
    latin_bold_font = _ensure_ipa_latin_font(bold=True)

    def markup(t: str, preserve_breaks: bool = False) -> str:
        normalized = _normalize_text(t)
        if preserve_breaks:
            normalized = normalized.replace("\r\n", "\n").replace("\r", "\n")
        esc = _esc(normalized)
        if preserve_breaks:
            esc = esc.replace("\n", "<br/>")
        return _markup_cjk(esc, cjk_font) if cjk_ok else esc

    fs = opt["font_size"]
    section_style = ParagraphStyle(
        "ans", fontName=opt["bold_font"], fontSize=opt["section_font_size"],
        leading=opt["section_font_size"] * 1.35, spaceAfter=14)
    gap = 16
    col_w = (frame_w - gap) / 2
    annot_style = ParagraphStyle(
        "bannot", fontName=latin_bold_font, fontSize=fs, leading=fs * 1.55,
        alignment=TA_LEFT, textColor=Color(0, 0, 0),
        underlineColor=Color(0.86, 0.16, 0.16), underlineWidth=1.2,
        wordWrap="CJK" if cjk_ok else None)
    note_style = ParagraphStyle(
        "bnote", fontName=latin_font, fontSize=fs - 3, leading=(fs - 3) * 1.55,
        alignment=TA_LEFT, textColor=Color(0, 0, 0),
        wordWrap="CJK" if cjk_ok else None)

    # 标题只画在第一页顶部；两个栏 frame 都从标题下方开始，左右起点齐平
    title_para = Paragraph(markup(part.get("title") or ""), section_style) if opt["show_title"] else None
    title_h = (title_para.wrap(frame_w, frame_h)[1] + section_style.spaceAfter) if title_para else 0.0
    content_top = page_h - opt["margin_top"] - title_h
    content_h = frame_h - title_h

    buf = io.BytesIO()
    doc = BaseDocTemplate(buf, pagesize=(page_w, page_h),
                          leftMargin=0, rightMargin=0, topMargin=0, bottomMargin=0)

    def draw_title(canvas, canvas_doc):
        if title_para is None or canvas_doc.page != 1:
            return
        canvas.saveState()
        title_para.drawOn(canvas, left, content_top)
        canvas.restoreState()

    frames = [
        Frame(left, opt["margin_bottom"], col_w, content_h, id="col-left",
              leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0),
        Frame(left + col_w + gap, opt["margin_bottom"], col_w, content_h, id="col-right",
              leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0),
    ]
    doc.addPageTemplates([PageTemplate(id="main", frames=frames, onPage=draw_title)])

    # 顺序卡片：左栏填满自动进右栏；每张卡片内部「被标注内容 + note」上下同列
    story: list = []
    for idx, it in enumerate(items):
        annot_lines = _wrap_plain(
            it.get("text") or "", col_w - 14, latin_bold_font, fs, cjk_font, cjk_ok)
        note_lines = _wrap_plain(
            it.get("note") or "暂无注释", col_w - 14, latin_font, fs - 3, cjk_font, cjk_ok)

        rows = []
        for line in annot_lines:
            txt = _esc(line)
            if cjk_ok:
                txt = _markup_cjk(txt, cjk_font)
            rows.append([Paragraph(txt, annot_style)])
        for line in note_lines:
            txt = _esc(line)
            rows.append([Paragraph(_markup_cjk(txt, cjk_font) if cjk_ok else txt, note_style)])
        if not rows:
            rows = [[""]]

        table = Table(rows, colWidths=[col_w], splitByRow=1)
        tstyle = [
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 7),
            ("RIGHTPADDING", (0, 0), (-1, -1), 7),
            ("TOPPADDING", (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ]
        annot_last = max(0, len(annot_lines) - 1)
        # 批注卡片统一高亮：所有类型（含 underline）都铺淡黄底，不画下划线
        tstyle.append(("BACKGROUND", (0, 0), (0, annot_last),
                       Color(1, 0.96, 0.72)))
        table.setStyle(TableStyle(tstyle))

        card = [table]
        if idx < len(items) - 1:
            card.append(Spacer(1, 10))
        story.append(KeepTogether(card))

    if not story:
        story.append(Paragraph(" ", note_style))
    doc.build(story)
    return buf.getvalue()


def _trim_trailing_punct(s: str) -> str:
    """下划线不画到句末标点（与视频 underlineEnd 一致）。"""
    return s.rstrip().rstrip(',.;:!?"\')\]】）》」’“')


def _source_segments(para: str, pidx: int, anns: list, reds: list, favs: list) -> list:
    """把一段正文切成带样式的原子区间，复刻视频 buildMarkRanges 的判定规则。

    highlight 标注 / 单红线 → 红色粗体；underline 标注 / 多红线 → 下划线；
    收藏句 → 粗体 + 浅蓝底 + 深蓝字；各维度独立叠加。
    """
    n = len(para)
    raw: list = []  # (start, end, 样式维度)
    for a in anns:
        if int(a.get("paragraphIndex", -1)) != pidx:
            continue
        s = max(0, int(a.get("startOffset", 0)))
        e = min(n, int(a.get("endOffset", s)))
        if e <= s:
            continue
        dim = "underline" if str(a.get("type") or "") == "underline" else "bold_red"
        raw.append((s, e, dim))

    groups: Dict[str, list] = {}
    for r in reds:
        if int(r.get("paragraphIndex", -1)) != pidx:
            continue
        s = max(0, int(r.get("startOffset", 0)))
        e = min(n, int(r.get("endOffset", s)))
        if e <= s:
            continue
        gid = str(r.get("groupId") or "")
        if gid not in groups:
            groups[gid] = [s, e]
        else:
            groups[gid][0] = min(groups[gid][0], s)
            groups[gid][1] = max(groups[gid][1], e)
    for s, e in groups.values():
        words = len([w for w in para[s:e].split() if w])
        raw.append((s, e, "bold_red" if words <= 1 else "underline"))

    norm_para = _normalize_quotes(para)
    for f in favs:
        eng = _normalize_quotes(str(f.get("english") or "")).strip()
        if not eng:
            continue
        at = norm_para.find(eng)
        while at >= 0:
            raw.append((at, at + len(eng), "favorite"))
            at = norm_para.find(eng, at + len(eng))

    points = sorted({0, n} | {s for s, _, _ in raw} | {e for _, e, _ in raw})
    segs: list = []
    for a, b in zip(points, points[1:]):
        if a >= b:
            continue
        covering = [dim for s, e, dim in raw if s <= a and e >= b]
        seg = para[a:b]
        underline = "underline" in covering and bool(_trim_trailing_punct(seg))
        segs.append({
            "text": seg,
            "bold_red": "bold_red" in covering,
            "underline": underline,
            "favorite": "favorite" in covering,
        })

    merged: list = []
    for seg in segs:
        if merged and all(merged[-1][k] == seg[k] for k in ("bold_red", "underline", "favorite")):
            merged[-1]["text"] += seg["text"]
        else:
            merged.append(seg)
    return merged


def _layout_source_text(part: Dict[str, Any], opt: Dict[str, Any]) -> bytes:
    """原文片段：按最终视频正文画面样式排版，并投影批注 / 下划线 / 收藏句 / 红线。

    白底、深灰 #333、两端对齐、行高 1.8、段间 0.6 行空行；
    highlight 标注与单词红线 → 红色粗体，underline 标注与词组红线 → 红色下划线，
    收藏句 → 粗体 + 浅蓝底 + 深蓝字，多个维度可叠加。
    """
    base_w, base_h = letter if opt["page_size"] == "letter" else A4
    page_w, page_h = base_w, base_h
    left = opt["margin_x"]
    frame_w = page_w - left * 2
    frame_h = page_h - opt["margin_top"] - opt["margin_bottom"]

    cjk_font = opt["cjk_font"]
    text = _normalize_text(part.get("text") or "")
    # 标题也要参与 CJK 字体判定：英文正文的文章若只看正文，标题「原文」会被
    # Helvetica-Bold 渲染成黑框。与 _layout_part / 批注片段口径保持一致。
    cjk_ok = any(CJK_RE.search(s or "") for s in (part.get("title") or "", text)) and _ensure_cjk(cjk_font)
    latin_font = _ensure_ipa_latin_font()

    def markup(t: str) -> str:
        esc = _esc(t)
        return _markup_cjk(esc, cjk_font) if cjk_ok else esc

    def has_cjk(t: str) -> bool:
        return bool(CJK_RE.search(t or "")) and cjk_ok

    fs = opt["font_size"]
    leading = fs * 1.8
    section_style = ParagraphStyle(
        "src-title", fontName=opt["bold_font"], fontSize=opt["section_font_size"],
        leading=opt["section_font_size"] * 1.35, spaceAfter=14)
    # wordWrap 默认 None（按词断行）：TA_JUSTIFY 才能真正拉满词间距，实现两端对齐。
    # 含 CJK 的段落另用 CJK 副本（中文无空格，按词断行会溢出），见下方循环。
    body_style = ParagraphStyle(
        "src-body", fontName=latin_font, fontSize=fs, leading=leading,
        alignment=TA_JUSTIFY, textColor=Color(0.2, 0.2, 0.2),
        underlineColor=Color(0.86, 0.16, 0.16), underlineWidth=1.2,
        wordWrap=None)
    cjk_body_style = ParagraphStyle(
        "src-body-cjk", parent=body_style, wordWrap="CJK")

    buf = io.BytesIO()
    doc = BaseDocTemplate(buf, pagesize=(page_w, page_h),
                          leftMargin=0, rightMargin=0, topMargin=0, bottomMargin=0)
    frame = Frame(left, opt["margin_bottom"], frame_w, frame_h, id="source",
                  leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    doc.addPageTemplates([PageTemplate(id="source", frames=[frame])])

    anns = part.get("annotations") or []
    reds = part.get("redLines") or []
    favs = part.get("favorites") or []
    # <b> 在 ArialMT 上没有粗体映射，显式切到已注册的粗体字体才真的加粗；
    # 内层 <font name="STSong-Light"> 仍只作用于中文段，颜色 / 底色由外层继承。
    bold_font = _ensure_ipa_latin_font(bold=True)

    def render_seg(seg: dict) -> str:
        t = markup(seg["text"])
        if seg["favorite"]:
            t = f'<font name="{bold_font}" backColor="#dbeafe" color="#1e3a5f">{t}</font>'
        elif seg["bold_red"]:
            t = f'<font name="{bold_font}" color="#dc2626">{t}</font>'
        else:
            t = f'<font color="#333333">{t}</font>'
        return t

    def render_segments(segs: list) -> str:
        """连续 underline 段共用一个 <u>，避免叠加其它样式时红线下被切断。

        _source_segments 按「underline / bold_red / favorite 三维度全同」合并，
        所以「普通字下划线 + 红粗字下划线」会拆成两段。若各自包 <u>，reportlab
        会按各自 textColor 画线（普通字灰、红粗字红），并在词间空格处断开。
        这里把连续 underline 段收进同一个 <u> 并显式 color=红：
        同一 <u> 内 reportlab 把区间连成一条、颜色不再继承各段字色。
        """
        out: list = []
        j = 0
        while j < len(segs):
            if segs[j]["underline"]:
                k = j + 1
                while k < len(segs) and segs[k]["underline"]:
                    k += 1
                # 负 offset 把红线压到蓝底底边（-0.15*L）之外，为 0.6*L 的减半值；
                # 默认 -0.125*L 会落在背景带内把蓝底横切。
                inner = "".join(render_seg(s) for s in segs[j:k])
                out.append(f'<u color="#dc2626" offset="-0.3*L">{inner}</u>')
                j = k
            else:
                out.append(render_seg(segs[j]))
                j += 1
        return "".join(out)

    story: list = []
    if opt["show_title"]:
        story.append(Paragraph(markup(part.get("title") or ""), section_style))
    for i, para in enumerate(ln.strip() for ln in text.replace("\r\n", "\n").split("\n")):
        if not para:
            continue
        if story and len(story) > (1 if opt["show_title"] else 0):
            story.append(Spacer(1, leading * 0.6))
        # 纯英文段用默认按词断行（两端对齐生效）；含中文段用 CJK 副本避免溢出。
        style = cjk_body_style if has_cjk(para) else body_style
        story.append(Paragraph(
            render_segments(_source_segments(para, i, anns, reds, favs)),
            style))
    if not story:
        story.append(Paragraph(" ", body_style))

    # reportlab 内联 <font backColor> 的背景矩形高度固定 = leading（1.8 倍字号），
    # 导致跨行收藏句相邻行蓝底紧贴成一片。仅在原文片段排版期间局部收窄背景矩形
    # （高度 1.3*字号、略下移包住字），使行间留出余量；try/finally 保证不影响其它章节。
    orig_post = _rl_paragraph._do_post_text
    def _slim_backcolor(tx):
        xs = tx.XtraState
        if xs.backColors:
            font_size = xs.f.fontSize
            bg_h = font_size * 1.3
            y_bottom = xs.cur_y + font_size - bg_h + font_size * 0.15
            # reportlab 的 backColors 按词（fragment）逐段给出，词间空格不包含在任何
            # 矩形里（TA_JUSTIFY 还会拉宽空格），直接逐段画会在词间留下白色断缝。
            # 按行把相邻同色矩形连成一条，用 1.5 倍字号作间隙上限：只吃词间空隙，
            # 不跨越中间确实有其它文字的位置，避免误涂。
            merged: list = []
            for x1, x2, c in xs.backColors:
                if merged and merged[-1][2] == c and x1 - merged[-1][1] <= font_size * 1.5:
                    merged[-1] = (merged[-1][0], x2, c)
                else:
                    merged.append((x1, x2, c))
            for x1, x2, c in merged:
                tx._canvas.setFillColor(c)
                tx._canvas.rect(x1, y_bottom, x2 - x1, bg_h, stroke=0, fill=1)
            xs.backColors = []
            xs.backColor = None
        orig_post(tx)  # 链接 / 下划线仍由原函数绘制（backColors 已清空，不会重复画）
    _rl_paragraph._do_post_text = _slim_backcolor
    try:
        doc.build(story)
    finally:
        _rl_paragraph._do_post_text = orig_post
    return buf.getvalue()


def export_favorites_png_zip(payload: Any, options: Optional[dict] = None) -> bytes:
    """旧接口：只导「句子」，文件名保持 `收藏_第NN页.png`。"""
    data = payload if isinstance(payload, dict) else {}
    favs = _favorite_items(data)
    if not favs:
        raise ValueError("没有可导出的收藏句子")

    opt = {**DEFAULTS, **_pick_options(options)}
    scale = _normalize_scale(options)
    part = {
        "key": "favorites", "title": f"收藏句子（{len(favs)}）",
        "kind": "favorites", "items": favs,
    }
    pdf_bytes = _layout_part(part, opt, {})

    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    try:
        _add_footers(doc)
        prefixes = [(scale, scale, "收藏", i + 1) for i in range(doc.page_count)]
        return _zip_pages(doc, prefixes)
    finally:
        doc.close()


def _build_marked_pdf(payload: Any, options: Optional[dict] = None):
    """按「批注 → 重点 → 句子 → 原文」排版合并为 PDF，返回 (doc, prefixes)；调用方负责 close。"""
    data = payload if isinstance(payload, dict) else {}
    opt = {**DEFAULTS, **_pick_options(options)}
    scale = _normalize_scale(options)

    anns = _annotation_items(data)
    marks = _marked_items(data.get("marks"))
    favs = _favorite_items(data)
    content = _normalize_text(data.get("content") or "")

    parts = [
        {"key": "annotations", "kind": "annotations_with_notes",
         "title": f"批注（{len(anns)}）", "items": anns},
        {"key": "marked", "kind": "marked",
         "title": f"重点（{len(marks)}）", "items": marks},
        {"key": "favorites", "kind": "favorites",
         "title": f"句子（{len(favs)}）", "items": favs},
    ]
    if content.strip():
        reds = []
        for r in (data.get("redLines") or []):
            if not isinstance(r, dict):
                continue
            try:
                reds.append({
                    "groupId": str(r.get("groupId") or ""),
                    "paragraphIndex": int(r.get("paragraphIndex", -1)),
                    "startOffset": int(r.get("startOffset", 0)),
                    "endOffset": int(r.get("endOffset", 0)),
                })
            except (TypeError, ValueError):
                continue
        # 原文片段投影必须用前端原始 annotations（paragraphIndex / startOffset /
        # endOffset）；_annotation_items() 返回的是 pno / start，字段名不同不能复用。
        raw_anns = data.get("annotations") or []
        if not isinstance(raw_anns, list):
            raw_anns = []
        src_anns = []
        for a in raw_anns:
            if not isinstance(a, dict):
                continue
            try:
                src_anns.append({
                    "paragraphIndex": int(a.get("paragraphIndex", -1)),
                    "startOffset": int(a.get("startOffset", 0)),
                    "endOffset": int(a.get("endOffset", 0)),
                    "type": str(a.get("type") or ""),
                })
            except (TypeError, ValueError):
                continue
        parts.append({
            "key": "source", "kind": "source", "title": "原文", "text": content,
            "annotations": src_anns,
            "redLines": reds,
            "favorites": favs,
        })

    merged = fitz.open()
    prefixes = []
    try:
        for si, part in enumerate(parts, start=1):
            if part["kind"] == "annotations_with_notes":
                pdf_bytes = _layout_annotations_with_notes(part, opt)
            elif part["kind"] == "source":
                pdf_bytes = _layout_source_text(part, opt)
            else:
                pdf_bytes = _layout_part(part, opt, {})
            section = fitz.open(stream=pdf_bytes, filetype="pdf")
            try:
                start = merged.page_count
                merged.insert_pdf(section)
                label = SECTION_LABELS[part["key"]]
                for i in range(start, merged.page_count):
                    local_page = i - start + 1
                    prefixes.append(
                        (scale, scale, f"{si:02d}_{label}", local_page))
            finally:
                section.close()

        _add_footers(merged)
        return merged, prefixes
    except Exception:
        merged.close()
        raise


def _png_pages(doc: fitz.Document, prefixes: list) -> list:
    """与 _zip_pages 同一口径逐页栅格化，返回 [{name, data(bytes)}]。"""
    pages = []
    for page, prefix in zip(doc, prefixes):
        pix = page.get_pixmap(matrix=fitz.Matrix(prefix[0], prefix[1]), alpha=False)
        pages.append({
            "name": f"{prefix[2]}_第{prefix[3]:02d}页.png",
            "data": pix.tobytes("png"),
        })
    return pages


def export_marked_png_pages(payload: Any, options: Optional[dict] = None) -> list:
    """预览用：返回逐张 PNG（name + data bytes），不打包、不落盘。"""
    merged, prefixes = _build_marked_pdf(payload, options)
    try:
        return _png_pages(merged, prefixes)
    finally:
        merged.close()


def export_marked_png_zip(payload: Any, options: Optional[dict] = None) -> bytes:
    """新接口：按界面顺序导出四块 PNG 并打包 ZIP（兼容原有下载路径）。"""
    images = export_marked_png_pages(payload, options)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for img in images:
            zf.writestr(img["name"], img["data"])
    return buf.getvalue()
