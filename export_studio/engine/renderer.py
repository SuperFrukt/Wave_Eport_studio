"""
Движок рендеринга (StudioRenderer) для Export Studio.

Координирует композитинг холста, кэширование шрифтов, отрисовку карточек виджетов
и диспетчеризацию через подключаемый шов WidgetRenderer, а также экспорт в файлы,
байты и буфер обмена через ClipboardAdapter.
"""

from __future__ import annotations
import io
import os
from typing import Dict, Optional, Tuple

import matplotlib
matplotlib.use("Agg")  # Headless бэкенд без GUI
from PIL import Image, ImageDraw, ImageFont

from export_studio.dto import ExportDataSnapshot
from export_studio.engine.clipboard import ClipboardAdapter, Win32ClipboardAdapter
from export_studio.engine.signal_scale import calculate_auto_y_limits
from export_studio.engine.themes import ThemePalette, get_theme_palette
from export_studio.engine.widget_renderers import (
    RenderContext,
    WidgetRenderer,
    create_default_widget_renderers,
)
from export_studio.template_schema import LayoutTemplate, WidgetConfig, WidgetType


class StudioRenderer:
    """
    Автономный масштабируемый движок рендеринга отчетов и изображений.
    """

    def __init__(
        self,
        default_font_path: Optional[str] = None,
        widget_renderers: Optional[Dict[WidgetType, WidgetRenderer]] = None,
        clipboard_adapter: Optional[ClipboardAdapter] = None,
    ):
        self.default_font_path = default_font_path
        self._font_cache: Dict[Tuple[str, int], ImageFont.FreeTypeFont] = {}
        self._widget_renderers: Dict[WidgetType, WidgetRenderer] = (
            dict(widget_renderers) if widget_renderers is not None else create_default_widget_renderers()
        )
        self._clipboard: ClipboardAdapter = clipboard_adapter or Win32ClipboardAdapter()

    def register_widget_renderer(self, widget_type: WidgetType, renderer: WidgetRenderer) -> None:
        """Регистрирует или заменяет рендерер для указанного типа виджета."""
        self._widget_renderers[widget_type] = renderer

    def get_font(self, size: int = 14, bold: bool = False) -> ImageFont.ImageFont:
        """Получение шрифта с кэшированием."""
        candidates = []
        if self.default_font_path:
            candidates.append(self.default_font_path)
        candidates.extend(
            ["segoeuib.ttf", "arialbd.ttf", "calibrib.ttf"]
            if bold
            else ["segoeui.ttf", "arial.ttf", "calibri.ttf"]
        )
        for font_name in candidates:
            cache_key = (font_name, size)
            if cache_key in self._font_cache:
                return self._font_cache[cache_key]
            try:
                font = ImageFont.truetype(font_name, size)
                self._font_cache[cache_key] = font
                return font
            except Exception:
                continue
        return ImageFont.load_default()

    def render(self, snapshot: ExportDataSnapshot, template: LayoutTemplate) -> Image.Image:
        """
        Главный метод: рендерит полный снимок по шаблону в PIL.Image (RGBA).
        """
        canvas_cfg = template.canvas
        palette = get_theme_palette(canvas_cfg.theme)

        master_img = Image.new("RGBA", (canvas_cfg.width, canvas_cfg.height), palette.bg_canvas)
        draw = ImageDraw.Draw(master_img)

        ctx = RenderContext(
            master_img=master_img,
            draw=draw,
            snapshot=snapshot,
            template=template,
            palette=palette,
            variables=snapshot.get_variables_dict(),
            dpi=canvas_cfg.dpi,
            get_font=self.get_font,
            auto_y_limits_fn=calculate_auto_y_limits,
        )

        for widget in sorted(template.widgets, key=lambda w: w.z_order):
            if not widget.visible:
                continue
            self._render_widget_card(draw, widget, palette)
            renderer = self._widget_renderers.get(widget.widget_type)
            if renderer is not None:
                renderer.render(ctx, widget)

        return master_img

    def _render_widget_card(
        self,
        draw: ImageDraw.ImageDraw,
        widget: WidgetConfig,
        palette: ThemePalette,
    ) -> None:
        """Отрисовка фоновой плашки виджета со скруглением и рамкой."""
        if not widget.style.get("show_card", True):
            return

        x, y, w, h = widget.rect
        bg_color = widget.style.get("bg_color", palette.bg_widget)
        border_color = widget.style.get("border_color", palette.border_widget)
        border_width = int(widget.style.get("border_width", 1))
        radius = int(widget.style.get("corner_radius", 6))

        if radius > 0:
            draw.rounded_rectangle(
                [x, y, x + w, y + h],
                radius=radius,
                fill=bg_color,
                outline=border_color,
                width=border_width,
            )
        else:
            draw.rectangle(
                [x, y, x + w, y + h],
                fill=bg_color,
                outline=border_color,
                width=border_width,
            )

        if widget.title:
            is_plot = widget.widget_type == WidgetType.PLOT
            default_sz = 18 if is_plot else 12
            default_align = "center" if is_plot else "left"
            title_sz = int(widget.style.get("title_font_size", default_sz))
            title_align = widget.style.get("title_align", default_align)
            font = self.get_font(size=title_sz, bold=True)
            bbox = draw.textbbox((0, 0), widget.title, font=font)
            title_w = bbox[2] - bbox[0]
            if title_align == "center":
                title_x = x + (w - title_w) // 2
            elif title_align == "right":
                title_x = x + w - title_w - 14
            else:
                title_x = x + 14
            draw.text((title_x, y + 8), widget.title, fill=palette.text_secondary, font=font)

    # -------------------------------------------------------------
    # Методы экспорта в файлы и системный буфер
    # -------------------------------------------------------------

    def export_to_file(
        self,
        snapshot: ExportDataSnapshot,
        template: LayoutTemplate,
        output_path: str,
        format: Optional[str] = None,
    ) -> str:
        """Рендерит и сохраняет изображение в файл (PNG, JPEG, PDF)."""
        img = self.render(snapshot, template)

        ext = os.path.splitext(output_path)[1].lower()
        if not format:
            format = (
                "PNG"
                if ext == ".png"
                else ("JPEG" if ext in (".jpg", ".jpeg") else ("PDF" if ext == ".pdf" else "PNG"))
            )

        fmt_upper = format.upper()
        if fmt_upper == "PDF":
            rgb_img = Image.new("RGB", img.size, (255, 255, 255))
            rgb_img.paste(img, mask=img.split()[3])
            rgb_img.save(output_path, "PDF", resolution=template.canvas.dpi)
        elif fmt_upper in ("JPG", "JPEG"):
            rgb_img = Image.new("RGB", img.size, (255, 255, 255))
            rgb_img.paste(img, mask=img.split()[3])
            rgb_img.save(output_path, "JPEG", quality=95)
        else:
            img.save(output_path, "PNG")

        return output_path

    def export_to_bytes(
        self,
        snapshot: ExportDataSnapshot,
        template: LayoutTemplate,
        format: str = "PNG",
    ) -> bytes:
        """Рендерит изображение в байты (in-memory buffer)."""
        img = self.render(snapshot, template)
        buf = io.BytesIO()
        if format.upper() in ("JPG", "JPEG"):
            rgb_img = Image.new("RGB", img.size, (255, 255, 255))
            rgb_img.paste(img, mask=img.split()[3])
            rgb_img.save(buf, "JPEG", quality=95)
        else:
            img.save(buf, "PNG")
        return buf.getvalue()

    def copy_to_clipboard(self, snapshot: ExportDataSnapshot, template: LayoutTemplate) -> bool:
        """Копирует готовое изображение в системный буфер обмена через ClipboardAdapter."""
        img = self.render(snapshot, template)
        return self._clipboard.copy_image(img)
