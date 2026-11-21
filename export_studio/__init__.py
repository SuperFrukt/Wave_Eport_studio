"""
Export Studio — Независимый модуль компоновки и экспорта измерительных отчетов.
"""

from export_studio.dto import (
    TraceType,
    TraceData,
    CursorType,
    CursorItem,
    MetricCategory,
    MetricItem,
    DeviceMetadata,
    SessionMetadata,
    ExportDataSnapshot,
    ExportDataProvider,
)

from export_studio.template_schema import (
    ThemeMode,
    WidgetType,
    CanvasConfig,
    WidgetConfig,
    LayoutTemplate,
)

from export_studio.engine.themes import (
    ThemePalette,
    THEMES,
    get_theme_palette,
)

from export_studio.engine.renderer import (
    StudioRenderer,
)

from export_studio.engine.presets import (
    create_standard_scope_preset,
    create_scope_and_spectrum_preset,
    create_gost_print_preset,
    get_preset,
    list_presets,
    BUILTIN_PRESETS,
)

from export_studio.gui.editor_window import (
    ExportStudioWindow,
    open_export_studio,
    create_demo_snapshot,
)

__all__ = [
    # DTO Data
    "TraceType",
    "TraceData",
    "CursorType",
    "CursorItem",
    "MetricCategory",
    "MetricItem",
    "DeviceMetadata",
    "SessionMetadata",
    "ExportDataSnapshot",
    "ExportDataProvider",
    # Template Schema
    "ThemeMode",
    "WidgetType",
    "CanvasConfig",
    "WidgetConfig",
    "LayoutTemplate",
    # Engine & Themes
    "ThemePalette",
    "THEMES",
    "get_theme_palette",
    "StudioRenderer",
    # Presets
    "create_standard_scope_preset",
    "create_scope_and_spectrum_preset",
    "create_gost_print_preset",
    "get_preset",
    "list_presets",
    "BUILTIN_PRESETS",
    # GUI Studio
    "ExportStudioWindow",
    "open_export_studio",
    "create_demo_snapshot",
]
