"""
Движок рендеринга (StudioRenderer) для Export Studio.

Координирует композитинг холста, кэширование шрифтов, отрисовку карточек виджетов
и диспетчеризацию через подключаемый шов WidgetRenderer, а также экспорт в файлы,
байты и буфер обмена через ClipboardAdapter.
"""

from __future__ import annotations
import base64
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

    def render(
        self,
        snapshot: ExportDataSnapshot,
        template: LayoutTemplate,
        snapshots: Optional[Dict[str, ExportDataSnapshot]] = None,
    ) -> Image.Image:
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
            snapshots=snapshots or {},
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
        # Текстовые виджеты в редакторе рисуются без карточки и заголовка (если show_card не включен явно)
        default_card = widget.widget_type != WidgetType.TEXT
        if not widget.style.get("show_card", default_card):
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

        if widget.title and widget.widget_type != WidgetType.TEXT:
            is_plot = widget.widget_type == WidgetType.PLOT
            is_math = widget.widget_type == WidgetType.MATH
            if is_math:
                title_sz = 11
                title_text = widget.title.upper()
                title_align = "center"
                title_color = palette.text_secondary
                title_y = y + 10
            elif is_plot:
                title_sz = int(widget.style.get("title_font_size", 18))
                title_text = widget.title
                title_align = widget.style.get("title_align", "center")
                title_color = palette.text_primary
                title_y = y + 12
            else:
                title_sz = int(widget.style.get("title_font_size", 15))
                title_text = widget.title
                title_align = widget.style.get("title_align", "left")
                title_color = palette.text_secondary
                title_y = y + 12

            font = self.get_font(size=title_sz, bold=True)
            bbox = draw.textbbox((0, 0), title_text, font=font)
            title_w = bbox[2] - bbox[0]
            if title_align == "center":
                title_x = x + (w - title_w) // 2
            elif title_align == "right":
                title_x = x + w - title_w - 16
            else:
                title_x = x + 16
            draw.text((title_x, title_y), title_text, fill=title_color, font=font)

    # -------------------------------------------------------------
    # Методы экспорта в файлы и системный буфер
    # -------------------------------------------------------------

    @staticmethod
    def decode_data_url(data_url: str) -> Image.Image:
        """Декодирует data:image/...;base64,... в RGBA PIL.Image."""
        if not data_url or "," not in data_url:
            raise ValueError("Некорректный формат data URL изображения")
        _, b64_payload = data_url.split(",", 1)
        raw_bytes = base64.b64decode(b64_payload)
        with Image.open(io.BytesIO(raw_bytes)) as opened:
            return opened.convert("RGBA")

    @staticmethod
    def save_image(
        img: Image.Image,
        output_path: str,
        format: Optional[str] = None,
        dpi: int = 150,
    ) -> str:
        """Сохраняет готовый PIL.Image в файл (PNG, JPEG, PDF)."""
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
            if img.mode == "RGBA":
                rgb_img.paste(img, mask=img.split()[3])
            else:
                rgb_img.paste(img)
            rgb_img.save(output_path, "PDF", resolution=dpi)
        elif fmt_upper in ("JPG", "JPEG"):
            rgb_img = Image.new("RGB", img.size, (255, 255, 255))
            if img.mode == "RGBA":
                rgb_img.paste(img, mask=img.split()[3])
            else:
                rgb_img.paste(img)
            rgb_img.save(output_path, "JPEG", quality=95)
        else:
            img.save(output_path, "PNG")

        return output_path

    def export_image_data_url(
        self,
        data_url: str,
        output_path: str,
        format: Optional[str] = None,
        dpi: int = 150,
    ) -> str:
        """Сохраняет WYSIWYG-снимок холста (data URL) в файл (PNG, JPEG, PDF)."""
        img = self.decode_data_url(data_url)
        return self.save_image(img, output_path, format=format, dpi=dpi)

    def copy_image_data_url_to_clipboard(self, data_url: str) -> bool:
        """Копирует WYSIWYG-снимок холста (data URL) в системный буфер обмена."""
        img = self.decode_data_url(data_url)
        return self._clipboard.copy_image(img)

    def export_to_file(
        self,
        snapshot: ExportDataSnapshot,
        template: LayoutTemplate,
        output_path: str,
        format: Optional[str] = None,
        snapshots: Optional[Dict[str, ExportDataSnapshot]] = None,
    ) -> str:
        """Рендерит и сохраняет изображение в файл (PNG, JPEG, PDF)."""
        img = self.render(snapshot, template, snapshots=snapshots)
        return self.save_image(img, output_path, format=format, dpi=template.canvas.dpi)

    def export_to_bytes(
        self,
        snapshot: ExportDataSnapshot,
        template: LayoutTemplate,
        format: str = "PNG",
        snapshots: Optional[Dict[str, ExportDataSnapshot]] = None,
    ) -> bytes:
        """Рендерит изображение в байты (in-memory buffer)."""
        img = self.render(snapshot, template, snapshots=snapshots)
        buf = io.BytesIO()
        if format.upper() in ("JPG", "JPEG"):
            rgb_img = Image.new("RGB", img.size, (255, 255, 255))
            rgb_img.paste(img, mask=img.split()[3])
            rgb_img.save(buf, "JPEG", quality=95)
        else:
            img.save(buf, "PNG")
        return buf.getvalue()

    def copy_to_clipboard(
        self,
        snapshot: ExportDataSnapshot,
        template: LayoutTemplate,
        snapshots: Optional[Dict[str, ExportDataSnapshot]] = None,
    ) -> bool:
        """Копирует готовое изображение в системный буфер обмена через ClipboardAdapter."""
        img = self.render(snapshot, template, snapshots=snapshots)
        return self._clipboard.copy_image(img)
