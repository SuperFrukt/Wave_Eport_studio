"""
Архитектурный мост (StudioBridgeApi) между Python и JavaScript для Export Studio.

Обеспечивает двустороннее взаимодействие между движком рендеринга на Python
и интерактивным визуальным редактором на pywebview + Fabric.js.
"""

from __future__ import annotations
import base64
import copy
import json
import os
import sys
from typing import Any, Dict, List, Optional, Union

from export_studio.project import (
    PROJECT_EXTENSION,
    ProjectBundle,
    ProjectMetadata,
    RecentProjectsStore,
)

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

    BASE_WINDOW_TITLE = "Export Studio — Мастер экспорта отчетов и изображений"

    def __init__(
        self,
        snapshot: Optional[ExportDataSnapshot] = None,
        template: Optional[LayoutTemplate] = None,
        renderer: Optional[StudioRenderer] = None,
        window: Optional[Any] = None,
        ui_layout_path: Optional[str] = None,
        recent_projects_path: Optional[str] = None,
        project_path: Optional[str] = None,
    ):
        self.snapshot = snapshot
        self.snapshots: Dict[str, ExportDataSnapshot] = {}
        self.snapshot_names: Dict[str, str] = {}
        self.active_snapshot_id: str = "snap_1"
        if snapshot is not None:
            self.snapshots["snap_1"] = snapshot
            self.snapshot_names["snap_1"] = snapshot.session.title or "Основной снимок"

        self.template = copy.deepcopy(template or create_standard_scope_preset())
        self.renderer = renderer or StudioRenderer()
        self._webview_window = window
        self.ui_layout_path = ui_layout_path or os.path.join(
            os.path.expanduser("~"), ".export_studio", "ui_layout.json"
        )
        self.recent_projects = RecentProjectsStore(store_path=recent_projects_path)
        self.current_project_path: Optional[str] = os.path.abspath(project_path) if project_path else None
        self.current_editor_state: Dict[str, Any] = {}

    def set_window(self, window: Any) -> None:
        """Сохранение ссылки на окно pywebview для диалогов."""
        self._webview_window = window

    # ── 1. ДАННЫЕ СНИМКА И ШАБЛОНА ──────────────────────────────────────────

    def _serialize_snapshot(self, snap: ExportDataSnapshot) -> Dict[str, Any]:
        snapshot_dict = snap.to_dict(compress_arrays=False)
        snapshot_dict["variables"] = snap.get_variables_dict()
        return snapshot_dict

    def get_snapshot_data(self) -> Dict[str, Any]:
        """
        Передает данные активного снимка ExportDataSnapshot в JS в несжатом виде для Fabric.js.
        Включает массивы отсчетов кривых, курсоры, метрики и словарь плейсхолдеров.
        """
        if self.snapshot is None:
            return {"error": "Снимок данных не загружен", "traces": {}, "variables": {}}
        return self._serialize_snapshot(self.snapshot)

    def get_snapshots_state(self) -> Dict[str, Any]:
        """Возвращает полный реестр снимков проекта и ID активного снимка."""
        return {
            "active_snapshot_id": self.active_snapshot_id,
            "snapshots": {
                sid: {
                    "snapshot_id": sid,
                    "name": self.snapshot_names.get(sid) or snap.session.title or sid,
                    "data": self._serialize_snapshot(snap),
                }
                for sid, snap in self.snapshots.items()
            },
        }

    def add_snapshot(
        self,
        snapshot: ExportDataSnapshot,
        name: Optional[str] = None,
        make_active: bool = False,
    ) -> str:
        """Добавляет новый снимок в реестр проекта и возвращает его snapshot_id."""
        idx = 1
        while f"snap_{idx}" in self.snapshots:
            idx += 1
        sid = f"snap_{idx}"
        self.snapshots[sid] = snapshot
        self.snapshot_names[sid] = name or snapshot.session.title or f"Снимок {idx}"
        if make_active or self.snapshot is None:
            self.active_snapshot_id = sid
            self.snapshot = snapshot
        return sid

    def add_snapshot_from_file(self, file_path: Optional[str] = None) -> Dict[str, Any]:
        """Импортирует один или несколько снимков из файла (.esproj, .json, .csv, .tsv, .txt)."""
        if not file_path and self._webview_window:
            import webview
            res = self._webview_window.create_file_dialog(
                webview.OPEN_DIALOG,
                file_types=(
                    "Снимки и проекты (*.esproj;*.json;*.csv;*.tsv;*.txt)",
                    "Проекты Export Studio (*.esproj)",
                    "JSON снимки (*.json)",
                    "Таблицы данных (*.csv;*.tsv;*.txt)",
                    "Все файлы (*.*)",
                ),
            )
            if res:
                file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path:
            return {"success": False, "canceled": True}

        try:
            from export_studio.snapshot_io import load_snapshots_from_file

            loaded_items = load_snapshots_from_file(file_path)
            added_ids: List[str] = []
            for name, snap in loaded_items:
                sid = self.add_snapshot(snap, name=name, make_active=False)
                added_ids.append(sid)
            return {
                "success": True,
                "added_ids": added_ids,
                "snapshots_state": self.get_snapshots_state(),
            }
        except Exception as e:
            return {"success": False, "error": str(e)}

    def set_active_snapshot(self, snapshot_id: str) -> Dict[str, Any]:
        """Назначает основной снимок проекта по умолчанию."""
        if snapshot_id not in self.snapshots:
            return {"success": False, "error": f"Снимок '{snapshot_id}' не найден"}
        self.active_snapshot_id = snapshot_id
        self.snapshot = self.snapshots[snapshot_id]
        return {"success": True, "snapshots_state": self.get_snapshots_state()}

    def rename_snapshot(self, snapshot_id: str, new_name: str) -> Dict[str, Any]:
        """Переименовывает снимок в проекте."""
        if snapshot_id not in self.snapshots:
            return {"success": False, "error": f"Снимок '{snapshot_id}' не найден"}
        clean = str(new_name or "").strip()
        if not clean:
            return {"success": False, "error": "Имя снимка не может быть пустым"}
        self.snapshot_names[snapshot_id] = clean
        return {"success": True, "snapshots_state": self.get_snapshots_state()}

    def delete_snapshot(self, snapshot_id: str) -> Dict[str, Any]:
        """Удаляет снимок из проекта (нельзя удалить последний оставшийся снимок)."""
        if snapshot_id not in self.snapshots:
            return {"success": False, "error": f"Снимок '{snapshot_id}' не найден"}
        if len(self.snapshots) <= 1:
            return {"success": False, "error": "Нельзя удалить последний снимок в проекте"}

        del self.snapshots[snapshot_id]
        self.snapshot_names.pop(snapshot_id, None)
        if self.active_snapshot_id == snapshot_id:
            self.active_snapshot_id = next(iter(self.snapshots))
            self.snapshot = self.snapshots[self.active_snapshot_id]

        return {"success": True, "snapshots_state": self.get_snapshots_state()}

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

    # ── 3B. УПРАВЛЕНИЕ ПРОЕКТАМИ (.esproj) ───────────────────────────────────

    def get_project_info(self) -> Dict[str, Any]:
        """Возвращает сведения о текущем открытом проекте."""
        name = (
            os.path.splitext(os.path.basename(self.current_project_path))[0]
            if self.current_project_path
            else "Без имени"
        )
        return {
            "path": self.current_project_path,
            "name": name,
            "editor_state": self.current_editor_state,
        }

    def set_project_dirty(self, is_dirty: bool = False, project_name: Optional[str] = None) -> Dict[str, Any]:
        """Обновляет заголовок окна pywebview с индикатором несохранённых изменений (*)."""
        name = project_name or (
            os.path.splitext(os.path.basename(self.current_project_path))[0]
            if self.current_project_path
            else "Без имени"
        )
        suffix = " *" if is_dirty else ""
        title = f"{self.BASE_WINDOW_TITLE} — {name}{suffix}"
        if self._webview_window and hasattr(self._webview_window, "set_title"):
            try:
                self._webview_window.set_title(title)
            except Exception:
                pass
        return {"success": True, "title": title}

    def new_project(self, preset_id: Optional[str] = None) -> Dict[str, Any]:
        """Сбрасывает текущий проект к новому макету (выбранный пресет или стандартный)."""
        self.current_project_path = None
        self.current_editor_state = {}
        if preset_id and preset_id in BUILTIN_PRESETS:
            self.template = copy.deepcopy(get_preset(preset_id))
        else:
            self.template = copy.deepcopy(create_standard_scope_preset())
        self.set_project_dirty(False, "Без имени")
        return {
            "success": True,
            "path": None,
            "name": "Без имени",
            "template": self.template.to_dict(),
            "snapshot": self.get_snapshot_data(),
            "snapshots_state": self.get_snapshots_state(),
        }

    def _decode_thumbnail_bytes(self, thumbnail_data_url: Optional[str]) -> Optional[bytes]:
        if not thumbnail_data_url or "," not in thumbnail_data_url:
            return None
        try:
            _, b64_payload = thumbnail_data_url.split(",", 1)
            return base64.b64decode(b64_payload)
        except Exception:
            return None

    def _write_project_bundle(
        self,
        target_path: str,
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        editor_state: Optional[Dict[str, Any]] = None,
        thumbnail_data_url: Optional[str] = None,
    ) -> Dict[str, Any]:
        if template_data is not None:
            res = self.save_template(template_data)
            if not res.get("success"):
                return res
        if self.snapshot is None:
            return {"success": False, "error": "Нет измерительного снимка для сохранения проекта"}

        if not target_path.lower().endswith(PROJECT_EXTENSION):
            target_path = f"{target_path}{PROJECT_EXTENSION}"

        thumb_bytes = self._decode_thumbnail_bytes(thumbnail_data_url)
        self.current_editor_state = dict(editor_state) if isinstance(editor_state, dict) else {}
        bundle = ProjectBundle(
            snapshot=self.snapshot,
            template=self.template,
            metadata=ProjectMetadata(
                name=os.path.splitext(os.path.basename(target_path))[0]
            ),
            editor_state=self.current_editor_state,
            thumbnail_bytes=thumb_bytes,
            snapshots=self.snapshots,
            snapshot_names=self.snapshot_names,
            active_snapshot_id=self.active_snapshot_id,
        )
        saved_path = bundle.save_to_file(target_path)
        self.current_project_path = saved_path
        self.recent_projects.add(saved_path, bundle.metadata.name)
        self.set_project_dirty(False, bundle.metadata.name)
        return {
            "success": True,
            "path": saved_path,
            "name": bundle.metadata.name,
            "recent": self.recent_projects.list_recent(),
        }

    def save_project(
        self,
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        editor_state: Optional[Dict[str, Any]] = None,
        thumbnail_data_url: Optional[str] = None,
        file_path: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Сохраняет проект в текущий файл или открывает диалог «Сохранить как»."""
        target = file_path or self.current_project_path
        if not target:
            return self.save_project_as(
                template_data=template_data,
                editor_state=editor_state,
                thumbnail_data_url=thumbnail_data_url,
            )
        try:
            return self._write_project_bundle(target, template_data, editor_state, thumbnail_data_url)
        except Exception as e:
            return {"success": False, "error": str(e)}

    def save_project_as(
        self,
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        editor_state: Optional[Dict[str, Any]] = None,
        thumbnail_data_url: Optional[str] = None,
        file_path: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Сохраняет проект в новый файл .esproj через диалог выбора файла."""
        if not file_path and self._webview_window:
            import webview
            default_name = (
                os.path.basename(self.current_project_path)
                if self.current_project_path
                else "export_project.esproj"
            )
            res = self._webview_window.create_file_dialog(
                webview.SAVE_DIALOG,
                save_filename=default_name,
                file_types=("Проект Export Studio (*.esproj)", "Все файлы (*.*)"),
            )
            if res:
                file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path:
            return {"success": False, "canceled": True}

        try:
            return self._write_project_bundle(file_path, template_data, editor_state, thumbnail_data_url)
        except Exception as e:
            return {"success": False, "error": str(e)}

    def open_project(self, file_path: Optional[str] = None) -> Dict[str, Any]:
        """Открывает проект .esproj (по пути или через диалог) и загружает снимок и макет."""
        if not file_path and self._webview_window:
            import webview
            res = self._webview_window.create_file_dialog(
                webview.OPEN_DIALOG,
                file_types=("Проект Export Studio (*.esproj)", "Все файлы (*.*)"),
            )
            if res:
                file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path:
            return {"success": False, "canceled": True}

        try:
            bundle = ProjectBundle.load_from_file(file_path)
            self.snapshots = bundle.snapshots
            self.snapshot_names = bundle.snapshot_names
            self.active_snapshot_id = bundle.active_snapshot_id
            self.snapshot = bundle.snapshot
            self.template = bundle.template
            self.current_project_path = os.path.abspath(file_path)
            self.current_editor_state = bundle.editor_state
            self.recent_projects.add(self.current_project_path, bundle.metadata.name)
            self.set_project_dirty(False, bundle.metadata.name)
            return {
                "success": True,
                "path": self.current_project_path,
                "name": bundle.metadata.name,
                "template": self.template.to_dict(),
                "snapshot": self.get_snapshot_data(),
                "snapshots_state": self.get_snapshots_state(),
                "editor_state": bundle.editor_state,
                "recent": self.recent_projects.list_recent(),
            }
        except Exception as e:
            return {"success": False, "error": str(e)}

    def get_recent_projects(self) -> Dict[str, Any]:
        """Возвращает список недавних проектов."""
        return {"success": True, "recent": self.recent_projects.list_recent()}

    def clear_recent_projects(self) -> Dict[str, Any]:
        """Очищает список недавних проектов."""
        self.recent_projects.clear()
        return {"success": True, "recent": []}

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
                    self.snapshot, self.template, output_path, format=fmt, snapshots=self.snapshots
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
                ok = self.renderer.copy_to_clipboard(
                    self.snapshot, self.template, snapshots=self.snapshots
                )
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


