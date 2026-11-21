"""
Графический интерфейс Export Studio (EditorWindow).

Интерактивный визуальный мастер для компоновки отчетов и изображений:
- Выбор и сохранение/загрузка JSON-шаблонов оформления;
- Переключение цветовых тем (Dark, Light, Print B&W, Blueprint);
- Интерактивный холст: высокоскоростное перемещение (Drag & Drop) и изменение размеров виджетов (60+ FPS);
- Горячие клавиши: Delete (удаление активного виджета), Ctrl+Z (назад), Ctrl+Y (вперед),
  стрелки вверх/вниз/влево/вправо (сдвиг активного виджета только если фокус на холсте сцены);
- Добавление и настройка виджетов: Текст (с подстановкой переменных), Формулы LaTeX,
  Графики (осциллограмма, спектр), Таблицы параметров, Курсоры, Картинки;
- Мгновенный экспорт в PNG / JPEG / PDF и буфер обмена Windows.
"""

from __future__ import annotations
import copy
import os
import sys
import tkinter as tk
from tkinter import filedialog, messagebox
from typing import Any, Dict, List, Optional, Tuple, Union

import customtkinter as ctk
import numpy as np
from PIL import Image, ImageTk

from export_studio.dto import (
    ExportDataSnapshot,
    TraceData,
    TraceType,
    CursorItem,
    CursorType,
    MetricItem,
    MetricCategory,
    DeviceMetadata,
    SessionMetadata,
)
from export_studio.template_schema import (
    LayoutTemplate,
    WidgetConfig,
    WidgetType,
    CanvasConfig,
    ThemeMode,
)
from export_studio.engine.renderer import StudioRenderer
from export_studio.engine.presets import (
    BUILTIN_PRESETS,
    get_preset,
    create_standard_scope_preset,
    create_scope_and_spectrum_preset,
    create_gost_print_preset,
)
from export_studio.engine.themes import get_theme_palette
from export_studio.engine.formatters import format_time_si, format_freq_si, format_voltage_si
from export_studio.gui.bridge import StudioBridgeApi


class AddTraceDialog(ctk.CTkToplevel):
    """Диалоговое окно со списком всех переданных кривых для добавления на график."""

    def __init__(self, parent, available_traces: Dict[str, TraceData], current_trace_ids: List[str], on_add_callback):
        super().__init__(parent)
        self.title("Добавление кривой на график")
        self.geometry("540x440")
        self.minsize(460, 320)
        self.transient(parent)
        self.grab_set()

        self.on_add_callback = on_add_callback

        ctk.CTkLabel(self, text="Доступные кривые в снимке измерений:",
                     font=("Segoe UI", 13, "bold")).pack(anchor="w", padx=16, pady=(14, 6))

        scroll = ctk.CTkScrollableFrame(self)
        scroll.pack(fill="both", expand=True, padx=14, pady=6)

        if not available_traces:
            ctk.CTkLabel(scroll, text="Нет доступных кривых в снимке", text_color="#94A3B8").pack(pady=30)

        for tid, trace in available_traces.items():
            is_added = tid in current_trace_ids
            card = ctk.CTkFrame(scroll, fg_color="#1E293B" if not is_added else "#0F172A", corner_radius=6)
            card.pack(fill="x", padx=4, pady=4)

            col = trace.color or "#00E5FF"
            col_box = ctk.CTkLabel(card, text="   ", fg_color=col, width=16, height=16, corner_radius=3)
            col_box.pack(side="left", padx=10, pady=8)

            info_text = f"{trace.name} (ID: {trace.trace_id})\nТип: {trace.trace_type.value} | Отсчетов: {trace.points_count} | Шкала: {trace.x_unit}/{trace.y_unit}"
            ctk.CTkLabel(card, text=info_text, justify="left", font=("Segoe UI", 11)).pack(side="left", padx=8, pady=6)

            if is_added:
                ctk.CTkLabel(card, text="Уже добавлен", font=("Segoe UI", 10, "italic"), text_color="#94A3B8").pack(side="right", padx=12, pady=6)
            else:
                add_btn = ctk.CTkButton(card, text="+ Добавить", width=95, height=28,
                                        command=lambda t=tid: self._on_select(t))
                add_btn.pack(side="right", padx=10, pady=6)

        btn_close = ctk.CTkButton(self, text="Закрыть", width=100, fg_color="#334155", command=self.destroy)
        btn_close.pack(side="right", padx=16, pady=12)

    def _on_select(self, tid: str):
        self.on_add_callback(tid)
        self.destroy()


def create_demo_snapshot() -> ExportDataSnapshot:
    """Генерирует демонстрационный измерительный снимок для автономного запуска."""
    snapshot = ExportDataSnapshot(
        device=DeviceMetadata(
            vendor="Hantek",
            model="DSO2D10",
            serial="HTK-2026-X88",
            firmware="3.2.14",
            channels=2
        ),
        session=SessionMetadata(
            title="Протокол испытаний аналогового тракта",
            operator="Ведущий инженер",
            dut_name="Усилитель звуковой частоты УЗЧ-01",
            notes="Гармонический сигнал 1 кГц, нагрузка 8 Ом"
        )
    )

    # 1. Осциллограмма CH1 (Вход 1 кГц, 1.0 В)
    t = np.linspace(0, 0.003, 1500, dtype=np.float32)
    v1 = 1.0 * np.sin(2 * np.pi * 1000 * t).astype(np.float32)
    snapshot.add_trace(TraceData(
        trace_id="ch1",
        name="CH1 (Вход генератора)",
        trace_type=TraceType.TIME_DOMAIN,
        x_data=t,
        y_data=v1,
        x_unit="с",
        y_unit="В",
        scale_x=0.0005,
        scale_y=0.5,
        color="#FFD700"
    ))

    # 2. Осциллограмма CH2 (Выход 2.2 В с легким насыщением)
    v2 = (2.2 * np.sin(2 * np.pi * 1000 * t - 0.2) + 0.08 * np.sin(4 * np.pi * 1000 * t)).astype(np.float32)
    snapshot.add_trace(TraceData(
        trace_id="ch2",
        name="CH2 (Выход усилителя)",
        trace_type=TraceType.TIME_DOMAIN,
        x_data=t,
        y_data=v2,
        x_unit="с",
        y_unit="В",
        scale_x=0.0005,
        scale_y=1.0,
        color="#00E5FF"
    ))

    # 3. Спектр FFT
    freqs = np.linspace(0, 20000, 1000, dtype=np.float32)
    amps_db = (-80.0 + 74.0 * np.exp(-((freqs - 1000) / 80) ** 2)
               + 42.0 * np.exp(-((freqs - 2000) / 80) ** 2)
               + 31.0 * np.exp(-((freqs - 3000) / 80) ** 2)).astype(np.float32)
    snapshot.add_trace(TraceData(
        trace_id="fft_ch1",
        name="Спектр FFT (Выход)",
        trace_type=TraceType.FREQUENCY_DOMAIN,
        x_data=freqs,
        y_data=amps_db,
        x_unit="Гц",
        y_unit="дБВ",
        x_label="Частота",
        y_label="Амплитуда",
        color="#FF5252"
    ))

    # 4. Метрики
    snapshot.add_metric(MetricItem(key="vpp", title="Размах Vpp", value=4.42, unit="В", formatted_value="4.42 В"))
    snapshot.add_metric(MetricItem(key="vrms", title="СКЗ Vrms", value=1.56, unit="В", formatted_value="1.56 В"))
    snapshot.add_metric(MetricItem(key="freq", title="Частота", value=1000.0, unit="Гц", formatted_value="1.000 кГц"))
    snapshot.add_metric(MetricItem(key="thd", title="КНИ (THD)", value=0.032, unit="%", formatted_value="0.032 %", category=MetricCategory.DISTORTION))
    snapshot.add_metric(MetricItem(key="snr", title="ОСШ (SNR)", value=72.4, unit="дБ", formatted_value="72.4 дБ", category=MetricCategory.NOISE))

    # 5. Курсоры
    snapshot.add_cursor(CursorItem(cursor_id="x1", cursor_type=CursorType.X, value=0.0005, label="X1: 500 мкс", color="#00FFFF"))
    snapshot.add_cursor(CursorItem(cursor_id="x2", cursor_type=CursorType.X, value=0.0015, label="X2: 1.50 мс", color="#00FFFF"))

    return snapshot


class ExportStudioWindow:
    """
    Контроллер главного окна визуального редактора Export Studio.
    Может работать поверх существующего root окна или создавать свой root.
    """

    def __init__(self, snapshot: Optional[ExportDataSnapshot] = None,
                 template: Optional[LayoutTemplate] = None,
                 parent: Optional[tk.Widget] = None):
        self.snapshot = snapshot or create_demo_snapshot()
        self.template = copy.deepcopy(template or create_standard_scope_preset())
        self.renderer = StudioRenderer()
        self.bridge_api = StudioBridgeApi(
            snapshot=self.snapshot,
            template=self.template,
            renderer=self.renderer
        )

        # Стек истории изменений для Undo / Redo
        self.undo_stack: List[str] = []
        self.redo_stack: List[str] = []
        self._max_history = 50

        # Создаем окно: если есть parent, используем CTkToplevel, иначе CTk
        if parent:
            self.root = ctk.CTkToplevel(parent)
            self.root.transient(parent)
        else:
            self.root = ctk.CTk()

        self.root.title("Export Studio — Мастер экспорта отчетов и изображений")
        self.root.geometry("1400x880")
        self.root.minsize(1050, 680)

        # Состояние редактора
        self.selected_widget_id: Optional[str] = None
        self.drag_data: Dict[str, Any] = {"handle": None, "orig_rect": None, "orig_template_json": None}
        self.preview_scale = 1.0
        self._rendered_image: Optional[Image.Image] = None
        self._tk_image: Optional[ImageTk.PhotoImage] = None
        self._redraw_timer: Optional[str] = None

        self._build_ui()
        self._bind_keyboard_shortcuts()
        self._schedule_render()

    def _build_ui(self) -> None:
        """Построение интерфейса студии."""
        self.root.grid_columnconfigure(0, weight=1)
        self.root.grid_rowconfigure(1, weight=1)

        # ── 1. ВЕРХНИЙ ТУЛБАР ───────────────────────────────────────────────
        self.toolbar = ctk.CTkFrame(self.root, height=48, corner_radius=0)
        self.toolbar.grid(row=0, column=0, sticky="ew", padx=0, pady=0)

        # Пресеты шаблонов
        ctk.CTkLabel(self.toolbar, text="Шаблон:").pack(side="left", padx=(12, 4), pady=8)
        self.preset_combo = ctk.CTkComboBox(
            self.toolbar,
            values=["Стандартный (Dark)", "Осциллограмма + Спектр", "Печатный ГОСТ (Светлый)"],
            command=self._on_preset_selected,
            width=220
        )
        self.preset_combo.pack(side="left", padx=4, pady=8)
        self.preset_combo.set("Стандартный (Dark)")

        # Тема оформления
        ctk.CTkLabel(self.toolbar, text="Тема:").pack(side="left", padx=(14, 4), pady=8)
        self.theme_combo = ctk.CTkComboBox(
            self.toolbar,
            values=["dark", "light", "print_bw", "blueprint"],
            command=self._on_theme_changed,
            width=110
        )
        self.theme_combo.pack(side="left", padx=4, pady=8)
        self.theme_combo.set(self.template.canvas.theme.value)

        # Кнопки Undo / Redo
        self.btn_undo = ctk.CTkButton(self.toolbar, text="↩ Отмена (Ctrl+Z)", width=125,
                                      fg_color="#1E293B", hover_color="#334155",
                                      command=self._undo)
        self.btn_undo.pack(side="left", padx=(10, 2), pady=8)

        self.btn_redo = ctk.CTkButton(self.toolbar, text="↪ Повтор (Ctrl+Y)", width=125,
                                      fg_color="#1E293B", hover_color="#334155",
                                      command=self._redo)
        self.btn_redo.pack(side="left", padx=2, pady=8)

        # Кнопки сохранения и загрузки шаблонов
        ctk.CTkButton(self.toolbar, text="💾 Сохранить", width=105,
                      fg_color="#334155", hover_color="#475569",
                      command=self._on_save_template_clicked).pack(side="left", padx=(8, 3), pady=8)
        ctk.CTkButton(self.toolbar, text="📂 Загрузить", width=105,
                      fg_color="#334155", hover_color="#475569",
                      command=self._on_load_template_clicked).pack(side="left", padx=3, pady=8)

        # Кнопки экспорта (справа)
        ctk.CTkButton(self.toolbar, text="📄 PDF", width=85,
                      fg_color="#0D9488", hover_color="#0F766E",
                      command=lambda: self._export_file("pdf")).pack(side="right", padx=(4, 12), pady=8)

        ctk.CTkButton(self.toolbar, text="🖼 Сохранить PNG", width=120,
                      fg_color="#2563EB", hover_color="#1D4ED8",
                      command=lambda: self._export_file("png")).pack(side="right", padx=4, pady=8)

        ctk.CTkButton(self.toolbar, text="📋 В буфер", width=95,
                      fg_color="#4F46E5", hover_color="#4338CA",
                      command=self._copy_to_clipboard).pack(side="right", padx=4, pady=8)

        # ── 2. ЦЕНТРАЛЬНАЯ РАБОЧАЯ ОБЛАСТЬ ──────────────────────────────────
        self.main_split = ctk.CTkFrame(self.root, fg_color="transparent")
        self.main_split.grid(row=1, column=0, sticky="nsew", padx=10, pady=10)
        self.main_split.grid_columnconfigure(0, weight=1)
        self.main_split.grid_columnconfigure(1, weight=0)
        self.main_split.grid_rowconfigure(0, weight=1)

        # Левая часть: Интерактивный Canvas предпросмотра
        self.canvas_container = ctk.CTkFrame(self.main_split, corner_radius=8)
        self.canvas_container.grid(row=0, column=0, sticky="nsew", padx=(0, 10), pady=0)
        self.canvas_container.grid_rowconfigure(0, weight=1)
        self.canvas_container.grid_columnconfigure(0, weight=1)

        self.preview_canvas = tk.Canvas(
            self.canvas_container,
            bg="#0D0D11",
            highlightthickness=0,
            takefocus=True,
            cursor="cross"
        )
        self.preview_canvas.grid(row=0, column=0, sticky="nsew", padx=6, pady=6)
        self.preview_canvas.bind("<Configure>", self._on_canvas_resize)
        self.preview_canvas.bind("<Button-1>", self._on_canvas_click)
        self.preview_canvas.bind("<B1-Motion>", self._on_canvas_drag)
        self.preview_canvas.bind("<ButtonRelease-1>", self._on_canvas_release)

        # Правая панель: Свойства и добавление виджетов (скроллируемая)
        self.sidebar = ctk.CTkScrollableFrame(self.main_split, width=350, corner_radius=8)
        self.sidebar.grid(row=0, column=1, sticky="nsew", padx=0, pady=0)

        self._build_sidebar_content()

    def _bind_keyboard_shortcuts(self) -> None:
        """Регистрация горячих клавиш (Delete, Ctrl+Z, Ctrl+Y, стрелки)."""
        self.root.bind("<Delete>", self._on_key_delete)
        self.root.bind("<Control-z>", self._on_key_undo)
        self.root.bind("<Control-Z>", self._on_key_undo)
        self.root.bind("<Control-y>", self._on_key_redo)
        self.root.bind("<Control-Y>", self._on_key_redo)
        self.root.bind("<Control-Shift-Z>", self._on_key_redo)
        self.root.bind("<Control-Shift-z>", self._on_key_redo)

        # Навигация стрелками сдвигает активный виджет (с Shift — увеличенный шаг)
        self.root.bind("<Up>", lambda e: self._on_key_arrow(0, -1, e))
        self.root.bind("<Down>", lambda e: self._on_key_arrow(0, 1, e))
        self.root.bind("<Left>", lambda e: self._on_key_arrow(-1, 0, e))
        self.root.bind("<Right>", lambda e: self._on_key_arrow(1, 0, e))

        self.root.bind("<Shift-Up>", lambda e: self._on_key_arrow(0, -4, e))
        self.root.bind("<Shift-Down>", lambda e: self._on_key_arrow(0, 4, e))
        self.root.bind("<Shift-Left>", lambda e: self._on_key_arrow(-4, 0, e))
        self.root.bind("<Shift-Right>", lambda e: self._on_key_arrow(4, 0, e))

    def _is_text_input_focused(self) -> bool:
        """
        Проверяет, находится ли фокус ввода в текстовом поле или комбобоксе,
        чтобы не перехватывать стрелки, Backspace и Delete при наборе текста.
        """
        try:
            focused = self.root.focus_get()
            if focused is None:
                return False
            w_class = focused.winfo_class().lower()
            if any(c in w_class for c in ("entry", "text", "combobox", "spinbox", "listbox")):
                return True
            name = str(focused).lower()
            if "entry" in name or "text" in name:
                return True
        except Exception:
            pass
        return False

    # -------------------------------------------------------------
    # Undo / Redo механизм
    # -------------------------------------------------------------

    def _save_undo_state(self) -> None:
        """Сохраняет текущее состояние разметки шаблона в стек отмены."""
        state = self.template.to_json()
        if not self.undo_stack or self.undo_stack[-1] != state:
            self.undo_stack.append(state)
            if len(self.undo_stack) > self._max_history:
                self.undo_stack.pop(0)
            self.redo_stack.clear()

    def _undo(self) -> None:
        """Отмена последнего действия (Ctrl+Z)."""
        if not self.undo_stack:
            return
        current_state = self.template.to_json()
        self.redo_stack.append(current_state)
        prev_state = self.undo_stack.pop()
        self.template = LayoutTemplate.from_json(prev_state)
        if self.selected_widget_id and not self.template.find_widget(self.selected_widget_id):
            self.selected_widget_id = None
        self.theme_combo.set(self.template.canvas.theme.value)
        self._build_sidebar_content()
        self._schedule_render()

    def _redo(self) -> None:
        """Повтор отмененного действия (Ctrl+Y)."""
        if not self.redo_stack:
            return
        current_state = self.template.to_json()
        self.undo_stack.append(current_state)
        next_state = self.redo_stack.pop()
        self.template = LayoutTemplate.from_json(next_state)
        if self.selected_widget_id and not self.template.find_widget(self.selected_widget_id):
            self.selected_widget_id = None
        self.theme_combo.set(self.template.canvas.theme.value)
        self._build_sidebar_content()
        self._schedule_render()

    def _on_key_undo(self, event=None):
        if self._is_text_input_focused():
            return
        self._undo()
        return "break"

    def _on_key_redo(self, event=None):
        if self._is_text_input_focused():
            return
        self._redo()
        return "break"

    def _on_key_delete(self, event=None):
        if self._is_text_input_focused():
            return
        if self.selected_widget_id:
            self._save_undo_state()
            self._delete_selected_widget()
            return "break"

    def _on_key_arrow(self, dx: int, dy: int, event=None):
        """Перемещение активного виджета стрелками клавиатуры."""
        if self._is_text_input_focused():
            return  # Позволяем текстовому курсору двигаться внутри строки ввода
        if not self.selected_widget_id:
            return

        w = self.template.find_widget(self.selected_widget_id)
        if not w:
            return

        self._save_undo_state()
        snap = self.template.canvas.grid_size if self.template.canvas.grid_snap else 5
        multiplier = 2 if (event and (event.state & 0x0001)) else 1
        step = max(1, (snap // 2) if snap > 10 else snap) * multiplier

        ox, oy, ow, oh = w.rect
        new_x = max(0, ox + dx * step)
        new_y = max(0, oy + dy * step)
        w.rect = (new_x, new_y, ow, oh)

        # Обновляем координаты в сайдбаре
        if hasattr(self, "entry_x"):
            self.entry_x.delete(0, "end"); self.entry_x.insert(0, str(w.rect[0]))
            self.entry_y.delete(0, "end"); self.entry_y.insert(0, str(w.rect[1]))

        # Мгновенно обновляем рамку выделения и бейдж, затем рендер
        self._draw_selection_overlay(w, show_badge=True)
        self._schedule_render()
        return "break"

    # -------------------------------------------------------------
    # Панель свойств виджетов
    # -------------------------------------------------------------

    def _build_sidebar_content(self) -> None:
        """Построение элементов правой панели свойств."""
        for child in self.sidebar.winfo_children():
            child.destroy()

        # ── БЛОК 1: ДОБАВЛЕНИЕ НОВЫХ ВИДЖЕТОВ ───────────────
        add_lbl = ctk.CTkLabel(self.sidebar, text="ДОБАВИТЬ ВИДЖЕТ", font=("Segoe UI", 12, "bold"), text_color="#94A3B8")
        add_lbl.pack(anchor="w", padx=8, pady=(4, 6))

        btn_grid = ctk.CTkFrame(self.sidebar, fg_color="transparent")
        btn_grid.pack(fill="x", padx=4, pady=2)
        btn_grid.grid_columnconfigure((0, 1), weight=1)

        ctk.CTkButton(btn_grid, text="+ Текст", width=140, height=32,
                      command=lambda: self._add_widget(WidgetType.TEXT)).grid(row=0, column=0, padx=3, pady=3, sticky="ew")
        ctk.CTkButton(btn_grid, text="+ Формула LaTeX", width=140, height=32,
                      command=lambda: self._add_widget(WidgetType.MATH)).grid(row=0, column=1, padx=3, pady=3, sticky="ew")
        ctk.CTkButton(btn_grid, text="+ График", width=140, height=32,
                      command=lambda: self._add_widget(WidgetType.PLOT)).grid(row=1, column=0, padx=3, pady=3, sticky="ew")
        ctk.CTkButton(btn_grid, text="+ Таблица метрик", width=140, height=32,
                      command=lambda: self._add_widget(WidgetType.METRICS_TABLE)).grid(row=1, column=1, padx=3, pady=3, sticky="ew")
        ctk.CTkButton(btn_grid, text="+ Картинка / Схема", width=140, height=32,
                      command=lambda: self._add_widget(WidgetType.IMAGE)).grid(row=2, column=0, padx=3, pady=3, sticky="ew")
        ctk.CTkButton(btn_grid, text="+ Курсоры", width=140, height=32,
                      command=lambda: self._add_widget(WidgetType.CURSOR_INFO)).grid(row=2, column=1, padx=3, pady=3, sticky="ew")

        # ── БЛОК 2: СВОЙСТВА ВЫДЕЛЕННОГО ВИДЖЕТА ────────────
        sep = ctk.CTkFrame(self.sidebar, height=2, fg_color="#334155")
        sep.pack(fill="x", padx=4, pady=(14, 10))

        prop_lbl = ctk.CTkLabel(self.sidebar, text="СВОЙСТВА ВИДЖЕТА", font=("Segoe UI", 12, "bold"), text_color="#94A3B8")
        prop_lbl.pack(anchor="w", padx=8, pady=(0, 6))

        sel_widget = self.template.find_widget(self.selected_widget_id) if self.selected_widget_id else None
        if not sel_widget:
            empty_lbl = ctk.CTkLabel(self.sidebar, text="Кликните на виджет на холсте\nдля перемещения и редактирования",
                                     text_color="#64748B", justify="center")
            empty_lbl.pack(fill="x", padx=12, pady=40)
            return

        # Идентификатор и тип
        info_str = f"Тип: {sel_widget.widget_type.value} | ID: {sel_widget.widget_id}"
        ctk.CTkLabel(self.sidebar, text=info_str, font=("Segoe UI", 11), text_color="#38BDF8").pack(anchor="w", padx=8, pady=2)

        # Заголовок карточки
        ctk.CTkLabel(self.sidebar, text="Заголовок:").pack(anchor="w", padx=8, pady=(6, 2))
        self.entry_title = ctk.CTkEntry(self.sidebar)
        self.entry_title.pack(fill="x", padx=8, pady=2)
        self.entry_title.insert(0, sel_widget.title)
        self.entry_title.bind("<KeyRelease>", self._on_title_changed)

        # Координаты X, Y, W, H
        geom_frame = ctk.CTkFrame(self.sidebar, fg_color="transparent")
        geom_frame.pack(fill="x", padx=4, pady=6)
        geom_frame.grid_columnconfigure((0, 1, 2, 3), weight=1)

        x, y, w, h = sel_widget.rect
        ctk.CTkLabel(geom_frame, text="X:").grid(row=0, column=0, padx=2)
        self.entry_x = ctk.CTkEntry(geom_frame, width=54)
        self.entry_x.grid(row=0, column=1, padx=2)
        self.entry_x.insert(0, str(x))
        self.entry_x.bind("<Return>", self._on_geometry_applied)

        ctk.CTkLabel(geom_frame, text="Y:").grid(row=0, column=2, padx=2)
        self.entry_y = ctk.CTkEntry(geom_frame, width=54)
        self.entry_y.grid(row=0, column=3, padx=2)
        self.entry_y.insert(0, str(y))
        self.entry_y.bind("<Return>", self._on_geometry_applied)

        ctk.CTkLabel(geom_frame, text="W:").grid(row=1, column=0, padx=2, pady=4)
        self.entry_w = ctk.CTkEntry(geom_frame, width=54)
        self.entry_w.grid(row=1, column=1, padx=2, pady=4)
        self.entry_w.insert(0, str(w))
        self.entry_w.bind("<Return>", self._on_geometry_applied)

        ctk.CTkLabel(geom_frame, text="H:").grid(row=1, column=2, padx=2, pady=4)
        self.entry_h = ctk.CTkEntry(geom_frame, width=54)
        self.entry_h.grid(row=1, column=3, padx=2, pady=4)
        self.entry_h.insert(0, str(h))
        self.entry_h.bind("<Return>", self._on_geometry_applied)

        # ── Специфичные настройки по типу виджета ────────────
        if sel_widget.widget_type == WidgetType.TEXT:
            ctk.CTkLabel(self.sidebar, text="Шаблон текста:").pack(anchor="w", padx=8, pady=(8, 2))
            self.txt_template = ctk.CTkTextbox(self.sidebar, height=90)
            self.txt_template.pack(fill="x", padx=8, pady=2)
            self.txt_template.insert("1.0", sel_widget.binding.get("template_string", ""))
            self.txt_template.bind("<KeyRelease>", self._on_text_content_changed)

            # Быстрая вставка переменных
            ctk.CTkLabel(self.sidebar, text="Вставить переменную:", font=("Segoe UI", 10), text_color="#94A3B8").pack(anchor="w", padx=8, pady=(4, 1))
            var_combo = ctk.CTkComboBox(
                self.sidebar,
                values=["{device.model}", "{date}", "{timestamp}", "{session.operator}",
                        "{session.dut}", "{metric.vpp}", "{metric.freq}", "{metric.thd}"],
                command=self._insert_variable
            )
            var_combo.pack(fill="x", padx=8, pady=2)

        elif sel_widget.widget_type == WidgetType.MATH:
            ctk.CTkLabel(self.sidebar, text="LaTeX выражение:").pack(anchor="w", padx=8, pady=(8, 2))
            self.entry_latex = ctk.CTkEntry(self.sidebar)
            self.entry_latex.pack(fill="x", padx=8, pady=2)
            self.entry_latex.insert(0, sel_widget.binding.get("latex", r"f(t) = A \sin(\omega t)"))
            self.entry_latex.bind("<KeyRelease>", self._on_latex_changed)

            # Предустановленные формулы
            ctk.CTkLabel(self.sidebar, text="Примеры выражений:", font=("Segoe UI", 10), text_color="#94A3B8").pack(anchor="w", padx=8, pady=(4, 1))
            latex_presets = ctk.CTkComboBox(
                self.sidebar,
                values=[
                    r"THD = \frac{\sqrt{V_2^2 + V_3^2 + \dots}}{V_1} \times 100\%",
                    r"V_{RMS} = \frac{V_{pp}}{2\sqrt{2}}",
                    r"SNR = 20 \log_{10}\left(\frac{V_{signal}}{V_{noise}}\right)",
                    r"f_0 = \frac{1}{2\pi \sqrt{L C}}"
                ],
                command=self._insert_latex_preset
            )
            latex_presets.pack(fill="x", padx=8, pady=2)

        elif sel_widget.widget_type == WidgetType.PLOT:
            # ── 1. УПРАВЛЕНИЕ КРИВЫМИ ГРАФИКА ───────────────
            ctk.CTkLabel(self.sidebar, text="КРИВЫЕ ГРАФИКА", font=("Segoe UI", 11, "bold"), text_color="#94A3B8").pack(anchor="w", padx=8, pady=(10, 4))
            curr_traces = sel_widget.binding.get("trace_ids", [])

            traces_list_frame = ctk.CTkFrame(self.sidebar, fg_color="#1E293B", corner_radius=6)
            traces_list_frame.pack(fill="x", padx=6, pady=2)

            if not curr_traces:
                ctk.CTkLabel(traces_list_frame, text="Кривые не добавлены", font=("Segoe UI", 10, "italic"), text_color="#64748B").pack(pady=6)
            else:
                for tid in curr_traces:
                    row = ctk.CTkFrame(traces_list_frame, fg_color="transparent")
                    row.pack(fill="x", padx=4, pady=2)

                    trace_obj = self.snapshot.traces.get(tid)
                    t_col = (trace_obj.color if trace_obj else None) or "#00E5FF"
                    t_name = (trace_obj.name if trace_obj else tid)

                    col_indicator = ctk.CTkLabel(row, text=" ", fg_color=t_col, width=12, height=12, corner_radius=2)
                    col_indicator.pack(side="left", padx=(4, 6))

                    lbl_text = f"{t_name} ({tid})"
                    ctk.CTkLabel(row, text=lbl_text[:24], font=("Segoe UI", 10)).pack(side="left", padx=2)

                    btn_del_trace = ctk.CTkButton(
                        row, text="✕", width=22, height=20,
                        fg_color="#DC2626", hover_color="#B91C1C", font=("Segoe UI", 10, "bold"),
                        command=lambda t=tid: self._on_remove_trace_from_plot(t)
                    )
                    btn_del_trace.pack(side="right", padx=4)

            ctk.CTkButton(
                self.sidebar, text="+ Добавить кривую...",
                height=28, fg_color="#0284C7", hover_color="#0369A1",
                command=self._open_add_trace_dialog
            ).pack(fill="x", padx=6, pady=(4, 8))

            # ── 2. ПРЕДЕЛЫ ОТОБРАЖЕНИЯ (ШКАЛЫ) ─────────────
            ctk.CTkLabel(self.sidebar, text="ПРЕДЕЛЫ ШКАЛ (МАСШТАБ)", font=("Segoe UI", 11, "bold"), text_color="#94A3B8").pack(anchor="w", padx=8, pady=(8, 4))
            limits_frame = ctk.CTkFrame(self.sidebar, fg_color="#1E293B", corner_radius=6)
            limits_frame.pack(fill="x", padx=6, pady=2)

            # Ось X
            auto_x = sel_widget.binding.get("auto_x", True)
            self.chk_auto_x = ctk.CTkCheckBox(
                limits_frame, text="Авто-масштаб X", font=("Segoe UI", 11),
                command=self._on_toggle_auto_limits
            )
            self.chk_auto_x.pack(anchor="w", padx=8, pady=(6, 2))
            if auto_x: self.chk_auto_x.select()

            x_box = ctk.CTkFrame(limits_frame, fg_color="transparent")
            x_box.pack(fill="x", padx=8, pady=2)
            ctk.CTkLabel(x_box, text="X min:", font=("Segoe UI", 10)).pack(side="left", padx=2)
            self.entry_xmin = ctk.CTkEntry(x_box, width=65, height=24)
            self.entry_xmin.pack(side="left", padx=2)
            if sel_widget.binding.get("xmin") is not None:
                self.entry_xmin.insert(0, str(sel_widget.binding["xmin"]))
            self.entry_xmin.bind("<Return>", self._on_limits_applied)

            ctk.CTkLabel(x_box, text="X max:", font=("Segoe UI", 10)).pack(side="left", padx=(6, 2))
            self.entry_xmax = ctk.CTkEntry(x_box, width=65, height=24)
            self.entry_xmax.pack(side="left", padx=2)
            if sel_widget.binding.get("xmax") is not None:
                self.entry_xmax.insert(0, str(sel_widget.binding["xmax"]))
            self.entry_xmax.bind("<Return>", self._on_limits_applied)

            # Ось Y
            auto_y = sel_widget.binding.get("auto_y", True)
            self.chk_auto_y = ctk.CTkCheckBox(
                limits_frame, text="Авто-масштаб Y", font=("Segoe UI", 11),
                command=self._on_toggle_auto_limits
            )
            self.chk_auto_y.pack(anchor="w", padx=8, pady=(6, 2))
            if auto_y: self.chk_auto_y.select()

            y_box = ctk.CTkFrame(limits_frame, fg_color="transparent")
            y_box.pack(fill="x", padx=8, pady=2)
            ctk.CTkLabel(y_box, text="Y min:", font=("Segoe UI", 10)).pack(side="left", padx=2)
            self.entry_ymin = ctk.CTkEntry(y_box, width=65, height=24)
            self.entry_ymin.pack(side="left", padx=2)
            if sel_widget.binding.get("ymin") is not None:
                self.entry_ymin.insert(0, str(sel_widget.binding["ymin"]))
            self.entry_ymin.bind("<Return>", self._on_limits_applied)

            ctk.CTkLabel(y_box, text="Y max:", font=("Segoe UI", 10)).pack(side="left", padx=(6, 2))
            self.entry_ymax = ctk.CTkEntry(y_box, width=65, height=24)
            self.entry_ymax.pack(side="left", padx=2)
            if sel_widget.binding.get("ymax") is not None:
                self.entry_ymax.insert(0, str(sel_widget.binding["ymax"]))
            self.entry_ymax.bind("<Return>", self._on_limits_applied)

            btn_reset_limits = ctk.CTkButton(
                limits_frame, text="Сбросить шкалы в Авто", height=24,
                fg_color="#334155", hover_color="#475569", font=("Segoe UI", 10),
                command=self._on_reset_limits_to_auto
            )
            btn_reset_limits.pack(fill="x", padx=8, pady=(4, 8))

            # ── 3. УПРАВЛЕНИЕ КУРСОРНЫМИ ИЗМЕРЕНИЯМИ ──────
            ctk.CTkLabel(self.sidebar, text="КУРСОРНЫЕ ИЗМЕРЕНИЯ", font=("Segoe UI", 11, "bold"), text_color="#94A3B8").pack(anchor="w", padx=8, pady=(10, 4))
            cur_frame = ctk.CTkFrame(self.sidebar, fg_color="#1E293B", corner_radius=6)
            cur_frame.pack(fill="x", padx=6, pady=2)

            plot_cursors = sel_widget.binding.setdefault("cursors", {})
            curr_c_mode = plot_cursors.get("mode", "OFF")

            ctk.CTkLabel(cur_frame, text="Режим курсоров:", font=("Segoe UI", 10)).pack(anchor="w", padx=8, pady=(4, 2))
            self.seg_cur_mode = ctk.CTkSegmentedButton(
                cur_frame, values=["ВЫКЛ", "X", "Y", "XY"],
                command=self._on_cursor_mode_segmented
            )
            self.seg_cur_mode.pack(fill="x", padx=8, pady=2)
            seg_map = {"OFF": "ВЫКЛ", "X": "X", "Y": "Y", "XY": "XY"}
            self.seg_cur_mode.set(seg_map.get(curr_c_mode, "ВЫКЛ"))

            # Выбор источника курсоров (канала)
            ctk.CTkLabel(cur_frame, text="Канал курсоров:", font=("Segoe UI", 10)).pack(anchor="w", padx=8, pady=(6, 2))
            src_opts = curr_traces if curr_traces else ["ch1"]
            self.combo_cur_src = ctk.CTkComboBox(
                cur_frame, values=src_opts,
                command=self._on_cursor_source_changed
            )
            self.combo_cur_src.pack(fill="x", padx=8, pady=2)
            self.combo_cur_src.set(plot_cursors.get("source", src_opts[0]))

            # Поля X1, X2
            if curr_c_mode in ("X", "XY"):
                x_cur_box = ctk.CTkFrame(cur_frame, fg_color="transparent")
                x_cur_box.pack(fill="x", padx=8, pady=4)
                ctk.CTkLabel(x_cur_box, text="X1:", font=("Segoe UI", 10)).pack(side="left", padx=2)
                self.entry_cur_x1 = ctk.CTkEntry(x_cur_box, width=70, height=24)
                self.entry_cur_x1.pack(side="left", padx=2)
                self.entry_cur_x1.insert(0, f"{float(plot_cursors.get('x1', 0.0)):.4g}")
                self.entry_cur_x1.bind("<Return>", self._on_cursor_coords_applied)

                ctk.CTkLabel(x_cur_box, text="X2:", font=("Segoe UI", 10)).pack(side="left", padx=(6, 2))
                self.entry_cur_x2 = ctk.CTkEntry(x_cur_box, width=70, height=24)
                self.entry_cur_x2.pack(side="left", padx=2)
                self.entry_cur_x2.insert(0, f"{float(plot_cursors.get('x2', 0.0)):.4g}")
                self.entry_cur_x2.bind("<Return>", self._on_cursor_coords_applied)

                # Дельта и кнопка центрирования
                dx = abs(float(plot_cursors.get('x2', 0.0)) - float(plot_cursors.get('x1', 0.0)))
                inv_dx = (1.0 / dx) if dx > 1e-12 else 0.0
                ctk.CTkLabel(cur_frame, text=f"ΔX: {format_time_si(dx)} | 1/ΔX: {format_freq_si(inv_dx)}",
                             font=("Segoe UI", 10, "bold"), text_color="#38BDF8").pack(anchor="w", padx=10, pady=2)

                ctk.CTkButton(
                    cur_frame, text="Курсоры X в центр", height=22,
                    fg_color="#334155", hover_color="#475569", font=("Segoe UI", 10),
                    command=self._on_center_x_cursors
                ).pack(fill="x", padx=8, pady=2)

            # Поля Y1, Y2
            if curr_c_mode in ("Y", "XY"):
                y_cur_box = ctk.CTkFrame(cur_frame, fg_color="transparent")
                y_cur_box.pack(fill="x", padx=8, pady=4)
                ctk.CTkLabel(y_cur_box, text="Y1:", font=("Segoe UI", 10)).pack(side="left", padx=2)
                self.entry_cur_y1 = ctk.CTkEntry(y_cur_box, width=70, height=24)
                self.entry_cur_y1.pack(side="left", padx=2)
                self.entry_cur_y1.insert(0, f"{float(plot_cursors.get('y1', 0.0)):.4g}")
                self.entry_cur_y1.bind("<Return>", self._on_cursor_coords_applied)

                ctk.CTkLabel(y_cur_box, text="Y2:", font=("Segoe UI", 10)).pack(side="left", padx=(6, 2))
                self.entry_cur_y2 = ctk.CTkEntry(y_cur_box, width=70, height=24)
                self.entry_cur_y2.pack(side="left", padx=2)
                self.entry_cur_y2.insert(0, f"{float(plot_cursors.get('y2', 0.0)):.4g}")
                self.entry_cur_y2.bind("<Return>", self._on_cursor_coords_applied)

                dy = abs(float(plot_cursors.get('y2', 0.0)) - float(plot_cursors.get('y1', 0.0)))
                ctk.CTkLabel(cur_frame, text=f"ΔY: {format_voltage_si(dy)}",
                             font=("Segoe UI", 10, "bold"), text_color="#38BDF8").pack(anchor="w", padx=10, pady=2)

                ctk.CTkButton(
                    cur_frame, text="Курсоры Y в центр", height=22,
                    fg_color="#334155", hover_color="#475569", font=("Segoe UI", 10),
                    command=self._on_center_y_cursors
                ).pack(fill="x", padx=8, pady=2)

            # Чекбоксы сетки и логарифмической шкалы
            self.chk_grid = ctk.CTkCheckBox(self.sidebar, text="Сетка графика",
                                            command=self._on_plot_toggles_changed)
            self.chk_grid.pack(anchor="w", padx=10, pady=(8, 2))
            if sel_widget.binding.get("show_grid", True): self.chk_grid.select()

            self.chk_logx = ctk.CTkCheckBox(self.sidebar, text="Логарифмическая шкала X (БПФ)",
                                            command=self._on_plot_toggles_changed)
            self.chk_logx.pack(anchor="w", padx=10, pady=2)
            if sel_widget.binding.get("log_x", False): self.chk_logx.select()

        elif sel_widget.widget_type == WidgetType.CURSOR_INFO:
            # ── ПРИВЯЗКА К ОБЪЕКТУ ГРАФИКА ──────────────────
            ctk.CTkLabel(self.sidebar, text="ПРИВЯЗКА К ГРАФИКУ", font=("Segoe UI", 11, "bold"), text_color="#94A3B8").pack(anchor="w", padx=8, pady=(8, 4))
            bind_frame = ctk.CTkFrame(self.sidebar, fg_color="#1E293B", corner_radius=6)
            bind_frame.pack(fill="x", padx=6, pady=2)

            plot_widgets = [w for w in self.template.widgets if w.widget_type == WidgetType.PLOT]
            plot_display_names = [f"{w.title or w.widget_id} ({w.widget_id})" for w in plot_widgets]
            plot_id_map = {f"{w.title or w.widget_id} ({w.widget_id})": w.widget_id for w in plot_widgets}

            curr_target_id = sel_widget.binding.get("plot_id", plot_widgets[0].widget_id if plot_widgets else "")
            curr_target_name = next((name for name, pid in plot_id_map.items() if pid == curr_target_id), (plot_display_names[0] if plot_display_names else "Нет графиков"))

            ctk.CTkLabel(bind_frame, text="График-источник:", font=("Segoe UI", 10)).pack(anchor="w", padx=8, pady=(6, 2))
            self.combo_target_plot = ctk.CTkComboBox(
                bind_frame, values=plot_display_names or ["Нет графиков"],
                command=lambda val: self._on_cursor_info_target_changed(plot_id_map.get(val, ""))
            )
            self.combo_target_plot.pack(fill="x", padx=8, pady=4)
            self.combo_target_plot.set(curr_target_name)

            # Выбор существующих курсоров для отображения
            ctk.CTkLabel(bind_frame, text="Отображаемые курсоры:", font=("Segoe UI", 10)).pack(anchor="w", padx=8, pady=(6, 2))
            self.chk_info_show_x = ctk.CTkCheckBox(
                bind_frame, text="Шкала X (X1, X2, ΔX, 1/ΔX)", font=("Segoe UI", 11),
                command=self._on_cursor_info_toggles_changed
            )
            self.chk_info_show_x.pack(anchor="w", padx=10, pady=2)
            if sel_widget.binding.get("show_x", True): self.chk_info_show_x.select()

            self.chk_info_show_y = ctk.CTkCheckBox(
                bind_frame, text="Шкала Y (Y1, Y2, ΔY)", font=("Segoe UI", 11),
                command=self._on_cursor_info_toggles_changed
            )
            self.chk_info_show_y.pack(anchor="w", padx=10, pady=(2, 8))
            if sel_widget.binding.get("show_y", True): self.chk_info_show_y.select()

        elif sel_widget.widget_type == WidgetType.IMAGE:
            ctk.CTkButton(self.sidebar, text="📁 Выбрать файл картинки...",
                          command=self._on_choose_image_file).pack(fill="x", padx=8, pady=10)

        # ── Кнопки управления виджетом ──────────────────────
        btn_layer_frame = ctk.CTkFrame(self.sidebar, fg_color="transparent")
        btn_layer_frame.pack(fill="x", padx=4, pady=(16, 6))
        btn_layer_frame.grid_columnconfigure((0, 1), weight=1)

        ctk.CTkButton(btn_layer_frame, text="▲ Слой выше", width=130,
                      fg_color="#334155", hover_color="#475569",
                      command=self._move_layer_up).grid(row=0, column=0, padx=2)
        ctk.CTkButton(btn_layer_frame, text="▼ Слой ниже", width=130,
                      fg_color="#334155", hover_color="#475569",
                      command=self._move_layer_down).grid(row=0, column=1, padx=2)

        ctk.CTkButton(self.sidebar, text="🗑 Удалить виджет (Del)", fg_color="#DC2626", hover_color="#B91C1C",
                      command=self._delete_selected_widget).pack(fill="x", padx=8, pady=(10, 14))

    # -------------------------------------------------------------
    # Рендеринг и обновление предпросмотра
    # -------------------------------------------------------------

    def _schedule_render(self) -> None:
        """Отложенный рендеринг (debounce) для плавности интерфейса."""
        if self._redraw_timer:
            self.root.after_cancel(self._redraw_timer)
        self._redraw_timer = self.root.after(35, self._perform_render)

    def _perform_render(self) -> None:
        """Рендерит изображение через StudioRenderer и отрисовывает на Canvas."""
        self._redraw_timer = None
        c_w = self.preview_canvas.winfo_width()
        c_h = self.preview_canvas.winfo_height()
        if c_w < 50 or c_h < 50:
            return

        # 1. Рендерим полное изображение в память
        full_img = self.renderer.render(self.snapshot, self.template)
        self._rendered_image = full_img

        # 2. Масштабируем под размер Tk Canvas с сохранением пропорций
        canvas_cfg = self.template.canvas
        scale_x = (c_w - 20) / canvas_cfg.width
        scale_y = (c_h - 20) / canvas_cfg.height
        self.preview_scale = min(scale_x, scale_y)

        disp_w = max(10, int(canvas_cfg.width * self.preview_scale))
        disp_h = max(10, int(canvas_cfg.height * self.preview_scale))

        resized = full_img.resize((disp_w, disp_h), Image.Resampling.BILINEAR)
        self._tk_image = ImageTk.PhotoImage(resized)

        # 3. Размещаем на Tk Canvas по центру
        self.preview_canvas.delete("all")
        self.canvas_offset_x = (c_w - disp_w) // 2
        self.canvas_offset_y = (c_h - disp_h) // 2

        self.preview_canvas.create_image(
            self.canvas_offset_x, self.canvas_offset_y,
            image=self._tk_image,
            anchor="nw",
            tags="background_img"
        )

        # 4. Отрисовываем интерактивную рамку вокруг выбранного виджета
        if self.selected_widget_id:
            w = self.template.find_widget(self.selected_widget_id)
            if w:
                self._draw_selection_overlay(w)

    def _draw_selection_overlay(self, widget: WidgetConfig, show_badge: bool = False) -> None:
        """
        Рисует легковесную рамку выделения, маркеры изменения размера и бейдж координат.
        Работает с нулевой задержкой (<0.1 мс), обеспечивая 60+ FPS при перетаскивании.
        """
        self.preview_canvas.delete("selection")

        wx, wy, ww, wh = widget.rect
        s = self.preview_scale
        ox, oy = getattr(self, "canvas_offset_x", 0), getattr(self, "canvas_offset_y", 0)

        sx1 = ox + int(wx * s)
        sy1 = oy + int(wy * s)
        sx2 = ox + int((wx + ww) * s)
        sy2 = oy + int((wy + wh) * s)

        # Пунктирная рамка выделения
        self.preview_canvas.create_rectangle(
            sx1, sy1, sx2, sy2,
            outline="#38BDF8", width=2, dash=(4, 3),
            tags="selection"
        )

        # Угловые маркеры (handles)
        hs = 4
        corners = [
            (sx1, sy1, "nw"),
            (sx2, sy1, "ne"),
            (sx1, sy2, "sw"),
            (sx2, sy2, "se")
        ]
        for cx, cy, handle_name in corners:
            self.preview_canvas.create_rectangle(
                cx - hs, cy - hs, cx + hs, cy + hs,
                fill="#38BDF8", outline="#FFFFFF",
                tags=("selection", f"handle_{handle_name}")
            )

        # Информационный бейдж координат во время активного перемещения/ресайза
        if show_badge:
            badge_text = f"X: {wx}, Y: {wy} | {ww}×{wh}"
            badge_y = max(16, sy1 - 14)
            badge_x = sx1 + 60
            self.preview_canvas.create_rectangle(
                badge_x - 55, badge_y - 10, badge_x + 55, badge_y + 10,
                fill="#0F172A", outline="#38BDF8", width=1,
                tags="selection"
            )
            self.preview_canvas.create_text(
                badge_x, badge_y,
                text=badge_text, fill="#38BDF8",
                font=("Segoe UI", 9, "bold"),
                tags="selection"
            )

    # -------------------------------------------------------------
    # Интерактивность мыши (Высокоскоростной Drag & Drop и Resize)
    # -------------------------------------------------------------

    def _on_canvas_resize(self, event) -> None:
        self._schedule_render()

    def _canvas_to_canvas_coords(self, cx: int, cy: int) -> Tuple[int, int]:
        """Переводит экранные координаты клика в координаты мастер-холста."""
        ox, oy = getattr(self, "canvas_offset_x", 0), getattr(self, "canvas_offset_y", 0)
        s = self.preview_scale
        if s <= 0: return (0, 0)
        orig_x = int((cx - ox) / s)
        orig_y = int((cy - oy) / s)
        return (orig_x, orig_y)

    def _on_canvas_click(self, event) -> None:
        # Передаем фокус ввода холсту, чтобы клавиши Delete и стрелки работали по сцене!
        self.preview_canvas.focus_set()

        orig_x, orig_y = self._canvas_to_canvas_coords(event.x, event.y)

        # 1. Проверяем клик по угловым маркерам изменения размера
        if self.selected_widget_id:
            w = self.template.find_widget(self.selected_widget_id)
            if w:
                wx, wy, ww, wh = w.rect
                tol = int(14 / max(0.1, self.preview_scale))
                if abs(orig_x - (wx + ww)) <= tol and abs(orig_y - (wy + wh)) <= tol:
                    self.drag_data = {
                        "handle": "se",
                        "start_x": orig_x,
                        "start_y": orig_y,
                        "orig_rect": w.rect,
                        "orig_template_json": self.template.to_json()
                    }
                    return
                elif abs(orig_x - wx) <= tol and abs(orig_y - wy) <= tol:
                    self.drag_data = {
                        "handle": "nw",
                        "start_x": orig_x,
                        "start_y": orig_y,
                        "orig_rect": w.rect,
                        "orig_template_json": self.template.to_json()
                    }
                    return

        # 2. Ищем, на какой виджет кликнули (в порядке от верхнего к нижнему)
        sorted_widgets = sorted(self.template.widgets, key=lambda w: w.z_order, reverse=True)
        clicked_widget_id = None
        for w in sorted_widgets:
            wx, wy, ww, wh = w.rect
            if wx <= orig_x <= wx + ww and wy <= orig_y <= wy + wh:
                clicked_widget_id = w.widget_id
                self.drag_data = {
                    "handle": "move",
                    "start_x": orig_x,
                    "start_y": orig_y,
                    "orig_rect": w.rect,
                    "orig_template_json": self.template.to_json()
                }
                break

        if clicked_widget_id != self.selected_widget_id:
            self.selected_widget_id = clicked_widget_id
            self._build_sidebar_content()

        self._schedule_render()

    def _on_canvas_drag(self, event) -> None:
        """
        Высокоскоростная обработка перемещения/ресайза:
        Перерисовывается ТОЛЬКО легкая векторная рамка с бейджем без перерендеривания Matplotlib.
        """
        if not self.selected_widget_id or not self.drag_data.get("handle"):
            return

        w = self.template.find_widget(self.selected_widget_id)
        if not w:
            return

        orig_x, orig_y = self._canvas_to_canvas_coords(event.x, event.y)
        dx = orig_x - self.drag_data["start_x"]
        dy = orig_y - self.drag_data["start_y"]

        ox, oy, ow, oh = self.drag_data["orig_rect"]
        snap = self.template.canvas.grid_size if self.template.canvas.grid_snap else 1

        if self.drag_data["handle"] == "move":
            new_x = max(0, ((ox + dx) // snap) * snap)
            new_y = max(0, ((oy + dy) // snap) * snap)
            w.rect = (new_x, new_y, ow, oh)
        elif self.drag_data["handle"] == "se":
            new_w = max(40, ((ow + dx) // snap) * snap)
            new_h = max(25, ((oh + dy) // snap) * snap)
            w.rect = (ox, oy, new_w, new_h)
        elif self.drag_data["handle"] == "nw":
            new_x = max(0, ((ox + dx) // snap) * snap)
            new_y = max(0, ((oy + dy) // snap) * snap)
            new_w = max(40, ow - (new_x - ox))
            new_h = max(25, oh - (new_y - oy))
            w.rect = (new_x, new_y, new_w, new_h)

        # Синхронизируем числовые поля в сайдбаре
        if hasattr(self, "entry_x"):
            self.entry_x.delete(0, "end"); self.entry_x.insert(0, str(w.rect[0]))
            self.entry_y.delete(0, "end"); self.entry_y.insert(0, str(w.rect[1]))
            self.entry_w.delete(0, "end"); self.entry_w.insert(0, str(w.rect[2]))
            self.entry_h.delete(0, "end"); self.entry_h.insert(0, str(w.rect[3]))

        # Моментально перерисовываем только векторную рамку с бейджем координат!
        self._draw_selection_overlay(w, show_badge=True)

    def _on_canvas_release(self, event) -> None:
        """По завершении перемещения сохраняем Undo-состояние и рендерим итоговый кадр."""
        if self.drag_data.get("handle") and self.selected_widget_id:
            w = self.template.find_widget(self.selected_widget_id)
            if w and self.drag_data.get("orig_rect") != w.rect:
                orig_json = self.drag_data.get("orig_template_json")
                if orig_json:
                    if not self.undo_stack or self.undo_stack[-1] != orig_json:
                        self.undo_stack.append(orig_json)
                        if len(self.undo_stack) > self._max_history:
                            self.undo_stack.pop(0)
                        self.redo_stack.clear()
            self._schedule_render()

        self.drag_data = {"handle": None, "orig_rect": None, "orig_template_json": None}

    # -------------------------------------------------------------
    # Обработчики изменений свойств
    # -------------------------------------------------------------

    def _on_title_changed(self, event) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if w and hasattr(self, "entry_title"):
            w.title = self.entry_title.get()
            self._schedule_render()

    def _on_geometry_applied(self, event) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if w:
            try:
                self._save_undo_state()
                nx = int(self.entry_x.get())
                ny = int(self.entry_y.get())
                nw = int(self.entry_w.get())
                nh = int(self.entry_h.get())
                w.rect = (nx, ny, nw, nh)
                self._schedule_render()
            except ValueError:
                pass

    def _on_text_content_changed(self, event) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if w and hasattr(self, "txt_template"):
            w.binding["template_string"] = self.txt_template.get("1.0", "end-1c")
            self._schedule_render()

    def _insert_variable(self, val: str) -> None:
        if hasattr(self, "txt_template"):
            self._save_undo_state()
            self.txt_template.insert("insert", val)
            self._on_text_content_changed(None)

    def _on_latex_changed(self, event) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if w and hasattr(self, "entry_latex"):
            w.binding["latex"] = self.entry_latex.get()
            self._schedule_render()

    def _insert_latex_preset(self, val: str) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if w and hasattr(self, "entry_latex"):
            self._save_undo_state()
            self.entry_latex.delete(0, "end")
            self.entry_latex.insert(0, val)
            w.binding["latex"] = val
            self._schedule_render()

    def _on_plot_toggles_changed(self) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if w:
            self._save_undo_state()
            w.binding["show_grid"] = bool(self.chk_grid.get())
            w.binding["log_x"] = bool(self.chk_logx.get())
            self._schedule_render()

    def _open_add_trace_dialog(self) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        curr = w.binding.get("trace_ids", [])
        AddTraceDialog(self.root, self.snapshot.traces, curr, self._on_add_trace_selected)

    def _on_add_trace_selected(self, tid: str) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        curr = w.binding.setdefault("trace_ids", [])
        if tid not in curr:
            curr.append(tid)
        c_cfg = w.binding.setdefault("cursors", {})
        if not c_cfg.get("source"):
            c_cfg["source"] = tid
        self._build_sidebar_content()
        self._schedule_render()

    def _on_remove_trace_from_plot(self, tid: str) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        curr = w.binding.get("trace_ids", [])
        if tid in curr:
            curr.remove(tid)
        self._build_sidebar_content()
        self._schedule_render()

    def _on_toggle_auto_limits(self) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        w.binding["auto_x"] = bool(self.chk_auto_x.get())
        w.binding["auto_y"] = bool(self.chk_auto_y.get())
        self._schedule_render()

    def _on_limits_applied(self, event=None) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        try:
            if hasattr(self, "entry_xmin") and self.entry_xmin.get().strip():
                w.binding["xmin"] = float(self.entry_xmin.get())
                w.binding["auto_x"] = False
                self.chk_auto_x.deselect()
            if hasattr(self, "entry_xmax") and self.entry_xmax.get().strip():
                w.binding["xmax"] = float(self.entry_xmax.get())
                w.binding["auto_x"] = False
                self.chk_auto_x.deselect()
            if hasattr(self, "entry_ymin") and self.entry_ymin.get().strip():
                w.binding["ymin"] = float(self.entry_ymin.get())
                w.binding["auto_y"] = False
                self.chk_auto_y.deselect()
            if hasattr(self, "entry_ymax") and self.entry_ymax.get().strip():
                w.binding["ymax"] = float(self.entry_ymax.get())
                w.binding["auto_y"] = False
                self.chk_auto_y.deselect()
        except ValueError:
            pass
        self._schedule_render()

    def _on_reset_limits_to_auto(self) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        w.binding["auto_x"] = True
        w.binding["auto_y"] = True
        w.binding.pop("xmin", None)
        w.binding.pop("xmax", None)
        w.binding.pop("ymin", None)
        w.binding.pop("ymax", None)
        self._build_sidebar_content()
        self._schedule_render()

    def _on_cursor_mode_segmented(self, mode_label: str) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        rev_map = {"ВЫКЛ": "OFF", "X": "X", "Y": "Y", "XY": "XY"}
        c_mode = rev_map.get(mode_label, "OFF")
        c_cfg = w.binding.setdefault("cursors", {})
        c_cfg["mode"] = c_mode

        # Инициализируем координаты, если еще не были заданы
        curr_traces = w.binding.get("trace_ids", [])
        if curr_traces and curr_traces[0] in self.snapshot.traces:
            tr = self.snapshot.traces[curr_traces[0]]
            if "x1" not in c_cfg or "x2" not in c_cfg:
                xmin, xmax = float(np.min(tr.x_data)), float(np.max(tr.x_data))
                span_x = xmax - xmin
                c_cfg["x1"] = xmin + span_x * 0.35
                c_cfg["x2"] = xmin + span_x * 0.65
            if "y1" not in c_cfg or "y2" not in c_cfg:
                ymin, ymax = float(np.min(tr.y_data)), float(np.max(tr.y_data))
                span_y = ymax - ymin
                c_cfg["y1"] = ymin + span_y * 0.35
                c_cfg["y2"] = ymin + span_y * 0.65

        self._build_sidebar_content()
        self._schedule_render()

    def _on_cursor_source_changed(self, source: str) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        c_cfg = w.binding.setdefault("cursors", {})
        c_cfg["source"] = source
        self._build_sidebar_content()
        self._schedule_render()

    def _on_cursor_coords_applied(self, event=None) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        c_cfg = w.binding.setdefault("cursors", {})
        try:
            if hasattr(self, "entry_cur_x1"): c_cfg["x1"] = float(self.entry_cur_x1.get())
            if hasattr(self, "entry_cur_x2"): c_cfg["x2"] = float(self.entry_cur_x2.get())
            if hasattr(self, "entry_cur_y1"): c_cfg["y1"] = float(self.entry_cur_y1.get())
            if hasattr(self, "entry_cur_y2"): c_cfg["y2"] = float(self.entry_cur_y2.get())
        except ValueError:
            pass
        self._build_sidebar_content()
        self._schedule_render()

    def _on_center_x_cursors(self) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        c_cfg = w.binding.setdefault("cursors", {})
        curr_traces = w.binding.get("trace_ids", [])
        if curr_traces and curr_traces[0] in self.snapshot.traces:
            tr = self.snapshot.traces[curr_traces[0]]
            xmin, xmax = float(np.min(tr.x_data)), float(np.max(tr.x_data))
            span_x = xmax - xmin
            c_cfg["x1"] = xmin + span_x * 0.35
            c_cfg["x2"] = xmin + span_x * 0.65
        self._build_sidebar_content()
        self._schedule_render()

    def _on_center_y_cursors(self) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        c_cfg = w.binding.setdefault("cursors", {})
        curr_traces = w.binding.get("trace_ids", [])
        if curr_traces and curr_traces[0] in self.snapshot.traces:
            tr = self.snapshot.traces[curr_traces[0]]
            ymin, ymax = float(np.min(tr.y_data)), float(np.max(tr.y_data))
            span_y = ymax - ymin
            c_cfg["y1"] = ymin + span_y * 0.35
            c_cfg["y2"] = ymin + span_y * 0.65
        self._build_sidebar_content()
        self._schedule_render()

    def _on_cursor_info_target_changed(self, target_plot_id: str) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        w.binding["plot_id"] = target_plot_id
        self._schedule_render()

    def _on_cursor_info_toggles_changed(self) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        self._save_undo_state()
        w.binding["show_x"] = bool(self.chk_info_show_x.get())
        w.binding["show_y"] = bool(self.chk_info_show_y.get())
        self._schedule_render()

    def _on_choose_image_file(self) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if not w: return
        file_path = filedialog.askopenfilename(
            title="Выберите изображение",
            filetypes=[("Изображения", "*.png;*.jpg;*.jpeg;*.bmp"), ("Все файлы", "*.*")]
        )
        if file_path:
            self._save_undo_state()
            w.binding["path"] = file_path
            self._schedule_render()

    def _move_layer_up(self) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if w:
            self._save_undo_state()
            w.z_order += 1
            self.template.widgets.sort(key=lambda x: x.z_order)
            self._schedule_render()

    def _move_layer_down(self) -> None:
        w = self.template.find_widget(self.selected_widget_id)
        if w:
            self._save_undo_state()
            w.z_order = max(0, w.z_order - 1)
            self.template.widgets.sort(key=lambda x: x.z_order)
            self._schedule_render()

    def _delete_selected_widget(self) -> None:
        if self.selected_widget_id:
            self._save_undo_state()
            self.template.remove_widget(self.selected_widget_id)
            self.selected_widget_id = None
            self._build_sidebar_content()
            self._schedule_render()

    # -------------------------------------------------------------
    # Добавление новых виджетов
    # -------------------------------------------------------------

    def _add_widget(self, w_type: WidgetType) -> None:
        self._save_undo_state()
        count = sum(1 for w in self.template.widgets if w.widget_type == w_type) + 1
        w_id = f"{w_type.value}_{count}"
        cx, cy = 60, 60
        max_z = max([w.z_order for w in self.template.widgets], default=0) + 1

        if w_type == WidgetType.TEXT:
            new_w = WidgetConfig(
                widget_id=w_id, widget_type=w_type,
                rect=(cx, cy, 450, 80), z_order=max_z,
                title="Примечание",
                style={"font_size": 14, "show_card": True},
                binding={"template_string": "Текстовая подпись: {device.model} ({date})"}
            )
        elif w_type == WidgetType.MATH:
            new_w = WidgetConfig(
                widget_id=w_id, widget_type=w_type,
                rect=(cx, cy, 400, 120), z_order=max_z,
                title="Формула",
                style={"font_size": 16, "show_card": True},
                binding={"latex": r"THD = \frac{\sqrt{V_2^2 + V_3^2}}{V_1}"}
            )
        elif w_type == WidgetType.PLOT:
            new_w = WidgetConfig(
                widget_id=w_id, widget_type=w_type,
                rect=(cx, cy, 700, 400), z_order=max_z,
                title="Осциллограмма",
                style={"show_card": True},
                binding={"trace_ids": ["ch1"], "show_grid": True, "show_cursors": True, "show_legend": True}
            )
        elif w_type == WidgetType.METRICS_TABLE:
            new_w = WidgetConfig(
                widget_id=w_id, widget_type=w_type,
                rect=(cx, cy, 450, 320), z_order=max_z,
                title="Параметры",
                style={"show_card": True},
                binding={"fields": ["vpp", "vrms", "freq", "thd", "snr"]}
            )
        elif w_type == WidgetType.IMAGE:
            new_w = WidgetConfig(
                widget_id=w_id, widget_type=w_type,
                rect=(cx, cy, 300, 200), z_order=max_z,
                title="Изображение / Схема",
                style={"show_card": True},
                binding={"scale_mode": "fit"}
            )
        elif w_type == WidgetType.CURSOR_INFO:
            new_w = WidgetConfig(
                widget_id=w_id, widget_type=w_type,
                rect=(cx, cy, 350, 180), z_order=max_z,
                title="Курсоры",
                style={"show_card": True},
                binding={}
            )
        else:
            return

        self.template.add_widget(new_w)
        self.selected_widget_id = w_id
        self._build_sidebar_content()
        self._schedule_render()

    # -------------------------------------------------------------
    # Управление пресетами и темами
    # -------------------------------------------------------------

    def _on_preset_selected(self, preset_name: str) -> None:
        self._save_undo_state()
        if "Dark" in preset_name:
            self.template = copy.deepcopy(create_standard_scope_preset())
        elif "Спектр" in preset_name:
            self.template = copy.deepcopy(create_scope_and_spectrum_preset())
        elif "ГОСТ" in preset_name:
            self.template = copy.deepcopy(create_gost_print_preset())

        self.theme_combo.set(self.template.canvas.theme.value)
        self.selected_widget_id = None
        self._build_sidebar_content()
        self._schedule_render()

    def _on_theme_changed(self, theme_val: str) -> None:
        self._save_undo_state()
        self.template.canvas.theme = ThemeMode(theme_val)
        self._schedule_render()

    def _on_save_template_clicked(self) -> None:
        file_path = filedialog.asksaveasfilename(
            title="Сохранить шаблон оформления",
            defaultextension=".json",
            filetypes=[("Шаблоны Export Studio (*.json)", "*.json")]
        )
        if file_path:
            with open(file_path, "w", encoding="utf-8") as f:
                f.write(self.template.to_json(indent=2))
            messagebox.showinfo("Сохранение", f"Шаблон успешно сохранен:\n{os.path.basename(file_path)}")

    def _on_load_template_clicked(self) -> None:
        file_path = filedialog.askopenfilename(
            title="Загрузить шаблон оформления",
            filetypes=[("Шаблоны Export Studio (*.json)", "*.json")]
        )
        if file_path and os.path.exists(file_path):
            self._save_undo_state()
            with open(file_path, "r", encoding="utf-8") as f:
                self.template = LayoutTemplate.from_json(f.read())
            self.theme_combo.set(self.template.canvas.theme.value)
            self.selected_widget_id = None
            self._build_sidebar_content()
            self._schedule_render()

    # -------------------------------------------------------------
    # Экспорт
    # -------------------------------------------------------------

    def _copy_to_clipboard(self) -> None:
        success = self.renderer.copy_to_clipboard(self.snapshot, self.template)
        if success:
            messagebox.showinfo("Буфер обмена", "Изображение успешно скопировано в буфер обмена Windows!\n(Ctrl+V в Telegram, Word, Paint)")
        else:
            messagebox.showwarning("Буфер обмена", "Не удалось скопировать в буфер обмена.")

    def _export_file(self, fmt: str) -> None:
        ext = f".{fmt}"
        file_path = filedialog.asksaveasfilename(
            title=f"Экспорт отчета ({fmt.upper()})",
            defaultextension=ext,
            filetypes=[(f"Файл {fmt.upper()}", f"*{ext}")]
        )
        if file_path:
            self.renderer.export_to_file(self.snapshot, self.template, file_path, format=fmt)
            messagebox.showinfo("Экспорт завершен", f"Файл успешно сохранен:\n{file_path}")

    def run(self, debug: bool = False) -> None:
        """
        Запуск окна приложения через pywebview с гибридным стеком Fabric.js + KaTeX.
        """
        try:
            import webview
            web_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "web"))
            index_path = os.path.join(web_dir, "index.html")
            self.bridge_api.snapshot = self.snapshot
            self.bridge_api.template = self.template

            window = webview.create_window(
                title="Export Studio — Мастер экспорта отчетов и изображений",
                url=index_path,
                js_api=self.bridge_api,
                width=1400,
                height=880,
                min_size=(1050, 680),
            )
            self.bridge_api.set_window(window)
            self.webview_window = window
            webview.start(debug=debug)
        except Exception:
            # Резервный запуск Tkinter если pywebview недоступен
            if hasattr(self, "root") and self.root:
                self.root.mainloop()


def open_export_studio(snapshot: Optional[ExportDataSnapshot] = None,
                       template: Optional[LayoutTemplate] = None,
                       parent: Optional[tk.Widget] = None,
                       run_window: bool = True,
                       debug: bool = False) -> ExportStudioWindow:
    """
    Точка входа для вызова студии из любого внешнего приложения или CLI.
    Запускает нативное окно через pywebview + Fabric.js.
    """
    win = ExportStudioWindow(snapshot=snapshot, template=template, parent=parent)
    if run_window:
        win.run(debug=debug)
    return win
