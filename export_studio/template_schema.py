"""
Схема и структуры данных шаблонов компоновки (Layout Templates) для Export Studio.

Шаблон описывает визуальное оформление листа/холста, состав виджетов,
их координаты, геометрию, визуальные стили и привязки к данным из ExportDataSnapshot.
"""

from __future__ import annotations
from dataclasses import dataclass, field, asdict
from enum import Enum
import json
from typing import Any, Dict, List, Optional, Tuple, Union


class ThemeMode(str, Enum):
    """Цветовая тема холста и графиков."""
    DARK = "dark"              # Темная тема осциллографа (черный/темно-серый фон)
    LIGHT = "light"            # Светлая тема для отчетов и презентаций
    PRINT_BW = "print_bw"      # Черно-белая схема для печати на принтере
    BLUEPRINT = "blueprint"    # Синий инженерный чертеж


class WidgetType(str, Enum):
    """Типы виджетов, размещаемых на холсте."""
    PLOT = "plot"                    # График (осциллограмма, БПФ спектр, АЧХ/ФЧХ)
    TEXT = "text"                    # Текстовый блок с плейсхолдерами {metric.vpp}
    MATH = "math"                    # Формула LaTeX / Mathtext
    IMAGE = "image"                  # Картинка (логотип, фото DUT, схема)
    METRICS_TABLE = "metrics_table"  # Сводная таблица параметров сигнала
    CURSOR_INFO = "cursor_info"      # Панель курсорных измерений (X1, X2, dX, dY)
    SHAPE = "shape"                  # Разделительная рамка, прямоугольник, плашка


@dataclass
class CanvasConfig:
    """Параметры рабочего листа/холста экспорта."""
    width: int = 1920                          # Ширина холста в пикселях
    height: int = 1080                         # Высота холста в пикселях
    dpi: int = 150                             # Разрешение при экспорте (150-300 DPI)
    theme: ThemeMode = ThemeMode.DARK          # Цветовая тема
    background_color: str = "#121212"          # HEX цвет фона
    grid_snap: bool = True                     # Привязка к координатной сетке редактора
    grid_size: int = 20                        # Шаг сетки редактора (пиксели)
    margin: Tuple[int, int, int, int] = (20, 20, 20, 20) # Отступы (L, T, R, B)

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["theme"] = self.theme.value
        return d

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> CanvasConfig:
        theme = ThemeMode(d.get("theme", ThemeMode.DARK.value))
        return cls(
            width=int(d.get("width", 1920)),
            height=int(d.get("height", 1080)),
            dpi=int(d.get("dpi", 150)),
            theme=theme,
            background_color=d.get("background_color", "#121212"),
            grid_snap=bool(d.get("grid_snap", True)),
            grid_size=int(d.get("grid_size", 20)),
            margin=tuple(d.get("margin", (20, 20, 20, 20))),
        )


@dataclass
class WidgetConfig:
    """Конфигурация одного виджета на холсте."""
    widget_id: str                             # Уникальный ID ("main_plot", "logo_img", "thd_formula")
    widget_type: WidgetType                    # Тип виджета
    rect: Tuple[int, int, int, int]            # [x, y, width, height] в пикселях
    z_order: int = 0                           # Порядок наложения (0 = нижний)
    visible: bool = True                       # Видимость
    title: str = ""                            # Заголовок рамки виджета (если нужен)
    locked: bool = False                       # Защита от перемещения и изменения размеров
    style: Dict[str, Any] = field(default_factory=dict) # Стили (шрифт, цвета, рамка, паддинг)
    binding: Dict[str, Any] = field(default_factory=dict) # Настройки привязки к данным

    def to_dict(self) -> Dict[str, Any]:
        return {
            "widget_id": self.widget_id,
            "widget_type": self.widget_type.value,
            "rect": list(self.rect),
            "z_order": self.z_order,
            "visible": self.visible,
            "locked": self.locked,
            "title": self.title,
            "style": self.style,
            "binding": self.binding,
        }

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> WidgetConfig:
        return cls(
            widget_id=d["widget_id"],
            widget_type=WidgetType(d["widget_type"]),
            rect=tuple(d["rect"]),
            z_order=int(d.get("z_order", 0)),
            visible=bool(d.get("visible", True)),
            locked=bool(d.get("locked", False)),
            title=d.get("title", ""),
            style=d.get("style", {}),
            binding=d.get("binding", {}),
        )


@dataclass
class LayoutTemplate:
    """
    Полный шаблон оформления и расположения виджетов.
    Может сохраняться в отдельный .json файл и переиспользоваться.
    """
    template_id: str = "default_template"
    name: str = "Стандартный шаблон отчета"
    description: str = "Осциллограмма по центру, спектр снизу, метрики справа"
    author: str = ""
    canvas: CanvasConfig = field(default_factory=CanvasConfig)
    widgets: List[WidgetConfig] = field(default_factory=list)

    def add_widget(self, widget: WidgetConfig) -> LayoutTemplate:
        self.widgets.append(widget)
        # Сортируем по z_order
        self.widgets.sort(key=lambda w: w.z_order)
        return self

    def find_widget(self, widget_id: str) -> Optional[WidgetConfig]:
        for w in self.widgets:
            if w.widget_id == widget_id:
                return w
        return None

    def remove_widget(self, widget_id: str) -> bool:
        initial_len = len(self.widgets)
        self.widgets = [w for w in self.widgets if w.widget_id != widget_id]
        return len(self.widgets) < initial_len

    def to_dict(self) -> Dict[str, Any]:
        return {
            "template_id": self.template_id,
            "name": self.name,
            "description": self.description,
            "author": self.author,
            "canvas": self.canvas.to_dict(),
            "widgets": [w.to_dict() for w in self.widgets],
        }

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> LayoutTemplate:
        template = cls(
            template_id=d.get("template_id", "custom_template"),
            name=d.get("name", "Без названия"),
            description=d.get("description", ""),
            author=d.get("author", ""),
            canvas=CanvasConfig.from_dict(d.get("canvas", {})),
        )
        template.widgets = [WidgetConfig.from_dict(w) for w in d.get("widgets", [])]
        return template

    def to_json(self, indent: int = 2) -> str:
        return json.dumps(self.to_dict(), indent=indent, ensure_ascii=False)

    @classmethod
    def from_json(cls, json_str: str) -> LayoutTemplate:
        return cls.from_dict(json.loads(json_str))
