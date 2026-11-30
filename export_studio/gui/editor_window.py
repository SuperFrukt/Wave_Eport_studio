"""
Графический интерфейс Export Studio (ExportStudioWindow).

Управляет жизненным циклом нативного окна pywebview поверх локального
веб-интерфейса (Fabric.js + KaTeX) и двустороннего моста StudioBridgeApi.
"""

from __future__ import annotations
import copy
import os
from typing import Any, Optional

import numpy as np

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
from export_studio.template_schema import LayoutTemplate
from export_studio.engine.renderer import StudioRenderer
from export_studio.engine.presets import create_standard_scope_preset
from export_studio.gui.bridge import StudioBridgeApi


def create_demo_snapshot() -> ExportDataSnapshot:
    """Генерирует демонстрационный измерительный снимок для автономного запуска."""
    snapshot = ExportDataSnapshot(
        device=DeviceMetadata(
            vendor="Hantek",
            model="DSO2D10",
            serial="HTK-2026-X88",
            firmware="3.2.14",
            channels=2,
        ),
        session=SessionMetadata(
            title="Протокол испытаний аналогового тракта",
            operator="Ведущий инженер",
            dut_name="Усилитель звуковой частоты УЗЧ-01",
            notes="Гармонический сигнал 1 кГц, нагрузка 8 Ом",
        ),
    )

    # 1. Осциллограмма CH1 (Вход 1 кГц, 1.0 В)
    t = np.linspace(0, 0.003, 1500, dtype=np.float32)
    v1 = 1.0 * np.sin(2 * np.pi * 1000 * t).astype(np.float32)
    snapshot.add_trace(
        TraceData(
            trace_id="ch1",
            name="CH1 (Вход генератора)",
            trace_type=TraceType.TIME_DOMAIN,
            x_data=t,
            y_data=v1,
            x_unit="с",
            y_unit="В",
            scale_x=0.0005,
            scale_y=0.5,
            color="#FFD700",
        )
    )

    # 2. Осциллограмма CH2 (Выход 2.2 В с легким насыщением)
    v2 = (
        2.2 * np.sin(2 * np.pi * 1000 * t - 0.2)
        + 0.08 * np.sin(4 * np.pi * 1000 * t)
    ).astype(np.float32)
    snapshot.add_trace(
        TraceData(
            trace_id="ch2",
            name="CH2 (Выход усилителя)",
            trace_type=TraceType.TIME_DOMAIN,
            x_data=t,
            y_data=v2,
            x_unit="с",
            y_unit="В",
            scale_x=0.0005,
            scale_y=1.0,
            color="#00E5FF",
        )
    )

    # 3. Спектр FFT
    freqs = np.linspace(0, 20000, 1000, dtype=np.float32)
    amps_db = (
        -80.0
        + 74.0 * np.exp(-((freqs - 1000) / 80) ** 2)
        + 42.0 * np.exp(-((freqs - 2000) / 80) ** 2)
        + 31.0 * np.exp(-((freqs - 3000) / 80) ** 2)
    ).astype(np.float32)
    snapshot.add_trace(
        TraceData(
            trace_id="fft_ch1",
            name="Спектр FFT (Выход)",
            trace_type=TraceType.FREQUENCY_DOMAIN,
            x_data=freqs,
            y_data=amps_db,
            x_unit="Гц",
            y_unit="дБВ",
            x_label="Частота",
            y_label="Амплитуда",
            color="#FF5252",
        )
    )

    # 4. Метрики
    snapshot.add_metric(
        MetricItem(key="vpp", title="Размах Vpp", value=4.42, unit="В", formatted_value="4.42 В")
    )
    snapshot.add_metric(
        MetricItem(key="vrms", title="СКЗ Vrms", value=1.56, unit="В", formatted_value="1.56 В")
    )
    snapshot.add_metric(
        MetricItem(key="freq", title="Частота", value=1000.0, unit="Гц", formatted_value="1.000 кГц")
    )
    snapshot.add_metric(
        MetricItem(
            key="thd",
            title="КНИ (THD)",
            value=0.032,
            unit="%",
            formatted_value="0.032 %",
            category=MetricCategory.DISTORTION,
        )
    )
    snapshot.add_metric(
        MetricItem(
            key="snr",
            title="ОСШ (SNR)",
            value=72.4,
            unit="дБ",
            formatted_value="72.4 дБ",
            category=MetricCategory.NOISE,
        )
    )

    # 5. Курсоры
    snapshot.add_cursor(
        CursorItem(
            cursor_id="x1",
            cursor_type=CursorType.X,
            value=0.0005,
            label="X1: 500 мкс",
            color="#00FFFF",
        )
    )
    snapshot.add_cursor(
        CursorItem(
            cursor_id="x2",
            cursor_type=CursorType.X,
            value=0.0015,
            label="X2: 1.50 мс",
            color="#00FFFF",
        )
    )

    return snapshot


class ExportStudioWindow:
    """
    Контроллер главного окна визуального редактора Export Studio на базе pywebview.
    Инкапсулирует состояние снимка, шаблона, движка рендеринга и моста StudioBridgeApi.
    """

    WINDOW_TITLE = "Export Studio — Мастер экспорта отчетов и изображений"

    def __init__(
        self,
        snapshot: Optional[ExportDataSnapshot] = None,
        template: Optional[LayoutTemplate] = None,
        parent: Optional[Any] = None,
    ):
        # Параметр parent сохранён для обратной совместимости внешних вызовов.
        self._parent = parent
        self.snapshot = snapshot or create_demo_snapshot()
        self.template = copy.deepcopy(template or create_standard_scope_preset())
        self.renderer = StudioRenderer()
        self.bridge_api = StudioBridgeApi(
            snapshot=self.snapshot,
            template=self.template,
            renderer=self.renderer,
        )
        self.webview_window: Optional[Any] = None

    @staticmethod
    def get_web_entry_path() -> str:
        """Возвращает абсолютный путь к точке входа локального веб-интерфейса."""
        web_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "web"))
        return os.path.join(web_dir, "index.html")

    def run(self, debug: bool = False) -> None:
        """
        Запускает нативное окно приложения через pywebview с интерфейсом Fabric.js + KaTeX.
        """
        try:
            import webview
        except ImportError as exc:
            raise RuntimeError(
                "Для запуска графического интерфейса Export Studio требуется пакет pywebview (>=5.0.0)."
            ) from exc

        index_path = self.get_web_entry_path()
        if not os.path.exists(index_path):
            raise FileNotFoundError(f"Не найден файл веб-интерфейса студии: {index_path}")

        self.bridge_api.snapshot = self.snapshot
        self.bridge_api.template = self.template

        window = webview.create_window(
            title=self.WINDOW_TITLE,
            url=index_path,
            js_api=self.bridge_api,
            width=1400,
            height=880,
            min_size=(1050, 680),
        )
        self.bridge_api.set_window(window)
        self.webview_window = window
        webview.start(debug=debug)


def open_export_studio(
    snapshot: Optional[ExportDataSnapshot] = None,
    template: Optional[LayoutTemplate] = None,
    parent: Optional[Any] = None,
    run_window: bool = True,
    debug: bool = False,
) -> ExportStudioWindow:
    """
    Точка входа для вызова студии из любого внешнего приложения или CLI.
    Запускает нативное окно через pywebview + Fabric.js.
    Параметр parent сохранён для обратной совместимости.
    """
    win = ExportStudioWindow(snapshot=snapshot, template=template, parent=parent)
    if run_window:
        win.run(debug=debug)
    return win
