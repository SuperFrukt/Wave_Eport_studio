"""
Архитектурный мост (StudioBridgeApi) между Python и JavaScript для Export Studio.

Обеспечивает двустороннее взаимодействие между движком рендеринга на Python
и интерактивным визуальным редактором на pywebview + Fabric.js.
"""

from __future__ import annotations
import copy
import json
import os
import sys
from typing import Any, Dict, List, Optional, Union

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
from export_studio.engine.renderer import StudioRenderer
from export_studio.engine.presets import (
    BUILTIN_PRESETS,
    get_preset,
    create_standard_scope_preset,
    create_scope_and_spectrum_preset,
    create_gost_print_preset,
)
from export_studio.engine.themes import get_theme_palette, THEMES, ThemePalette
from export_studio.engine.signal_scale import (
    calculate_auto_y_limits as _calc_auto_y_limits,
    parse_si_value as _parse_si_value,
)


class StudioBridgeApi:
    """
    Класс моста Python ↔ JavaScript, передаваемый в webview.create_window(..., js_api=api).
    Предоставляет методы для получения снимка данных, чтения и сохранения шаблонов,
    экспорта в файлы и буфер обмена Windows.
    """

    def __init__(
        self,
        snapshot: Optional[ExportDataSnapshot] = None,
        template: Optional[LayoutTemplate] = None,
        renderer: Optional[StudioRenderer] = None,
        window: Optional[Any] = None,
        ui_layout_path: Optional[str] = None,
    ):
        self.snapshot = snapshot
        self.template = copy.deepcopy(template or create_standard_scope_preset())
        self.renderer = renderer or StudioRenderer()
        self._webview_window = window
        self.ui_layout_path = ui_layout_path or os.path.join(
            os.path.expanduser("~"), ".export_studio", "ui_layout.json"
        )

    def set_window(self, window: Any) -> None:
        """Сохранение ссылки на окно pywebview для диалогов."""
        self._webview_window = window

    # ── 1. ДАННЫЕ СНИМКА И ШАБЛОНА ──────────────────────────────────────────

    def get_snapshot_data(self) -> Dict[str, Any]:
        """
        Передает данные снимка ExportDataSnapshot в JS в несжатом виде для Fabric.js.
        Включает массивы отсчетов кривых, курсоры, метрики и словарь плейсхолдеров.
        """
        if self.snapshot is None:
            return {"error": "Снимок данных не загружен", "traces": {}, "variables": {}}

        snapshot_dict = self.snapshot.to_dict(compress_arrays=False)
        snapshot_dict["variables"] = self.snapshot.get_variables_dict()
        return snapshot_dict

    def get_template(self) -> Dict[str, Any]:
        """Возвращает текущую схему LayoutTemplate в виде словаря."""
        if self.template is None:
            self.template = create_standard_scope_preset()
        return self.template.to_dict()

    def save_template(self, template_json_or_dict: Union[str, Dict[str, Any]]) -> Dict[str, Any]:
        """
        Принимает обновленную конфигурацию шаблона из JavaScript редактора.
        """
        try:
            if isinstance(template_json_or_dict, str):
                d = json.loads(template_json_or_dict)
            else:
                d = template_json_or_dict

            self.template = LayoutTemplate.from_dict(d)
            return {"success": True, "template_id": self.template.template_id}
        except Exception as e:
            return {"success": False, "error": str(e)}

    # ── 2. ПРЕСЕТЫ И ТЕМЫ ───────────────────────────────────────────────────

    def get_presets(self) -> List[Dict[str, Any]]:
        """Возвращает список всех встроенных пресетов шаблонов."""
        presets = []
        for pid, tmpl in BUILTIN_PRESETS.items():
            tmpl_obj = tmpl() if callable(tmpl) else tmpl
            presets.append({
                "preset_id": pid,
                "name": tmpl_obj.name,
                "description": tmpl_obj.description,
                "template": tmpl_obj.to_dict(),
            })
        return presets

    def get_theme_palettes(self) -> Dict[str, Any]:
        """Возвращает цветовую информацию по всем доступным темам."""
        palettes = {}
        for theme_key, pal in THEMES.items():
            key_str = theme_key.value if hasattr(theme_key, "value") else str(theme_key)
            palettes[key_str] = {
                "name": pal.name,
                "bg_canvas": pal.bg_canvas,
                "bg_card": pal.bg_widget,
                "border_card": pal.border_widget,
                "text_primary": pal.text_primary,
                "text_secondary": pal.text_secondary,
                "grid_major": pal.grid_color,
                "grid_minor": pal.grid_color,
                "axis_line": pal.plot_spine,
                "trace_colors": list(pal.trace_colors.values()) if isinstance(pal.trace_colors, dict) else list(pal.trace_colors),
            }
        return palettes

    # ── 3. ДИАЛОГИ СОХРАНЕНИЯ И ЗАГРУЗКИ ШАБЛОНОВ ────────────────────────────

    def save_template_file(
        self,
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        file_path: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Сохраняет шаблон в JSON файл (через диалог или по указанному пути).
        """
        if template_data is not None:
            res = self.save_template(template_data)
            if not res.get("success"):
                return res

        if not file_path:
            if self._webview_window:
                import webview
                file_types = ("Файлы шаблонов (*.json)", "Все файлы (*.*)")
                res = self._webview_window.create_file_dialog(
                    webview.SAVE_DIALOG,
                    save_filename="template.json",
                    file_types=file_types
                )
                if res:
                    file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path:
            return {"success": False, "canceled": True}

        try:
            with open(file_path, "w", encoding="utf-8") as f:
                f.write(self.template.to_json(indent=2))
            return {"success": True, "path": file_path}
        except Exception as e:
            return {"success": False, "error": str(e)}

    def load_template_file(self, file_path: Optional[str] = None) -> Dict[str, Any]:
        """
        Загружает шаблон из JSON файла (через диалог или по пути).
        """
        if not file_path:
            if self._webview_window:
                import webview
                file_types = ("Файлы шаблонов (*.json)", "Все файлы (*.*)")
                res = self._webview_window.create_file_dialog(
                    webview.OPEN_DIALOG,
                    file_types=file_types
                )
                if res:
                    file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path or not os.path.exists(file_path):
            return {"success": False, "canceled": True}

        try:
            with open(file_path, "r", encoding="utf-8") as f:
                self.template = LayoutTemplate.from_json(f.read())
            return {"success": True, "template": self.template.to_dict(), "path": file_path}
        except Exception as e:
            return {"success": False, "error": str(e)}

    # ── 4. ЭКСПОРТ И БУФЕР ОБМЕНА ───────────────────────────────────────────

    def export_file(
        self,
        format: str = "png",
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        output_path: Optional[str] = None,
        image_data_url: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Рендерит снимок по шаблону (или использует WYSIWYG-снимок холста image_data_url)
        и сохраняет в файл (PNG, JPEG, PDF).
        """
        if template_data is not None:
            res = self.save_template(template_data)
            if not res.get("success"):
                return res

        if self.snapshot is None and not image_data_url:
            return {"success": False, "error": "Нет снимка данных для экспорта"}

        fmt = format.lower()
        if not output_path:
            if self._webview_window:
                import webview
                ext_map = {
                    "png": ("Изображение PNG (*.png)", "*.png"),
                    "jpg": ("Изображение JPEG (*.jpg;*.jpeg)", "*.jpg;*.jpeg"),
                    "jpeg": ("Изображение JPEG (*.jpg;*.jpeg)", "*.jpg;*.jpeg"),
                    "pdf": ("Документ PDF (*.pdf)", "*.pdf"),
                }
                desc, pattern = ext_map.get(fmt, ("Файл (*.*)", "*.*"))
                res = self._webview_window.create_file_dialog(
                    webview.SAVE_DIALOG,
                    save_filename=f"export_report.{fmt}",
                    file_types=(desc, "Все файлы (*.*)")
                )
                if res:
                    output_path = res[0] if isinstance(res, (list, tuple)) else res

        if not output_path:
            return {"success": False, "canceled": True}

        try:
            if image_data_url:
                dpi = self.template.canvas.dpi if self.template else 150
                saved_path = self.renderer.export_image_data_url(
                    image_data_url, output_path, format=fmt, dpi=dpi
                )
            else:
                saved_path = self.renderer.export_to_file(
                    self.snapshot, self.template, output_path, format=fmt
                )
            return {"success": True, "path": saved_path}
        except Exception as e:
            return {"success": False, "error": str(e)}

    def copy_to_clipboard(
        self,
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        image_data_url: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Копирует WYSIWYG-снимок холста (или отрендеренный шаблон) в буфер обмена Windows.
        """
        if template_data is not None:
            res = self.save_template(template_data)
            if not res.get("success"):
                return res

        if self.snapshot is None and not image_data_url:
            return {"success": False, "error": "Нет снимка данных для экспорта"}

        try:
            if image_data_url:
                ok = self.renderer.copy_image_data_url_to_clipboard(image_data_url)
            else:
                ok = self.renderer.copy_to_clipboard(self.snapshot, self.template)
            return {"success": ok, "message": "Скопировано в буфер обмена" if ok else "Ошибка буфера"}
        except Exception as e:
            return {"success": False, "error": str(e)}

    # ── 5. ПРЕОБРАЗОВАНИЕ СИГНАЛОВ И ШКАЛ ───────────────────────────────────

    def parse_si_value(self, value: Union[str, float, int, None]) -> Dict[str, Any]:
        """Разбирает инженерную величину с СИ-приставкой через единый Python-парсер."""
        parsed = _parse_si_value(value)
        return {"success": parsed is not None, "value": parsed}

    def calculate_auto_y_limits(
        self,
        min_val: float,
        max_val: float,
        margin_percent: float = 0.10,
        target_divs: int = 6,
    ) -> Dict[str, Any]:
        """Возвращает округлённые пределы оси Y и шаг сетки через signal_scale."""
        try:
            ymin, ymax, step = _calc_auto_y_limits(float(min_val), float(max_val), float(margin_percent), int(target_divs))
            return {"ymin": ymin, "ymax": ymax, "step": step}
        except (TypeError, ValueError) as exc:
            return {"success": False, "error": str(exc)}

    # ── 6. КОНФИГУРАЦИЯ IDE-ИНТЕРФЕЙСА ──────────────────────────────────────

    def get_ui_layout(self) -> Dict[str, Any]:
        """Возвращает сохранённую раскладку панелей и тулбара пользователя."""
        try:
            if not os.path.exists(self.ui_layout_path):
                return {"success": True, "layout": None}
            with open(self.ui_layout_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            return {"success": True, "layout": data if isinstance(data, dict) else None}
        except Exception as e:
            return {"success": False, "error": str(e), "layout": None}

    def save_ui_layout(self, layout_data: Union[str, Dict[str, Any]]) -> Dict[str, Any]:
        """Сохраняет раскладку панелей, тулбара, состояние интерфейса и окна в JSON-файл."""
        try:
            data = json.loads(layout_data) if isinstance(layout_data, str) else layout_data
            if not isinstance(data, dict):
                return {"success": False, "error": "Раскладка должна быть JSON-объектом"}

            # Сохраняем существующие поля (например, window), если они не переданы из JS
            existing: Dict[str, Any] = {}
            if os.path.exists(self.ui_layout_path):
                try:
                    with open(self.ui_layout_path, "r", encoding="utf-8") as rf:
                        loaded = json.load(rf)
                        if isinstance(loaded, dict):
                            existing = loaded
                except Exception:
                    existing = {}

            merged = {**existing, **data}
            parent_dir = os.path.dirname(self.ui_layout_path)
            if parent_dir:
                os.makedirs(parent_dir, exist_ok=True)
            with open(self.ui_layout_path, "w", encoding="utf-8") as f:
                json.dump(merged, f, ensure_ascii=False, indent=2)
            return {"success": True, "path": self.ui_layout_path}
        except Exception as e:
            return {"success": False, "error": str(e)}


