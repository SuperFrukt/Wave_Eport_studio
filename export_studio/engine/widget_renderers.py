"""
Подключаемые рендереры виджетов (WidgetRenderer) для StudioRenderer.

Каждый тип виджета инкапсулирован в отдельной реализации за единым швом
WidgetRenderer.render(ctx, widget), что изолирует Matplotlib, Mathtext и PIL-логику.
"""

from __future__ import annotations
import base64
import io
import os
import re
from dataclasses import dataclass
from typing import Callable, Dict, List, Optional, Protocol, Tuple, runtime_checkable

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure
from matplotlib.ticker import MultipleLocator
import matplotlib.pyplot as plt

from export_studio.dto import (
    CursorType,
    ExportDataSnapshot,
    MetricItem,
    TraceData,
    TraceType,
)
from export_studio.engine.formatters import format_freq_si, format_time_si, format_voltage_si
from export_studio.engine.themes import ThemePalette, get_theme_palette
from export_studio.template_schema import (
    CursorInfoSpec,
    ImageSpec,
    LayoutTemplate,
    MathSpec,
    MetricsTableSpec,
    PlotSpec,
    ShapeSpec,
    TextSpec,
    ThemeMode,
    WidgetConfig,
    WidgetType,
)


@dataclass
class RenderContext:
    """Общий контекст кадра, передаваемый рендереру виджета."""

    master_img: Image.Image
    draw: ImageDraw.ImageDraw
    snapshot: ExportDataSnapshot
    template: LayoutTemplate
    palette: ThemePalette
    variables: Dict[str, str]
    dpi: int
    get_font: Callable[[int, bool], ImageFont.ImageFont]
    auto_y_limits_fn: Callable[[float, float], Tuple[float, float, float]]


@runtime_checkable
class WidgetRenderer(Protocol):
    """Шов отрисовки отдельного виджета на мастер-холст."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        ...


class PlotWidgetRenderer:
    """Рендерер графиков (осциллограммы, спектры БПФ, АЧХ) через Matplotlib Agg."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        inner_pad = int(widget.style.get("inner_pad", 8))
        plot_x = x + inner_pad
        plot_y = y + (26 if widget.title else inner_pad)
        plot_w = max(10, w - 2 * inner_pad)
        plot_h = max(10, h - (inner_pad + (26 if widget.title else inner_pad)))

        spec = PlotSpec.from_binding(widget.binding)
        traces: List[TraceData] = [
            ctx.snapshot.traces[tid] for tid in spec.trace_ids if tid in ctx.snapshot.traces
        ]

        fig = Figure(figsize=(plot_w / ctx.dpi, plot_h / ctx.dpi), dpi=ctx.dpi)
        try:
            fig.patch.set_facecolor(ctx.palette.plot_bg)
            fig.patch.set_alpha(1.0)

            ax = fig.add_subplot(111)
            ax.set_facecolor(ctx.palette.plot_bg)

            for spine in ax.spines.values():
                spine.set_color(ctx.palette.plot_spine)
                spine.set_linewidth(0.8)

            axis_font_size = float(widget.style.get("axis_font_size", 9))
            ax.tick_params(colors=ctx.palette.text_secondary, labelsize=axis_font_size)

            if spec.show_grid:
                ax.grid(
                    True,
                    color=ctx.palette.grid_color,
                    alpha=ctx.palette.grid_alpha,
                    linestyle=spec.grid_style,
                    linewidth=0.6,
                )

            is_log_x = spec.log_x
            is_log_y = spec.log_y
            for trace in traces:
                t_color = trace.color or ctx.palette.trace_colors.get(trace.trace_id, "#00E5FF")
                x_arr = np.array(trace.x_data)
                y_arr = np.array(trace.y_data)
                if is_log_x:
                    mask = x_arr > 0
                    x_arr, y_arr = x_arr[mask], y_arr[mask]
                if is_log_y:
                    mask = y_arr > 0
                    x_arr, y_arr = x_arr[mask], y_arr[mask]
                ax.plot(
                    x_arr,
                    y_arr,
                    color=t_color,
                    linewidth=trace.line_width,
                    linestyle=trace.line_style,
                    label=trace.name if spec.show_legend else None,
                )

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

            self._apply_limits(ax, spec, traces, ctx.auto_y_limits_fn)

            if spec.show_labels and traces:
                first_t = traces[0]
                ax.set_xlabel(
                    first_t.x_label + (f" ({first_t.x_unit})" if first_t.x_unit else ""),
                    color=ctx.palette.text_secondary,
                    fontsize=axis_font_size,
                )
                ax.set_ylabel(
                    first_t.y_label + (f" ({first_t.y_unit})" if first_t.y_unit else ""),
                    color=ctx.palette.text_secondary,
                    fontsize=axis_font_size,
                )

            self._draw_cursors(ax, spec, ctx.snapshot)

            if spec.show_legend and traces:
                leg = ax.legend(
                    loc="upper right",
                    facecolor=ctx.palette.bg_widget,
                    edgecolor=ctx.palette.border_widget,
                    fontsize=8,
                )
                for text in leg.get_texts():
                    text.set_color(ctx.palette.text_primary)

            fig.tight_layout(pad=0.5)

            canvas = FigureCanvasAgg(fig)
            canvas.draw()
            rgba_buffer = canvas.buffer_rgba()
            plot_img = Image.frombuffer("RGBA", canvas.get_width_height(), rgba_buffer, "raw", "RGBA", 0, 1)
            plot_img = plot_img.resize((plot_w, plot_h), Image.Resampling.LANCZOS)
            ctx.master_img.paste(plot_img, (plot_x, plot_y), plot_img)
        finally:
            plt.close(fig)

    @staticmethod
    def _apply_limits(
        ax,
        spec: PlotSpec,
        traces: List[TraceData],
        auto_y_limits_fn: Callable[[float, float], Tuple[float, float, float]],
    ) -> None:
        if not spec.auto_x and spec.xmin is not None and spec.xmax is not None:
            f_xmin, f_xmax = spec.xmin, spec.xmax
            if spec.log_x:
                f_xmin = max(f_xmin, 1e-12) if f_xmin <= 0 else f_xmin
                f_xmax = f_xmin * 10 if f_xmax <= f_xmin else f_xmax
            ax.set_xlim(f_xmin, f_xmax)

        if not spec.auto_y and spec.ymin is not None and spec.ymax is not None:
            f_ymin, f_ymax = spec.ymin, spec.ymax
            if spec.log_y:
                f_ymin = max(f_ymin, 1e-12) if f_ymin <= 0 else f_ymin
                f_ymax = f_ymin * 10 if f_ymax <= f_ymin else f_ymax
            ax.set_ylim(f_ymin, f_ymax)
        elif not spec.log_y and traces:
            y_extremes = []
            for trace in traces:
                if len(trace.y_data) > 0:
                    y_extremes.append(float(np.min(trace.y_data)))
                    y_extremes.append(float(np.max(trace.y_data)))
            if y_extremes:
                try:
                    f_ymin, f_ymax, f_step = auto_y_limits_fn(min(y_extremes), max(y_extremes))
                    ax.set_ylim(f_ymin, f_ymax)
                    ax.yaxis.set_major_locator(MultipleLocator(f_step))
                except Exception:
                    pass

    @staticmethod
    def _draw_cursors(ax, spec: PlotSpec, snapshot: ExportDataSnapshot) -> None:
        c_spec = spec.cursors
        if c_spec.mode != "OFF":
            if c_spec.mode in ("X", "XY"):
                ax.axvline(c_spec.x1, color=c_spec.color, linestyle=c_spec.line_style, linewidth=c_spec.line_width, alpha=0.9)
                ax.axvline(c_spec.x2, color=c_spec.color, linestyle=c_spec.line_style, linewidth=c_spec.line_width, alpha=0.9)
                y_limits = ax.get_ylim()
                ax.text(c_spec.x1, y_limits[1], " X1", color=c_spec.color, fontsize=8, va="top", ha="left")
                ax.text(c_spec.x2, y_limits[1], " X2", color=c_spec.color, fontsize=8, va="top", ha="left")

            if c_spec.mode in ("Y", "XY"):
                ax.axhline(c_spec.y1, color=c_spec.color, linestyle=c_spec.line_style, linewidth=c_spec.line_width, alpha=0.9)
                ax.axhline(c_spec.y2, color=c_spec.color, linestyle=c_spec.line_style, linewidth=c_spec.line_width, alpha=0.9)
                x_limits = ax.get_xlim()
                ax.text(x_limits[1], c_spec.y1, " Y1 ", color=c_spec.color, fontsize=8, va="bottom", ha="right")
                ax.text(x_limits[1], c_spec.y2, " Y2 ", color=c_spec.color, fontsize=8, va="bottom", ha="right")

        elif spec.show_cursors:
            for cursor in snapshot.cursors.values():
                if not cursor.visible:
                    continue
                if cursor.cursor_type in (CursorType.X, CursorType.PEAK):
                    ax.axvline(
                        cursor.value,
                        color=cursor.color,
                        linestyle=cursor.line_style,
                        linewidth=cursor.line_width,
                        alpha=0.9,
                    )
                elif cursor.cursor_type == CursorType.Y:
                    ax.axhline(
                        cursor.value,
                        color=cursor.color,
                        linestyle=cursor.line_style,
                        linewidth=cursor.line_width,
                        alpha=0.9,
                    )


class TextWidgetRenderer:
    """Рендерер текстового блока с автоподстановкой плейсхолдеров."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        spec = TextSpec.from_binding(widget.binding, fallback_title=widget.title)
        raw_text = spec.template_string

        def repl(match):
            key = match.group(1).strip()
            return ctx.variables.get(key, f"{{{key}}}")

        text = re.sub(r"\{([^}]+)\}", repl, raw_text)

        font_size = int(widget.style.get("font_size", 14))
        font_bold = bool(widget.style.get("font_bold", False))
        font_color = widget.style.get("color", ctx.palette.text_primary)
        align = widget.style.get("align", "left")
        pad = int(widget.style.get("pad", 10))

        font = ctx.get_font(font_size, font_bold)
        line_height = int(font_size * 1.3)
        curr_y = y + pad

        for line in text.split("\n"):
            bbox = ctx.draw.textbbox((0, 0), line, font=font)
            line_w = bbox[2] - bbox[0]
            if align == "center":
                curr_x = x + (w - line_w) // 2
            elif align == "right":
                curr_x = x + w - pad - line_w
            else:
                curr_x = x + pad

            ctx.draw.text((curr_x, curr_y), line, fill=font_color, font=font)
            curr_y += line_height


class MathWidgetRenderer:
    """Рендерер математической формулы LaTeX через Matplotlib mathtext."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        spec = MathSpec.from_binding(widget.binding)
        latex_str = spec.latex
        font_size = int(widget.style.get("font_size", 16))
        color = widget.style.get("color", ctx.palette.text_primary)

        if not latex_str.startswith("$"):
            latex_str = f"${latex_str}$"

        fig = Figure(figsize=(max(1.0, w / 100), max(0.5, h / 100)), dpi=120)
        try:
            fig.patch.set_alpha(0.0)
            ax = fig.add_subplot(111)
            ax.axis("off")
            ax.patch.set_alpha(0.0)
            ax.text(0.5, 0.5, latex_str, fontsize=font_size, color=color, ha="center", va="center", transform=ax.transAxes)

            canvas = FigureCanvasAgg(fig)
            canvas.draw()
            rgba_buffer = canvas.buffer_rgba()
            math_img = Image.frombuffer("RGBA", canvas.get_width_height(), rgba_buffer, "raw", "RGBA", 0, 1)

            bbox = math_img.getbbox()
            if bbox:
                math_img = math_img.crop(bbox)

            mw, mh = math_img.size
            if mw > 0 and mh > 0 and (mw > w - 16 or mh > h - 16):
                scale = min(max(1, w - 16) / mw, max(1, h - 16) / mh)
                math_img = math_img.resize(
                    (max(1, int(mw * scale)), max(1, int(mh * scale))),
                    Image.Resampling.LANCZOS,
                )
                mw, mh = math_img.size

            paste_x = x + (w - mw) // 2
            paste_y = y + (h - mh) // 2
            ctx.master_img.paste(math_img, (paste_x, paste_y), math_img)
        except Exception:
            # Резервная текстовая отрисовка при синтаксической ошибке LaTeX
            font = ctx.get_font(min(font_size, 14), False)
            ctx.draw.text((x + 8, y + max(4, h // 2 - 8)), spec.latex, fill=color, font=font)
        finally:
            plt.close(fig)


class ImageWidgetRenderer:
    """Рендерер произвольной картинки (логотипа, схемы, фото DUT)."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        spec = ImageSpec.from_binding(widget.binding)
        image_id = spec.image_id
        file_path = spec.path
        inner_pad = int(widget.style.get("inner_pad", 6))

        src_img: Optional[Image.Image] = None
        if image_id and image_id in ctx.snapshot.images:
            val = ctx.snapshot.images[image_id]
            if val.startswith("data:image") and "," in val:
                _, b64_data = val.split(",", 1)
                try:
                    with Image.open(io.BytesIO(base64.b64decode(b64_data))) as opened:
                        src_img = opened.convert("RGBA")
                except Exception:
                    src_img = None
            elif os.path.exists(val):
                with Image.open(val) as opened:
                    src_img = opened.convert("RGBA")

        if src_img is None and file_path and os.path.exists(file_path):
            with Image.open(file_path) as opened:
                src_img = opened.convert("RGBA")

        if src_img is None or src_img.width <= 0 or src_img.height <= 0:
            return
        target_w = max(1, w - 2 * inner_pad)
        target_h = max(1, h - 2 * inner_pad)

        if spec.scale_mode == "fit":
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
        else:
            resized = src_img.resize((target_w, target_h), Image.Resampling.LANCZOS)
            paste_x = x + inner_pad
            paste_y = y + inner_pad

        ctx.master_img.paste(resized, (paste_x, paste_y), resized)


class MetricsTableWidgetRenderer:
    """Рендерер таблицы измеренных характеристик сигнала и метаданных."""

    VARIABLE_LABELS: Dict[str, str] = {
        "device.vendor": "Производитель",
        "device.model": "Модель прибора",
        "device.serial": "Серийный №",
        "device.firmware": "Прошивка",
        "session.title": "Протокол",
        "session.operator": "Оператор",
        "session.dut": "Объект (DUT)",
        "session.notes": "Примечание",
        "timestamp": "Время снимка",
        "date": "Дата",
    }

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        pad = int(widget.style.get("pad", 10))
        spec = MetricsTableSpec.from_binding(widget.binding)
        fields = spec.fields

        rows: List[Tuple[str, str]] = []
        if "fields" in widget.binding:
            for key in fields:
                if key in ctx.snapshot.metrics:
                    item = ctx.snapshot.metrics[key]
                    label = f"{item.title} ({item.channel_or_source})" if item.channel_or_source else item.title
                    rows.append((label, item.formatted_value))
                elif key in ctx.variables:
                    label = self.VARIABLE_LABELS.get(key, key)
                    rows.append((label, str(ctx.variables[key])))
        else:
            for item in ctx.snapshot.metrics.values():
                label = f"{item.title} ({item.channel_or_source})" if item.channel_or_source else item.title
                rows.append((label, item.formatted_value))

        if not rows:
            return

        font_sz = int(widget.style.get("font_size", 12))
        font_header = ctx.get_font(font_sz, True)
        font_cell = ctx.get_font(font_sz, False)
        font_val = ctx.get_font(font_sz, True)

        start_y = y + (26 if widget.title else pad)
        row_h = max(20, int(font_sz * 1.9))
        header_h = max(22, int(font_sz * 2.1))

        ctx.draw.rectangle([x + pad, start_y, x + w - pad, start_y + header_h], fill=ctx.palette.table_header_bg)
        ctx.draw.text((x + pad + 8, start_y + 5), "Параметр", fill=ctx.palette.table_header_text, font=font_header)
        ctx.draw.text((x + w - pad - 120, start_y + 5), "Значение", fill=ctx.palette.table_header_text, font=font_header)

        curr_y = start_y + header_h
        is_dark = ctx.palette == get_theme_palette(ThemeMode.DARK)
        for idx, (label, val_text) in enumerate(rows):
            if curr_y + row_h > y + h - pad:
                break
            row_bg = ctx.palette.table_row_alt if idx % 2 == 1 else ctx.palette.bg_widget
            ctx.draw.rectangle([x + pad, curr_y, x + w - pad, curr_y + row_h], fill=row_bg)

            ctx.draw.text((x + pad + 8, curr_y + 4), label, fill=ctx.palette.text_primary, font=font_cell)

            bbox = ctx.draw.textbbox((0, 0), val_text, font=font_val)
            val_w = bbox[2] - bbox[0]
            val_color = "#00E5FF" if is_dark else ctx.palette.text_primary
            ctx.draw.text((x + w - pad - val_w - 12, curr_y + 4), val_text, fill=val_color, font=font_val)

            curr_y += row_h


class CursorInfoWidgetRenderer:
    """Рендерер карточки курсорных измерений с привязкой к целевому графику."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        pad = int(widget.style.get("pad", 10))
        spec = CursorInfoSpec.from_binding(widget.binding)
        target_plot_id = spec.plot_id

        target_plot = ctx.template.find_widget(target_plot_id) if target_plot_id else None
        if not target_plot:
            for tw in ctx.template.widgets:
                if tw.widget_type == WidgetType.PLOT:
                    target_plot = tw
                    break

        curr_y = y + (26 if widget.title else pad)
        info_sz = int(widget.style.get("font_size", 11))
        title_sz = int(widget.style.get("title_font_size", 11))
        font_header = ctx.get_font(title_sz, True)
        font_label = ctx.get_font(info_sz, False)
        font_val = ctx.get_font(info_sz, True)
        accent_color = "#00E5FF" if ctx.palette == get_theme_palette(ThemeMode.DARK) else "#0284C7"

        lines_to_draw: List[Tuple[str, str, str]] = []

        if target_plot:
            plot_spec = PlotSpec.from_binding(target_plot.binding)
            c_spec = plot_spec.cursors
            c_mode = c_spec.mode
            c_source = c_spec.source or (plot_spec.trace_ids[0] if plot_spec.trace_ids else None)
            plot_title = target_plot.title or target_plot.widget_id

            bound_trace = None
            if c_source and ctx.snapshot.traces:
                for tid, tr in ctx.snapshot.traces.items():
                    if tid.lower() == str(c_source).lower() or (tr.name and tr.name.lower() == str(c_source).lower()):
                        bound_trace = tr
                        break
            if bound_trace is None:
                traces = [ctx.snapshot.traces[tid] for tid in plot_spec.trace_ids if tid in ctx.snapshot.traces]
                if traces:
                    bound_trace = traces[0]

            source_name = bound_trace.name if bound_trace else (c_source or "CH1")
            ctx.draw.text(
                (x + pad, curr_y),
                f"График: {plot_title[:20]} [{source_name}]",
                fill=ctx.palette.text_secondary,
                font=font_header,
            )
            curr_y += 20

            if c_mode != "OFF":
                is_freq = (bound_trace.trace_type == TraceType.FREQUENCY_DOMAIN) if bound_trace else False
                has_x = c_mode in ("X", "XY") and spec.show_x
                has_y = c_mode in ("Y", "XY") and spec.show_y

                if has_x:
                    x1, x2 = c_spec.x1, c_spec.x2
                    dx = abs(x2 - x1)
                    inv_dx = (1.0 / dx) if dx > 1e-12 else 0.0

                    fmt_x1 = format_freq_si(x1) if is_freq else format_time_si(x1)
                    fmt_x2 = format_freq_si(x2) if is_freq else format_time_si(x2)
                    fmt_dx = format_freq_si(dx) if is_freq else format_time_si(dx)
                    fmt_inv = format_time_si(inv_dx) if is_freq else format_freq_si(inv_dx)

                    y1_at_x1 = (
                        np.interp(x1, bound_trace.x_data, bound_trace.y_data)
                        if bound_trace and len(bound_trace.x_data) > 0
                        else None
                    )
                    y2_at_x2 = (
                        np.interp(x2, bound_trace.x_data, bound_trace.y_data)
                        if bound_trace and len(bound_trace.x_data) > 0
                        else None
                    )
                    y_unit = bound_trace.y_unit if bound_trace and bound_trace.y_unit else "В"
                    val_x1_str = (
                        f"{fmt_x1} (Y: {format_voltage_si(float(y1_at_x1), y_unit)})"
                        if y1_at_x1 is not None
                        else fmt_x1
                    )
                    val_x2_str = (
                        f"{fmt_x2} (Y: {format_voltage_si(float(y2_at_x2), y_unit)})"
                        if y2_at_x2 is not None
                        else fmt_x2
                    )

                    lines_to_draw.append(("X1:", val_x1_str, ctx.palette.text_primary))
                    lines_to_draw.append(("X2:", val_x2_str, ctx.palette.text_primary))
                    lines_to_draw.append(("ΔX:", fmt_dx, accent_color))
                    if not is_freq:
                        lines_to_draw.append(("1/ΔX:", fmt_inv, accent_color))

                    if c_mode == "X" and y1_at_x1 is not None and y2_at_x2 is not None:
                        dy_at_x = abs(float(y2_at_x2) - float(y1_at_x1))
                        lines_to_draw.append(("ΔY:", format_voltage_si(dy_at_x, y_unit), accent_color))

                if has_y:
                    y1, y2 = c_spec.y1, c_spec.y2
                    dy = abs(y2 - y1)
                    unit = bound_trace.y_unit if bound_trace and bound_trace.y_unit else "В"
                    lines_to_draw.append(("Y1:", format_voltage_si(y1, unit), ctx.palette.text_primary))
                    lines_to_draw.append(("Y2:", format_voltage_si(y2, unit), ctx.palette.text_primary))
                    lines_to_draw.append(("ΔY:", format_voltage_si(dy, unit), accent_color))
            elif ctx.snapshot.cursors:
                for cursor in ctx.snapshot.cursors.values():
                    label = cursor.label or f"{cursor.cursor_id}:"
                    lines_to_draw.append((label, f"{cursor.value:.4g}", cursor.color))
            else:
                lines_to_draw.append(("Курсоры:", "ВЫКЛ", ctx.palette.text_secondary))
        else:
            for cursor in ctx.snapshot.cursors.values():
                label = cursor.label or f"{cursor.cursor_id}:"
                lines_to_draw.append((label, f"{cursor.value:.4g}", cursor.color))

        row_h = 22
        for lbl, val, col in lines_to_draw:
            if curr_y + row_h > y + h - pad:
                break
            ctx.draw.text((x + pad + 4, curr_y), lbl, fill=ctx.palette.text_secondary, font=font_label)
            bbox = ctx.draw.textbbox((0, 0), val, font=font_val)
            val_w = bbox[2] - bbox[0]
            ctx.draw.text((x + w - pad - val_w - 6, curr_y), val, fill=col, font=font_val)
            curr_y += row_h


class ShapeWidgetRenderer:
    """Рендерер декоративной рамки, линии или плашки."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        shape_kind = ShapeSpec.from_binding(widget.binding).shape
        color = widget.style.get("color", ctx.palette.border_widget)
        thickness = int(widget.style.get("thickness", 2))

        if shape_kind == "separator_h":
            ctx.draw.line([x, y + h // 2, x + w, y + h // 2], fill=color, width=thickness)
        elif shape_kind == "separator_v":
            ctx.draw.line([x + w // 2, y, x + w // 2, y + h], fill=color, width=thickness)
        elif shape_kind == "box":
            ctx.draw.rectangle([x, y, x + w, y + h], outline=color, width=thickness)


def create_default_widget_renderers() -> Dict[WidgetType, WidgetRenderer]:
    """Создает стандартный реестр рендереров для всех встроенных типов виджетов."""
    return {
        WidgetType.PLOT: PlotWidgetRenderer(),
        WidgetType.TEXT: TextWidgetRenderer(),
        WidgetType.MATH: MathWidgetRenderer(),
        WidgetType.IMAGE: ImageWidgetRenderer(),
        WidgetType.METRICS_TABLE: MetricsTableWidgetRenderer(),
        WidgetType.CURSOR_INFO: CursorInfoWidgetRenderer(),
        WidgetType.SHAPE: ShapeWidgetRenderer(),
    }
