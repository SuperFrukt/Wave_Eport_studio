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

from export_studio.engine.formatters import (
    format_time_si,
    format_freq_si,
    format_voltage_si,
    parse_si_value,
)

from export_studio.engine.renderer import (
    StudioRenderer,
    calculate_auto_y_limits,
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
    "calculate_auto_y_limits",
    "parse_si_value",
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
