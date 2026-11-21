"""
Тесты движка рендеринга StudioRenderer и стандартных пресетов.
"""

import os
import tempfile
import unittest
import numpy as np
from PIL import Image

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
    ThemeMode,
    WidgetType,
    WidgetConfig,
    LayoutTemplate,
    CanvasConfig,
)
from export_studio.engine.renderer import StudioRenderer
from export_studio.engine.presets import (
    create_standard_scope_preset,
    create_scope_and_spectrum_preset,
    create_gost_print_preset,
)


class TestStudioRenderer(unittest.TestCase):
    def setUp(self):
        self.renderer = StudioRenderer()

        # Создаем тестовый снимок измерений
        self.snapshot = ExportDataSnapshot(
            device=DeviceMetadata(vendor="Hantek", model="DSO2D10", serial="SN99887766"),
            session=SessionMetadata(
                title="Тестовый прогон стенда",
                operator="А. С. Пушкин",
                dut_name="Предусилитель НЧ",
                notes="Испытание на гармоническом сигнале 1 кГц"
            )
        )

        # Сигнал CH1 (синус 1 кГц)
        t = np.linspace(0, 0.002, 1000, dtype=np.float32)
        v1 = 1.5 * np.sin(2 * np.pi * 1000 * t).astype(np.float32)
        self.snapshot.add_trace(TraceData(
            trace_id="ch1",
            name="CH1 (Вход)",
            trace_type=TraceType.TIME_DOMAIN,
            x_data=t,
            y_data=v1,
            x_unit="с",
            y_unit="В",
            scale_x=0.0002,
            scale_y=0.5,
            color="#FFD700"
        ))

        # Сигнал CH2 (косинус 1 кГц со сдвигом)
        v2 = 0.8 * np.cos(2 * np.pi * 1000 * t).astype(np.float32)
        self.snapshot.add_trace(TraceData(
            trace_id="ch2",
            name="CH2 (Выход)",
            trace_type=TraceType.TIME_DOMAIN,
            x_data=t,
            y_data=v2,
            x_unit="с",
            y_unit="В",
            scale_x=0.0002,
            scale_y=0.2,
            color="#00E5FF"
        ))

        # Спектр БПФ
        freqs = np.linspace(0, 10000, 500, dtype=np.float32)
        amps_db = (-60.0 + 50.0 * np.exp(-((freqs - 1000) / 100) ** 2)).astype(np.float32)
        self.snapshot.add_trace(TraceData(
            trace_id="fft_ch1",
            name="Спектр CH1",
            trace_type=TraceType.FREQUENCY_DOMAIN,
            x_data=freqs,
            y_data=amps_db,
            x_unit="Гц",
            y_unit="дБВ",
            x_label="Частота",
            y_label="Уровень",
            color="#FF5252"
        ))

        # Метрики
        self.snapshot.add_metric(MetricItem(key="vpp", title="Размах Vpp", value=3.0, unit="В", formatted_value="3.00 В"))
        self.snapshot.add_metric(MetricItem(key="vrms", title="СКЗ Vrms", value=1.06, unit="В", formatted_value="1.06 В"))
        self.snapshot.add_metric(MetricItem(key="freq", title="Частота", value=1000.0, unit="Гц", formatted_value="1.000 кГц"))
        self.snapshot.add_metric(MetricItem(key="thd", title="КНИ (THD)", value=0.045, unit="%", formatted_value="0.045 %", category=MetricCategory.DISTORTION))
        self.snapshot.add_metric(MetricItem(key="snr", title="ОСШ (SNR)", value=68.2, unit="дБ", formatted_value="68.2 дБ", category=MetricCategory.NOISE))

        # Курсоры
        self.snapshot.add_cursor(CursorItem(
            cursor_id="x1",
            cursor_type=CursorType.X,
            value=0.0005,
            label="X1 = 500 мкс",
            color="#00FFFF"
        ))
        self.snapshot.add_cursor(CursorItem(
            cursor_id="x2",
            cursor_type=CursorType.X,
            value=0.0015,
            label="X2 = 1.50 мс",
            color="#00FFFF"
        ))

    def test_render_standard_preset(self):
        """Проверка рендеринга стандартного пресета осциллографа."""
        preset = create_standard_scope_preset()
        img = self.renderer.render(self.snapshot, preset)

        self.assertIsInstance(img, Image.Image)
        self.assertEqual(img.size, (1920, 1080))
        self.assertEqual(img.mode, "RGBA")

    def test_render_scope_and_spectrum_preset(self):
        """Проверка комплексного пресета с математической формулой LaTeX и спектром."""
        preset = create_scope_and_spectrum_preset()
        img = self.renderer.render(self.snapshot, preset)

        self.assertIsInstance(img, Image.Image)
        self.assertEqual(img.size, (1920, 1080))

    def test_render_gost_print_preset(self):
        """Проверка светлого печатного пресета ГОСТ."""
        preset = create_gost_print_preset()
        img = self.renderer.render(self.snapshot, preset)

        self.assertIsInstance(img, Image.Image)
        self.assertEqual(img.size, (1920, 1080))

    def test_export_to_bytes_and_file(self):
        """Проверка экспорта в байты PNG и сохранение во временный файл."""
        preset = create_standard_scope_preset()

        # Экспорт в память
        png_bytes = self.renderer.export_to_bytes(self.snapshot, preset, format="PNG")
        self.assertTrue(len(png_bytes) > 1000)

        # Экспорт во временный файл PNG
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
            tmp_path = tf.name

        try:
            saved_path = self.renderer.export_to_file(self.snapshot, preset, tmp_path)
            self.assertTrue(os.path.exists(saved_path))
            self.assertTrue(os.path.getsize(saved_path) > 1000)

            # Проверяем, что файл открывается как валидное изображение
            with Image.open(saved_path) as loaded_img:
                self.assertEqual(loaded_img.size, (1920, 1080))
        finally:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)

    def test_voltage_formatter_threshold(self):
        """Проверка: численно малые остатки floating point форматируются как 0 В, а не нановольты."""
        from export_studio.engine.formatters import format_voltage_si
        self.assertEqual(format_voltage_si(0.0), "0 В")
        self.assertEqual(format_voltage_si(-7.2e-8), "0 В")
        self.assertEqual(format_voltage_si(1.3e-7), "0 В")
        self.assertEqual(format_voltage_si(0.05), "50.00 мВ")
        self.assertEqual(format_voltage_si(2.5), "2.500 В")

    def test_cursor_info_channel_binding(self):
        """Проверка привязки курсоров к CH2 и рендеринга виджета CURSOR_INFO."""
        preset = create_standard_scope_preset()
        plot_w = next(w for w in preset.widgets if w.widget_type == WidgetType.PLOT)
        plot_w.binding["cursors"] = {
            "mode": "XY",
            "source": "ch2",
            "x1": 0.0005,
            "x2": 0.0015,
            "y1": -1.0,
            "y2": 1.0,
        }
        img = self.renderer.render(self.snapshot, preset)
        self.assertIsInstance(img, Image.Image)

    def test_render_plot_log_scale(self):
        """Проверка рендеринга графика с логарифмической шкалой log_x и log_y."""
        preset = create_standard_scope_preset()
        plot_w = next(w for w in preset.widgets if w.widget_type == WidgetType.PLOT)
        plot_w.binding["log_x"] = True
        plot_w.binding["log_y"] = True
        img = self.renderer.render(self.snapshot, preset)
        self.assertIsInstance(img, Image.Image)
        self.assertEqual(img.size, (1920, 1080))


if __name__ == "__main__":
    unittest.main()
