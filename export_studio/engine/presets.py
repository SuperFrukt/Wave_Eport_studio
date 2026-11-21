"""
Предустановленные стандартные шаблоны (Presets) для Export Studio.
"""

from typing import Dict, List
from export_studio.template_schema import (
    LayoutTemplate,
    CanvasConfig,
    WidgetConfig,
    WidgetType,
    ThemeMode,
)


def create_standard_scope_preset() -> LayoutTemplate:
    """Стандартный темный шаблон: Осциллограмма + Метрики + Курсоры."""
    tpl = LayoutTemplate(
        template_id="preset_scope_standard",
        name="Стандартный осциллограф (Dark)",
        description="Большой экран осциллограммы, панель измерений и курсоров справа",
        author="Export Studio",
        canvas=CanvasConfig(width=1920, height=1080, theme=ThemeMode.DARK, background_color="#121214")
    )

    # 1. Шапка (Заголовок протокола)
    tpl.add_widget(WidgetConfig(
        widget_id="header_text",
        widget_type=WidgetType.TEXT,
        rect=(30, 20, 1860, 60),
        z_order=1,
        style={"font_size": 20, "font_bold": True, "show_card": True, "bg_color": "#1A1A1E"},
        binding={"template_string": "Осциллограмма сигнала: {device.vendor} {device.model} | {timestamp}"}
    ))

    # 2. Основной график осциллограммы
    tpl.add_widget(WidgetConfig(
        widget_id="main_waveform_plot",
        widget_type=WidgetType.PLOT,
        rect=(30, 95, 1340, 955),
        z_order=2,
        title="ОСЦИЛЛОГРАММА (ВРЕМЕННАЯ ОБЛАСТЬ)",
        style={"show_card": True, "title_align": "center", "title_font_size": 18},
        binding={
            "trace_ids": ["ch1", "ch2"],
            "show_grid": True,
            "show_cursors": True,
            "show_legend": True,
            "show_labels": True,
            "auto_x": True,
            "auto_y": True,
            "cursors": {
                "mode": "X",
                "source": "ch1",
                "x1": 0.0005,
                "x2": 0.0015,
                "y1": -0.5,
                "y2": 0.5,
                "color": "#00FFFF",
            }
        }
    ))

    # 3. Таблица метрик справа
    tpl.add_widget(WidgetConfig(
        widget_id="metrics_table",
        widget_type=WidgetType.METRICS_TABLE,
        rect=(1390, 95, 500, 480),
        z_order=3,
        title="ПАРАМЕТРЫ СИГНАЛА",
        style={"show_card": True},
        binding={"fields": ["vpp", "vrms", "freq", "thd", "snr"]}
    ))

    # 4. Панель курсоров справа внизу
    tpl.add_widget(WidgetConfig(
        widget_id="cursor_panel",
        widget_type=WidgetType.CURSOR_INFO,
        rect=(1390, 590, 500, 260),
        z_order=4,
        title="КУРСОРНЫЕ ИЗМЕРЕНИЯ",
        style={"show_card": True},
        binding={"plot_id": "main_waveform_plot", "show_x": True, "show_y": True}
    ))

    # 5. Метаданные и оператор
    tpl.add_widget(WidgetConfig(
        widget_id="footer_notes",
        widget_type=WidgetType.TEXT,
        rect=(1390, 865, 500, 185),
        z_order=5,
        title="ИНФОРМАЦИЯ О СТЕНДЕ",
        style={"font_size": 13, "show_card": True},
        binding={"template_string": "Прибор: {device.vendor} {device.model}\nСерийный №: {device.serial}\nОператор: {session.operator}\nОбъект (DUT): {session.dut}\nЗаметки: {session.notes}"}
    ))

    return tpl


def create_scope_and_spectrum_preset() -> LayoutTemplate:
    """Шаблон комплексного анализа: Осциллограмма + Спектр БПФ + THD формула."""
    tpl = LayoutTemplate(
        template_id="preset_scope_and_spectrum",
        name="Комплексный анализ (Осциллограмма + Спектр)",
        description="Два графика: временная форма и спектр частот с формулой расчета искажений",
        author="Export Studio",
        canvas=CanvasConfig(width=1920, height=1080, theme=ThemeMode.DARK, background_color="#121214")
    )

    # 1. Заголовок
    tpl.add_widget(WidgetConfig(
        widget_id="header_text",
        widget_type=WidgetType.TEXT,
        rect=(30, 20, 1860, 60),
        z_order=1,
        style={"font_size": 20, "font_bold": True, "show_card": True},
        binding={"template_string": "Спектральный и временной анализ сигнала | {device.model} | {timestamp}"}
    ))

    # 2. Верхний график: Осциллограмма
    tpl.add_widget(WidgetConfig(
        widget_id="waveform_plot",
        widget_type=WidgetType.PLOT,
        rect=(30, 95, 1340, 470),
        z_order=2,
        title="ВРЕМЕННАЯ ФОРМА СИГНАЛА V(t)",
        style={"show_card": True, "title_align": "center", "title_font_size": 18},
        binding={"trace_ids": ["ch1"], "show_grid": True, "show_cursors": True, "show_legend": True}
    ))

    # 3. Нижний график: Спектр БПФ
    tpl.add_widget(WidgetConfig(
        widget_id="spectrum_plot",
        widget_type=WidgetType.PLOT,
        rect=(30, 580, 1340, 470),
        z_order=3,
        title="СПЕКТР ЧАСТОТ A(f) [БПФ]",
        style={"show_card": True, "title_align": "center", "title_font_size": 18},
        binding={"trace_ids": ["fft_ch1"], "show_grid": True, "show_cursors": True, "log_x": True, "show_legend": True}
    ))

    # 4. Таблица характеристик
    tpl.add_widget(WidgetConfig(
        widget_id="metrics_table",
        widget_type=WidgetType.METRICS_TABLE,
        rect=(1390, 95, 500, 520),
        z_order=4,
        title="РЕЗУЛЬТАТЫ ИЗМЕРЕНИЙ",
        style={"show_card": True},
        binding={"fields": ["vpp", "vrms", "freq", "thd", "snr"]}
    ))

    # 5. Математическая формула THD
    tpl.add_widget(WidgetConfig(
        widget_id="formula_thd",
        widget_type=WidgetType.MATH,
        rect=(1390, 630, 500, 180),
        z_order=5,
        title="МАТЕМАТИЧЕСКОЕ ВЫРАЖЕНИЕ КНИ",
        style={"show_card": True, "font_size": 16},
        binding={"latex": r"THD = \frac{\sqrt{V_2^2 + V_3^2 + V_4^2 + \dots}}{V_1} \times 100\%"}
    ))

    # 6. Подписи
    tpl.add_widget(WidgetConfig(
        widget_id="footer_info",
        widget_type=WidgetType.TEXT,
        rect=(1390, 825, 500, 225),
        z_order=6,
        title="ПАРАМЕТРЫ СЕАНСА",
        style={"font_size": 13, "show_card": True},
        binding={"template_string": "Прибор: {device.vendor} {device.model}\nОбъект: {session.dut}\nОператор: {session.operator}\nЗаметки: {session.notes}"}
    ))

    return tpl


def create_gost_print_preset() -> LayoutTemplate:
    """Светлый шаблон высокой контрастности для печати отчетов по ГОСТ."""
    tpl = LayoutTemplate(
        template_id="preset_gost_print",
        name="Печатный отчет (Светлый/ГОСТ)",
        description="Высококонтрастный макет на белом фоне со штампом протокола испытаний",
        author="Export Studio",
        canvas=CanvasConfig(width=1920, height=1080, theme=ThemeMode.LIGHT, background_color="#FFFFFF")
    )

    # 1. Шапка протокола
    tpl.add_widget(WidgetConfig(
        widget_id="header_text",
        widget_type=WidgetType.TEXT,
        rect=(30, 20, 1860, 70),
        z_order=1,
        style={"font_size": 22, "font_bold": True, "show_card": True, "align": "center",
               "bg_color": "#F2F4F7", "border_color": "#333333"},
        binding={"template_string": "ПРОТОКОЛ ИЗМЕРЕНИЙ ЭЛЕКТРИЧЕСКИХ СИГНАЛОВ\nПрибор: {device.vendor} {device.model} (Зав. № {device.serial})"}
    ))

    # 2. График
    tpl.add_widget(WidgetConfig(
        widget_id="main_plot",
        widget_type=WidgetType.PLOT,
        rect=(30, 105, 1300, 760),
        z_order=2,
        title="Рисунок 1 — Осциллограмма испытуемого сигнала",
        style={"show_card": True, "border_color": "#333333", "title_align": "center", "title_font_size": 18},
        binding={"trace_ids": ["ch1"], "show_grid": True, "show_cursors": True, "show_legend": True}
    ))

    # 3. Таблица метрик
    tpl.add_widget(WidgetConfig(
        widget_id="metrics_table",
        widget_type=WidgetType.METRICS_TABLE,
        rect=(1350, 105, 540, 760),
        z_order=3,
        title="Таблица 1 — Результаты прямых и косвенных измерений",
        style={"show_card": True, "border_color": "#333333"},
        binding={"fields": ["vpp", "vrms", "freq", "thd", "snr"]}
    ))

    # 4. Штамп подписи внизу
    tpl.add_widget(WidgetConfig(
        widget_id="sign_box",
        widget_type=WidgetType.TEXT,
        rect=(30, 880, 1860, 170),
        z_order=4,
        title="Сведения об испытаниях и подписи",
        style={"font_size": 14, "show_card": True, "border_color": "#333333"},
        binding={"template_string": "Дата и время испытания: {timestamp}\nОбъект испытаний (DUT): {session.dut}\nИнженер-испытатель: _________________ ({session.operator})\nЗаключение: Измеренные параметры соответствуют установленным допускам."}
    ))

    return tpl


BUILTIN_PRESETS: Dict[str, LayoutTemplate] = {
    "scope_standard": create_standard_scope_preset(),
    "scope_and_spectrum": create_scope_and_spectrum_preset(),
    "gost_print": create_gost_print_preset(),
}


def get_preset(preset_id: str) -> LayoutTemplate:
    return BUILTIN_PRESETS.get(preset_id, BUILTIN_PRESETS["scope_standard"])


def list_presets() -> List[Dict[str, str]]:
    return [
        {"id": k, "name": v.name, "description": v.description}
        for k, v in BUILTIN_PRESETS.items()
    ]
