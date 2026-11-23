"""
Движок рендеринга (StudioRenderer) для Export Studio.

Выполняет отрисовку измерительных снимков (ExportDataSnapshot) по шаблонам (LayoutTemplate)
в растровые изображения высокого разрешения (PIL.Image), PDF и буфер обмена.
Поддерживает графики Matplotlib, формулы LaTeX, таблицы характеристик и произвольные изображения.
"""

from __future__ import annotations
import base64
import io
import math
import os
import re
from typing import Any, Dict, List, Optional, Tuple, Union

import numpy as np
from PIL import Image, ImageDraw, ImageFont

import matplotlib
matplotlib.use("Agg") # Headless бэкенд без GUI
import matplotlib.pyplot as plt
from matplotlib.figure import Figure
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.ticker import MultipleLocator

from export_studio.dto import (
    ExportDataSnapshot,
    TraceData,
    TraceType,
    CursorItem,
    CursorType,
    MetricItem,
)
from export_studio.template_schema import (
    LayoutTemplate,
    WidgetConfig,
    WidgetType,
    ThemeMode,
)
from export_studio.engine.themes import get_theme_palette, ThemePalette
from export_studio.engine.formatters import format_time_si, format_freq_si, format_voltage_si


def calculate_auto_y_limits(
    min_val: float,
    max_val: float,
    margin_percent: float = 0.10,
    target_divs: int = 6
) -> Tuple[float, float, float]:
    """
    Автоматический расчет шкалы оси Y виджета графика:
    - Запас на 10% (margin_percent) больше максимального и минимального значения;
    - Округление пределов кратно круглому числу, чтобы шаг на графике был целым и круглым.

    Возвращает:
        (ymin, ymax, step)
    """
    min_val = float(min_val)
    max_val = float(max_val)

    if not np.isfinite(min_val) or not np.isfinite(max_val):
        return -1.0, 1.0, 1.0

    if min_val > max_val:
        min_val, max_val = max_val, min_val

    if min_val == max_val:
        if min_val == 0.0:
            return -1.0, 1.0, 1.0
        delta = abs(min_val) * 0.2
        min_val -= delta
        max_val += delta

    span = max_val - min_val

    # 1. Запас 10% от пиков / диапазона
    if min_val < 0.0 and max_val > 0.0:
        # Для знакопеременного сигнала: симметричный запас от пика
        peak = max(abs(min_val), abs(max_val))
        target_max = peak * (1.0 + margin_percent)
        target_min = -peak * (1.0 + margin_percent)
    else:
        # Для однополярного сигнала
        target_max = max_val + span * margin_percent
        target_min = min_val - span * margin_percent
        if min_val == 0.0:
            target_min = 0.0

    target_span = target_max - target_min
    if target_span <= 0.0:
        target_span = 1.0

    # 2. Выбор круглого шага (1, 2, 5 * 10^k)
    raw_step = target_span / float(target_divs)
    k = math.floor(math.log10(raw_step))
    unit = 10.0 ** k
    fraction = raw_step / unit

    if fraction <= 1.2:
        step = 1.0 * unit
    elif fraction <= 2.5:
        step = 2.0 * unit
    elif fraction <= 6.0:
        step = 5.0 * unit
    else:
        step = 10.0 * unit

    # Если диапазон >= 2, шаг строго делаем целым числом (1, 2, 5, 10, ...)
    if target_span >= 2.0 and step < 1.0:
        step = 1.0
    if step >= 1.0:
        step = float(round(step))

    # 3. Привязка пределов кратно шагу сетки
    ymin = math.floor(target_min / step) * step
    ymax = math.ceil(target_max / step) * step

    if step >= 1.0:
        ymin = float(round(ymin))
        ymax = float(round(ymax))
        step = float(round(step))
    else:
        dec_places = max(0, -k + 2)
        ymin = round(ymin, dec_places)
        ymax = round(ymax, dec_places)
        step = round(step, dec_places)

    if ymin == ymax:
        ymax += step
        ymin -= step

    return ymin, ymax, step


class StudioRenderer:
    """
    Автономный масштабируемый движок рендеринга отчетов и изображений.
    """

    def __init__(self, default_font_path: Optional[str] = None):
        self.default_font_path = default_font_path
        self._font_cache: Dict[Tuple[str, int], ImageFont.FreeTypeFont] = {}

    def get_font(self, size: int = 14, bold: bool = False) -> ImageFont.ImageFont:
        """Получение шрифта с кэшированием."""
        # Пытаемся найти системный шрифт Windows (Arial, Segoe UI, Consolas)
        candidates = []
        if bold:
            candidates.extend(["segoeuib.ttf", "arialbd.ttf", "calibrib.ttf"])
        else:
            candidates.extend(["segoeui.ttf", "arial.ttf", "calibri.ttf"])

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

        # Резервный встроенный шрифт Pillow
        return ImageFont.load_default()

    def render(self, snapshot: ExportDataSnapshot, template: LayoutTemplate) -> Image.Image:
        """
        Главный метод: рендерит полный снимок по шаблону в PIL.Image (RGBA).
        """
        canvas_cfg = template.canvas
        palette = get_theme_palette(canvas_cfg.theme)

        # 1. Создаем мастер-холст
        master_img = Image.new("RGBA", (canvas_cfg.width, canvas_cfg.height), palette.bg_canvas)
        draw = ImageDraw.Draw(master_img)

        # 2. Переменные для подстановки
        variables = snapshot.get_variables_dict()

        # 3. Сортируем виджеты по z_order
        widgets = sorted(template.widgets, key=lambda w: w.z_order)

        for widget in widgets:
            if not widget.visible:
                continue

            # Рендерим фон карточки виджета (если включен)
            self._render_widget_card(master_img, draw, widget, palette)

            # Рендерим содержимое в зависимости от типа
            if widget.widget_type == WidgetType.PLOT:
                self._render_plot_widget(master_img, widget, snapshot, palette, canvas_cfg.dpi)
            elif widget.widget_type == WidgetType.TEXT:
                self._render_text_widget(master_img, draw, widget, variables, palette)
            elif widget.widget_type == WidgetType.MATH:
                self._render_math_widget(master_img, widget, palette)
            elif widget.widget_type == WidgetType.IMAGE:
                self._render_image_widget(master_img, widget, snapshot)
            elif widget.widget_type == WidgetType.METRICS_TABLE:
                self._render_metrics_table_widget(master_img, draw, widget, snapshot, palette)
            elif widget.widget_type == WidgetType.CURSOR_INFO:
                self._render_cursor_info_widget(master_img, draw, widget, snapshot, palette, template)
            elif widget.widget_type == WidgetType.SHAPE:
                self._render_shape_widget(draw, widget, palette)

        return master_img

    def _render_widget_card(self, master_img: Image.Image, draw: ImageDraw.ImageDraw,
                            widget: WidgetConfig, palette: ThemePalette) -> None:
        """Отрисовка фоновой плашки виджета со скруглением и рамкой."""
        show_card = widget.style.get("show_card", True)
        if not show_card:
            return

        x, y, w, h = widget.rect
        bg_color = widget.style.get("bg_color", palette.bg_widget)
        border_color = widget.style.get("border_color", palette.border_widget)
        border_width = int(widget.style.get("border_width", 1))
        radius = int(widget.style.get("corner_radius", 6))

        if radius > 0:
            draw.rounded_rectangle([x, y, x + w, y + h], radius=radius, fill=bg_color,
                                   outline=border_color, width=border_width)
        else:
            draw.rectangle([x, y, x + w, y + h], fill=bg_color,
                           outline=border_color, width=border_width)

        # Опциональный заголовок плашки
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

    def _render_plot_widget(self, master_img: Image.Image, widget: WidgetConfig,
                            snapshot: ExportDataSnapshot, palette: ThemePalette, dpi: int) -> None:
        """Отрисовка графика Matplotlib (осциллограмма, спектр, АЧХ) на холст."""
        x, y, w, h = widget.rect
        inner_pad = int(widget.style.get("inner_pad", 8))
        plot_x = x + inner_pad
        plot_y = y + (26 if widget.title else inner_pad)
        plot_w = max(10, w - 2 * inner_pad)
        plot_h = max(10, h - (inner_pad + (26 if widget.title else inner_pad)))

        # Определяем, какие кривые строить
        binding = widget.binding
        trace_ids = binding.get("trace_ids", [])
        if not trace_ids and "trace_id" in binding:
            trace_ids = [binding["trace_id"]]

        # Собираем данные
        traces: List[TraceData] = []
        for tid in trace_ids:
            if tid in snapshot.traces:
                traces.append(snapshot.traces[tid])

        # Создаем фигуру Matplotlib
        fig_w_in = plot_w / dpi
        fig_h_in = plot_h / dpi
        fig = Figure(figsize=(fig_w_in, fig_h_in), dpi=dpi)
        fig.patch.set_facecolor(palette.plot_bg)
        fig.patch.set_alpha(1.0)

        ax = fig.add_subplot(111)
        ax.set_facecolor(palette.plot_bg)

        # Настраиваем рамки и оси
        for spine in ax.spines.values():
            spine.set_color(palette.plot_spine)
            spine.set_linewidth(0.8)

        axis_font_size = float(widget.style.get("axis_font_size", 9))
        ax.tick_params(colors=palette.text_secondary, labelsize=axis_font_size)

        show_grid = binding.get("show_grid", True)
        if show_grid:
            ax.grid(True, color=palette.grid_color, alpha=palette.grid_alpha,
                    linestyle=binding.get("grid_style", "--"), linewidth=0.6)

        # Отрисовываем кривые
        is_log_x = bool(binding.get("log_x", False))
        is_log_y = bool(binding.get("log_y", False))
        for trace in traces:
            t_color = trace.color if trace.color else palette.trace_colors.get(trace.trace_id, "#00E5FF")
            x_arr = np.array(trace.x_data)
            y_arr = np.array(trace.y_data)
            if is_log_x:
                mask = x_arr > 0
                x_arr = x_arr[mask]
                y_arr = y_arr[mask]
            if is_log_y:
                mask = y_arr > 0
                x_arr = x_arr[mask]
                y_arr = y_arr[mask]
            ax.plot(x_arr, y_arr, color=t_color,
                    linewidth=trace.line_width, linestyle=trace.line_style,
                    label=trace.name if binding.get("show_legend", True) else None)

        if is_log_x:
            try:
                ax.set_xscale("log")
            except Exception:
                pass
        if is_log_y:
            try:
                ax.set_yscale("log")
            except Exception:
                pass

        # Пределы отображения (Display Limits)
        if not binding.get("auto_x", True):
            xmin = binding.get("xmin")
            xmax = binding.get("xmax")
            if xmin is not None and xmax is not None:
                try:
                    f_xmin = float(xmin)
                    f_xmax = float(xmax)
                    if is_log_x:
                        if f_xmin <= 0:
                            f_xmin = 1e-12
                        if f_xmax <= f_xmin:
                            f_xmax = f_xmin * 10
                    ax.set_xlim(f_xmin, f_xmax)
                except Exception:
                    pass
        if not binding.get("auto_y", True):
            ymin = binding.get("ymin")
            ymax = binding.get("ymax")
            if ymin is not None and ymax is not None:
                try:
                    f_ymin = float(ymin)
                    f_ymax = float(ymax)
                    if is_log_y:
                        if f_ymin <= 0:
                            f_ymin = 1e-12
                        if f_ymax <= f_ymin:
                            f_ymax = f_ymin * 10
                    ax.set_ylim(f_ymin, f_ymax)
                except Exception:
                    pass
        else:
            # Автоматический выбор масштаба оси Y: +10% запаса и круглый целый шаг
            if not is_log_y and traces:
                y_extremes = []
                for trace in traces:
                    if len(trace.y_data) > 0:
                        y_extremes.append(float(np.min(trace.y_data)))
                        y_extremes.append(float(np.max(trace.y_data)))
                if y_extremes:
                    try:
                        f_ymin, f_ymax, f_step = calculate_auto_y_limits(min(y_extremes), max(y_extremes))
                        ax.set_ylim(f_ymin, f_ymax)
                        ax.yaxis.set_major_locator(MultipleLocator(f_step))
                    except Exception:
                        pass

        # Подписи осей
        if binding.get("show_labels", True) and traces:
            first_t = traces[0]
            ax.set_xlabel(first_t.x_label + (f" ({first_t.x_unit})" if first_t.x_unit else ""),
                          color=palette.text_secondary, fontsize=axis_font_size)
            ax.set_ylabel(first_t.y_label + (f" ({first_t.y_unit})" if first_t.y_unit else ""),
                          color=palette.text_secondary, fontsize=axis_font_size)

        # 1. Отрисовка курсоров, привязанных к конкретно этому графику
        plot_cursors = binding.get("cursors", {})
        c_mode = plot_cursors.get("mode", "OFF")
        if c_mode != "OFF":
            c_color = plot_cursors.get("color", "#00FFFF")
            c_style = plot_cursors.get("line_style", "--")
            c_width = float(plot_cursors.get("line_width", 1.2))

            if c_mode in ("X", "XY"):
                x1 = float(plot_cursors.get("x1", 0.0))
                x2 = float(plot_cursors.get("x2", 0.0))
                ax.axvline(x1, color=c_color, linestyle=c_style, linewidth=c_width, alpha=0.9)
                ax.axvline(x2, color=c_color, linestyle=c_style, linewidth=c_width, alpha=0.9)
                y_limits = ax.get_ylim()
                ax.text(x1, y_limits[1], " X1", color=c_color, fontsize=8, va="top", ha="left")
                ax.text(x2, y_limits[1], " X2", color=c_color, fontsize=8, va="top", ha="left")

            if c_mode in ("Y", "XY"):
                y1 = float(plot_cursors.get("y1", 0.0))
                y2 = float(plot_cursors.get("y2", 0.0))
                ax.axhline(y1, color=c_color, linestyle=c_style, linewidth=c_width, alpha=0.9)
                ax.axhline(y2, color=c_color, linestyle=c_style, linewidth=c_width, alpha=0.9)
                x_limits = ax.get_xlim()
                ax.text(x_limits[1], y1, " Y1 ", color=c_color, fontsize=8, va="bottom", ha="right")
                ax.text(x_limits[1], y2, " Y2 ", color=c_color, fontsize=8, va="bottom", ha="right")

        # 2. Отрисовка глобальных курсоров (если включено show_cursors и mode == OFF)
        elif binding.get("show_cursors", True):
            for cursor in snapshot.cursors.values():
                if not cursor.visible:
                    continue
                if cursor.cursor_type in (CursorType.X, CursorType.PEAK):
                    ax.axvline(cursor.value, color=cursor.color, linestyle=cursor.line_style,
                               linewidth=cursor.line_width, alpha=0.9)
                elif cursor.cursor_type == CursorType.Y:
                    ax.axhline(cursor.value, color=cursor.color, linestyle=cursor.line_style,
                               linewidth=cursor.line_width, alpha=0.9)

        if binding.get("show_legend", False) and traces:
            leg = ax.legend(loc="upper right", facecolor=palette.bg_widget, edgecolor=palette.border_widget,
                            fontsize=8)
            for text in leg.get_texts():
                text.set_color(palette.text_primary)

        fig.tight_layout(pad=0.5)

        # Рендерим Matplotlib фигуру в изображение
        canvas = FigureCanvasAgg(fig)
        canvas.draw()
        rgba_buffer = canvas.buffer_rgba()
        plot_img = Image.frombuffer("RGBA", canvas.get_width_height(), rgba_buffer, "raw", "RGBA", 0, 1)

        # Масштабируем до точных пиксельных размеров и накладываем
        plot_img = plot_img.resize((plot_w, plot_h), Image.Resampling.LANCZOS)
        master_img.paste(plot_img, (plot_x, plot_y), plot_img)
        plt.close(fig)

    def _render_text_widget(self, master_img: Image.Image, draw: ImageDraw.ImageDraw,
                            widget: WidgetConfig, variables: Dict[str, str], palette: ThemePalette) -> None:
        """Отрисовка текстового блока с автоподстановкой плейсхолдеров."""
        x, y, w, h = widget.rect
        raw_text = widget.binding.get("template_string", widget.title or "Текст")

        # Выполняем подстановку плейсхолдеров вида {device.model}, {metric.vpp}
        def repl(match):
            key = match.group(1).strip()
            return variables.get(key, f"{{{key}}}")

        text = re.sub(r"\{([^}]+)\}", repl, raw_text)

        font_size = int(widget.style.get("font_size", 14))
        font_bold = bool(widget.style.get("font_bold", False))
        font_color = widget.style.get("color", palette.text_primary)
        align = widget.style.get("align", "left") # "left", "center", "right"
        pad = int(widget.style.get("pad", 10))

        font = self.get_font(size=font_size, bold=font_bold)

        # Разрезаем на строки
        lines = text.split("\n")
        line_height = int(font_size * 1.3)
        curr_y = y + pad

        for line in lines:
            bbox = draw.textbbox((0, 0), line, font=font)
            line_w = bbox[2] - bbox[0]

            if align == "center":
                curr_x = x + (w - line_w) // 2
            elif align == "right":
                curr_x = x + w - pad - line_w
            else:
                curr_x = x + pad

            draw.text((curr_x, curr_y), line, fill=font_color, font=font)
            curr_y += line_height

    def _render_math_widget(self, master_img: Image.Image, widget: WidgetConfig,
                            palette: ThemePalette) -> None:
        """Рендеринг математической формулы LaTeX через Matplotlib mathtext."""
        x, y, w, h = widget.rect
        latex_str = widget.binding.get("latex", r"f(x) = \sin(2\pi f t)")
        font_size = int(widget.style.get("font_size", 16))
        color = widget.style.get("color", palette.text_primary)

        # Если строка не обернута в $, оборачиваем
        if not latex_str.startswith("$"):
            latex_str = f"${latex_str}$"

        # Создаем компактную фигуру Matplotlib для формулы
        fig = Figure(figsize=(max(1.0, w / 100), max(0.5, h / 100)), dpi=120)
        fig.patch.set_alpha(0.0)
        ax = fig.add_subplot(111)
        ax.axis("off")
        ax.patch.set_alpha(0.0)

        # Отрисовываем mathtext по центру
        ax.text(0.5, 0.5, latex_str, fontsize=font_size, color=color,
                ha="center", va="center", transform=ax.transAxes)

        canvas = FigureCanvasAgg(fig)
        canvas.draw()
        rgba_buffer = canvas.buffer_rgba()
        math_img = Image.frombuffer("RGBA", canvas.get_width_height(), rgba_buffer, "raw", "RGBA", 0, 1)

        # Обрезаем прозрачные поля (autocrop)
        bbox = math_img.getbbox()
        if bbox:
            math_img = math_img.crop(bbox)

        # Центрируем формулу внутри виджета
        mw, mh = math_img.size
        # Если формула больше виджета, масштабируем
        if mw > w - 16 or mh > h - 16:
            scale = min((w - 16) / mw, (h - 16) / mh)
            math_img = math_img.resize((max(1, int(mw * scale)), max(1, int(mh * scale))), Image.Resampling.LANCZOS)
            mw, mh = math_img.size

        paste_x = x + (w - mw) // 2
        paste_y = y + (h - mh) // 2
        master_img.paste(math_img, (paste_x, paste_y), math_img)
        plt.close(fig)

    def _render_image_widget(self, master_img: Image.Image, widget: WidgetConfig,
                             snapshot: ExportDataSnapshot) -> None:
        """Отрисовка произвольной картинки (логотипа, схемы, фото DUT)."""
        x, y, w, h = widget.rect
        binding = widget.binding
        image_id = binding.get("image_id")
        file_path = binding.get("path")
        inner_pad = int(widget.style.get("inner_pad", 6))

        src_img: Optional[Image.Image] = None

        # 1. Из встроенного снимка
        if image_id and image_id in snapshot.images:
            val = snapshot.images[image_id]
            if val.startswith("data:image"):
                # base64 data-uri
                header, b64_data = val.split(",", 1)
                src_img = Image.open(io.BytesIO(base64.b64decode(b64_data)))
            elif os.path.exists(val):
                src_img = Image.open(val)

        # 2. По прямому пути к файлу
        if src_img is None and file_path and os.path.exists(file_path):
            src_img = Image.open(file_path)

        if src_img is None:
            # Заглушка, если картинка не найдена
            return

        src_img = src_img.convert("RGBA")
        target_w = max(1, w - 2 * inner_pad)
        target_h = max(1, h - 2 * inner_pad)

        mode = binding.get("scale_mode", "fit") # "fit", "stretch", "fill"
        if mode == "fit":
            src_ratio = src_img.width / src_img.height
            target_ratio = target_w / target_h
            if src_ratio > target_ratio:
                new_w = target_w
                new_h = max(1, int(target_w / src_ratio))
            else:
                new_h = target_h
                new_w = max(1, int(target_h * src_ratio))
            resized = src_img.resize((new_w, new_h), Image.Resampling.LANCZOS)
            paste_x = x + inner_pad + (target_w - new_w) // 2
            paste_y = y + inner_pad + (target_h - new_h) // 2
        else: # stretch
            resized = src_img.resize((target_w, target_h), Image.Resampling.LANCZOS)
            paste_x = x + inner_pad
            paste_y = y + inner_pad

        master_img.paste(resized, (paste_x, paste_y), resized)

    def _render_metrics_table_widget(self, master_img: Image.Image, draw: ImageDraw.ImageDraw,
                                    widget: WidgetConfig, snapshot: ExportDataSnapshot,
                                    palette: ThemePalette) -> None:
        """Отрисовка таблицы измеренных характеристик сигнала."""
        x, y, w, h = widget.rect
        pad = int(widget.style.get("pad", 10))
        fields = widget.binding.get("fields", [])

        # Фильтрация метрик
        items: List[MetricItem] = []
        if fields:
            for f in fields:
                if f in snapshot.metrics:
                    items.append(snapshot.metrics[f])
        else:
            items = list(snapshot.metrics.values())

        if not items:
            return

        font_header = self.get_font(size=12, bold=True)
        font_cell = self.get_font(size=12, bold=False)
        font_val = self.get_font(size=12, bold=True)

        start_y = y + (26 if widget.title else pad)
        row_h = 24
        header_h = 26

        # Шапка таблицы
        draw.rectangle([x + pad, start_y, x + w - pad, start_y + header_h], fill=palette.table_header_bg)
        draw.text((x + pad + 8, start_y + 5), "Параметр", fill=palette.table_header_text, font=font_header)
        draw.text((x + w - pad - 120, start_y + 5), "Значение", fill=palette.table_header_text, font=font_header)

        curr_y = start_y + header_h
        for idx, item in enumerate(items):
            if curr_y + row_h > y + h - pad:
                break # Не вылезаем за границу виджета

            # Зебра-подложка
            row_bg = palette.table_row_alt if idx % 2 == 1 else palette.bg_widget
            draw.rectangle([x + pad, curr_y, x + w - pad, curr_y + row_h], fill=row_bg)

            # Название метрики
            label = f"{item.title} ({item.channel_or_source})" if item.channel_or_source else item.title
            draw.text((x + pad + 8, curr_y + 4), label, fill=palette.text_primary, font=font_cell)

            # Значение метрики
            val_text = item.formatted_value
            bbox = draw.textbbox((0, 0), val_text, font=font_val)
            val_w = bbox[2] - bbox[0]
            val_color = "#00E5FF" if palette == get_theme_palette(ThemeMode.DARK) else palette.text_primary
            draw.text((x + w - pad - val_w - 12, curr_y + 4), val_text, fill=val_color, font=font_val)

            curr_y += row_h

    def _render_cursor_info_widget(self, master_img: Image.Image, draw: ImageDraw.ImageDraw,
                                  widget: WidgetConfig, snapshot: ExportDataSnapshot,
                                  palette: ThemePalette, template: LayoutTemplate) -> None:
        """Отрисовка карточки курсорных измерений с привязкой к конкретному графику."""
        x, y, w, h = widget.rect
        pad = int(widget.style.get("pad", 10))
        binding = widget.binding
        target_plot_id = binding.get("plot_id")

        # Ищем целевой график
        target_plot = template.find_widget(target_plot_id) if target_plot_id else None
        if not target_plot:
            for tw in template.widgets:
                if tw.widget_type == WidgetType.PLOT:
                    target_plot = tw
                    break

        start_y = y + (26 if widget.title else pad)
        curr_y = start_y
        info_sz = int(widget.style.get("font_size", 11))
        title_sz = int(widget.style.get("title_font_size", 11))
        font_header = self.get_font(size=title_sz, bold=True)
        font_label = self.get_font(size=info_sz, bold=False)
        font_val = self.get_font(size=info_sz, bold=True)
        accent_color = "#00E5FF" if palette == get_theme_palette(ThemeMode.DARK) else "#0284C7"

        lines_to_draw: List[Tuple[str, str, str]] = []

        if target_plot:
            c_cfg = target_plot.binding.get("cursors", {})
            c_mode = c_cfg.get("mode", "OFF")
            c_source = c_cfg.get("source") or (target_plot.binding.get("trace_ids", [None])[0])
            plot_title = target_plot.title or target_plot.widget_id

            # Поиск привязанной кривой с учетом регистра и имени
            bound_trace = None
            if c_source and snapshot.traces:
                for tid, tr in snapshot.traces.items():
                    if tid.lower() == str(c_source).lower() or (tr.name and tr.name.lower() == str(c_source).lower()):
                        bound_trace = tr
                        break
            if bound_trace is None:
                traces = [snapshot.traces[tid] for tid in target_plot.binding.get("trace_ids", []) if tid in snapshot.traces]
                if traces:
                    bound_trace = traces[0]

            source_name = bound_trace.name if bound_trace else (c_source or "CH1")
            header_sub = f"График: {plot_title[:20]} [{source_name}]"
            draw.text((x + pad, curr_y), header_sub, fill=palette.text_secondary, font=font_header)
            curr_y += 20

            if c_mode != "OFF":
                # Определяем тип шкалы (время или частота)
                is_freq = (bound_trace.trace_type == TraceType.FREQUENCY_DOMAIN) if bound_trace else False

                has_x = c_mode in ("X", "XY") and binding.get("show_x", True)
                has_y = c_mode in ("Y", "XY") and binding.get("show_y", True)

                if has_x:
                    x1 = float(c_cfg.get("x1", 0.0))
                    x2 = float(c_cfg.get("x2", 0.0))
                    dx = abs(x2 - x1)
                    inv_dx = (1.0 / dx) if dx > 1e-12 else 0.0

                    fmt_x1 = format_freq_si(x1) if is_freq else format_time_si(x1)
                    fmt_x2 = format_freq_si(x2) if is_freq else format_time_si(x2)
                    fmt_dx = format_freq_si(dx) if is_freq else format_time_si(dx)
                    fmt_inv = format_time_si(inv_dx) if is_freq else format_freq_si(inv_dx)

                    y1_at_x1 = np.interp(x1, bound_trace.x_data, bound_trace.y_data) if bound_trace and len(bound_trace.x_data) > 0 else None
                    y2_at_x2 = np.interp(x2, bound_trace.x_data, bound_trace.y_data) if bound_trace and len(bound_trace.x_data) > 0 else None
                    y_unit = bound_trace.y_unit if bound_trace and bound_trace.y_unit else "В"
                    val_x1_str = f"{fmt_x1} (Y: {format_voltage_si(float(y1_at_x1), y_unit)})" if y1_at_x1 is not None else fmt_x1
                    val_x2_str = f"{fmt_x2} (Y: {format_voltage_si(float(y2_at_x2), y_unit)})" if y2_at_x2 is not None else fmt_x2

                    lines_to_draw.append(("X1:", val_x1_str, palette.text_primary))
                    lines_to_draw.append(("X2:", val_x2_str, palette.text_primary))
                    lines_to_draw.append(("ΔX:", fmt_dx, accent_color))
                    if not is_freq:
                        lines_to_draw.append(("1/ΔX:", fmt_inv, accent_color))

                    if c_mode == "X" and y1_at_x1 is not None and y2_at_x2 is not None:
                        dy_at_x = abs(float(y2_at_x2) - float(y1_at_x1))
                        lines_to_draw.append(("ΔY:", format_voltage_si(dy_at_x, y_unit), accent_color))

                if has_y:
                    y1 = float(c_cfg.get("y1", 0.0))
                    y2 = float(c_cfg.get("y2", 0.0))
                    dy = abs(y2 - y1)
                    unit = bound_trace.y_unit if bound_trace and bound_trace.y_unit else "В"

                    fmt_y1 = format_voltage_si(y1, unit)
                    fmt_y2 = format_voltage_si(y2, unit)
                    fmt_dy = format_voltage_si(dy, unit)

                    lines_to_draw.append(("Y1:", fmt_y1, palette.text_primary))
                    lines_to_draw.append(("Y2:", fmt_y2, palette.text_primary))
                    lines_to_draw.append(("ΔY:", fmt_dy, accent_color))
            else:
                # Если режим OFF, но есть глобальные курсоры
                if snapshot.cursors:
                    for cid, cursor in snapshot.cursors.items():
                        label = cursor.label or f"{cursor.cursor_id}:"
                        lines_to_draw.append((label, f"{cursor.value:.4g}", cursor.color))
                else:
                    lines_to_draw.append(("Курсоры:", "ВЫКЛ", palette.text_secondary))
        else:
            for cid, cursor in snapshot.cursors.items():
                label = cursor.label or f"{cursor.cursor_id}:"
                lines_to_draw.append((label, f"{cursor.value:.4g}", cursor.color))

        row_h = 22
        for lbl, val, col in lines_to_draw:
            if curr_y + row_h > y + h - pad:
                break
            draw.text((x + pad + 4, curr_y), lbl, fill=palette.text_secondary, font=font_label)
            bbox = draw.textbbox((0, 0), val, font=font_val)
            val_w = bbox[2] - bbox[0]
            draw.text((x + w - pad - val_w - 6, curr_y), val, fill=col, font=font_val)
            curr_y += row_h

    def _render_shape_widget(self, draw: ImageDraw.ImageDraw, widget: WidgetConfig,
                             palette: ThemePalette) -> None:
        """Отрисовка декоративной рамки, линии или плашки."""
        x, y, w, h = widget.rect
        shape_kind = widget.binding.get("shape", "separator_h")
        color = widget.style.get("color", palette.border_widget)
        thickness = int(widget.style.get("thickness", 2))

        if shape_kind == "separator_h":
            draw.line([x, y + h // 2, x + w, y + h // 2], fill=color, width=thickness)
        elif shape_kind == "separator_v":
            draw.line([x + w // 2, y, x + w // 2, y + h], fill=color, width=thickness)
        elif shape_kind == "box":
            draw.rectangle([x, y, x + w, y + h], outline=color, width=thickness)

    # -------------------------------------------------------------
    # Методы экспорта в файлы и системный буфер
    # -------------------------------------------------------------

    def export_to_file(self, snapshot: ExportDataSnapshot, template: LayoutTemplate,
                       output_path: str, format: Optional[str] = None) -> str:
        """Рендерит и сохраняет изображение в файл (PNG, JPEG, PDF)."""
        img = self.render(snapshot, template)

        ext = os.path.splitext(output_path)[1].lower()
        if not format:
            format = "PNG" if ext == ".png" else ("JPEG" if ext in (".jpg", ".jpeg") else ("PDF" if ext == ".pdf" else "PNG"))

        if format.upper() == "PDF":
            # PDF требует конвертации в RGB
            rgb_img = Image.new("RGB", img.size, (255, 255, 255))
            rgb_img.paste(img, mask=img.split()[3])
            rgb_img.save(output_path, "PDF", resolution=template.canvas.dpi)
        elif format.upper() in ("JPG", "JPEG"):
            rgb_img = Image.new("RGB", img.size, (255, 255, 255))
            rgb_img.paste(img, mask=img.split()[3])
            rgb_img.save(output_path, "JPEG", quality=95)
        else:
            img.save(output_path, "PNG")

        return output_path

    def export_to_bytes(self, snapshot: ExportDataSnapshot, template: LayoutTemplate,
                        format: str = "PNG") -> bytes:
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
        """Копирует готовое изображение в буфер обмена Windows (DIB формат)."""
        img = self.render(snapshot, template)
        output = io.BytesIO()
        # Для DIB конвертируем в RGB и сохраняем без 14-байтного заголовка BMP
        rgb_img = Image.new("RGB", img.size, (255, 255, 255))
        rgb_img.paste(img, mask=img.split()[3])
        rgb_img.convert("RGB").save(output, "BMP")
        data = output.getvalue()[14:]
        output.close()

        try:
            import win32clipboard # type: ignore
            win32clipboard.OpenClipboard()
            win32clipboard.EmptyClipboard()
            win32clipboard.SetClipboardData(win32clipboard.CF_DIB, data)
            win32clipboard.CloseClipboard()
            return True
        except ImportError:
            # Резервный метод через ctypes без внешних зависимостей
            try:
                import ctypes
                from ctypes import wintypes
                user32 = ctypes.windll.user32
                kernel32 = ctypes.windll.kernel32
                CF_DIB = 8
                GMEM_MOVEABLE = 0x0002

                if not user32.OpenClipboard(None):
                    return False
                user32.EmptyClipboard()

                h_mem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
                p_mem = kernel32.GlobalLock(h_mem)
                ctypes.memmove(p_mem, data, len(data))
                kernel32.GlobalUnlock(h_mem)
                user32.SetClipboardData(CF_DIB, h_mem)
                user32.CloseClipboard()
                return True
            except Exception as e:
                print(f"[ExportStudio] Ошибка копирования в буфер обмена: {e}")
                return False
