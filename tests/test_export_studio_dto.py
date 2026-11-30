"""
Тесты DTO и контрактов данных модуля Export Studio.
"""

import unittest
import numpy as np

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
)
from export_studio.template_schema import (
    ThemeMode,
    WidgetType,
    CanvasConfig,
    WidgetConfig,
    LayoutTemplate,
)


class TestExportStudioDTO(unittest.TestCase):
    def test_trace_data_serialization_and_compression(self):
        """Проверка сжатия и точного восстановления массивов numpy."""
        x = np.linspace(0, 0.01, 1000, dtype=np.float32)
        y = np.sin(2 * np.pi * 1000 * x).astype(np.float32)

        trace = TraceData(
            trace_id="ch1",
            name="Канал 1 (Синус 1 кГц)",
            trace_type=TraceType.TIME_DOMAIN,
            x_data=x,
            y_data=y,
            x_unit="s",
            y_unit="V",
            x_label="Время, с",
            y_label="Напряжение, В",
            color="#FFD700",
            scale_x=0.001,
            scale_y=0.5,
            offset_y=0.0,
            metadata={"attenuation": "1X", "coupling": "DC"}
        )

        d = trace.to_dict(compress_arrays=True)
        self.assertIn("x_data_b64", d)
        self.assertIn("y_data_b64", d)
        self.assertEqual(d["points_count"], 1000)

        # Десериализация
        restored = TraceData.from_dict(d)
        self.assertEqual(restored.trace_id, "ch1")
        self.assertEqual(restored.name, "Канал 1 (Синус 1 кГц)")
        self.assertEqual(restored.trace_type, TraceType.TIME_DOMAIN)
        self.assertEqual(restored.points_count, 1000)
        np.testing.assert_allclose(restored.x_data, x, atol=1e-6)
        np.testing.assert_allclose(restored.y_data, y, atol=1e-6)
        self.assertEqual(restored.metadata["attenuation"], "1X")

    def test_metric_item_formatting(self):
        """Проверка форматирования значений метрик."""
        m1 = MetricItem(key="vpp", title="Размах", value=1.42345, unit="В", category=MetricCategory.VOLTAGE)
        self.assertEqual(m1.formatted_value, "1.423 В")

        m2 = MetricItem(key="freq", title="Частота", value=1000.0, unit="Гц", formatted_value="1.000 кГц", category=MetricCategory.FREQUENCY)
        self.assertEqual(m2.formatted_value, "1.000 кГц")

        d = m1.to_dict()
        restored = MetricItem.from_dict(d)
        self.assertEqual(restored.key, "vpp")
        self.assertAlmostEqual(restored.value, 1.42345)

    def test_cursor_item_serialization(self):
        """Проверка курсоров."""
        cursor = CursorItem(
            cursor_id="x1",
            cursor_type=CursorType.X,
            value=0.0025,
            label="X1 = 2.50 мс",
            color="#00FFFF"
        )
        d = cursor.to_dict()
        restored = CursorItem.from_dict(d)
        self.assertEqual(restored.cursor_id, "x1")
        self.assertEqual(restored.cursor_type, CursorType.X)
        self.assertEqual(restored.value, 0.0025)
        self.assertEqual(restored.label, "X1 = 2.50 мс")

    def test_snapshot_variables_and_json(self):
        """Проверка генерации плейсхолдеров и полного JSON-снапшота."""
        snapshot = ExportDataSnapshot(
            device=DeviceMetadata(vendor="Hantek", model="DSO2D10", serial="HTK12345"),
            session=SessionMetadata(title="Калибровка генератора", operator="Инженер Иванов")
        )

        # Добавляем метрики
        snapshot.add_metric(MetricItem(key="vpp", title="Размах", value=2.0, formatted_value="2.00 В", unit="В"))
        snapshot.add_metric(MetricItem(key="thd", title="КНИ", value=0.015, formatted_value="0.015 %", unit="%"))

        # Добавляем график
        t = np.linspace(0, 0.001, 100, dtype=np.float32)
        v = np.cos(2 * np.pi * 1000 * t).astype(np.float32)
        snapshot.add_trace(TraceData(
            trace_id="ch1",
            name="CH1",
            trace_type=TraceType.TIME_DOMAIN,
            x_data=t,
            y_data=v,
            scale_x=0.0002,
            scale_y=0.5
        ))

        # Проверяем переменные автоподстановки
        v_dict = snapshot.get_variables_dict()
        self.assertEqual(v_dict["device.vendor"], "Hantek")
        self.assertEqual(v_dict["device.model"], "DSO2D10")
        self.assertEqual(v_dict["session.operator"], "Инженер Иванов")
        self.assertEqual(v_dict["metric.vpp"], "2.00 В")
        self.assertEqual(v_dict["metric.thd"], "0.015 %")
        self.assertEqual(v_dict["trace.ch1.points"], "100")

        # Проверяем JSON экспорт/импорт
        json_str = snapshot.to_json()
        self.assertIsInstance(json_str, str)
        restored_snapshot = ExportDataSnapshot.from_json(json_str)

        self.assertEqual(restored_snapshot.device.model, "DSO2D10")
        self.assertEqual(restored_snapshot.session.operator, "Инженер Иванов")
        self.assertIn("ch1", restored_snapshot.traces)
        self.assertEqual(restored_snapshot.traces["ch1"].points_count, 100)
        self.assertIn("vpp", restored_snapshot.metrics)
        self.assertEqual(restored_snapshot.metrics["vpp"].formatted_value, "2.00 В")

    def test_layout_template_schema(self):
        """Проверка структуры и сериализации шаблона оформления."""
        tpl = LayoutTemplate(
            template_id="tpl_gost_report",
            name="Отчет ГОСТ",
            canvas=CanvasConfig(width=1920, height=1080, theme=ThemeMode.LIGHT, background_color="#FFFFFF")
        )

        # Добавляем виджеты
        tpl.add_widget(WidgetConfig(
            widget_id="w_plot_ch1",
            widget_type=WidgetType.PLOT,
            rect=(50, 100, 1200, 600),
            locked=True,
            binding={"trace_id": "ch1", "show_grid": True}
        ))

        tpl.add_widget(WidgetConfig(
            widget_id="w_math_formula",
            widget_type=WidgetType.MATH,
            rect=(1300, 100, 550, 200),
            binding={"latex": r"V_{RMS} = \frac{V_{pp}}{2\sqrt{2}}"}
        ))

        tpl.add_widget(WidgetConfig(
            widget_id="w_text_header",
            widget_type=WidgetType.TEXT,
            rect=(50, 20, 1800, 60),
            style={"font_size": 24, "font_bold": True},
            binding={"template_string": "Протокол измерений: {device.model} ({date})"}
        ))

        self.assertEqual(len(tpl.widgets), 3)

        # Сериализация и восстановление
        json_str = tpl.to_json()
        restored_tpl = LayoutTemplate.from_json(json_str)

        self.assertEqual(restored_tpl.name, "Отчет ГОСТ")
        self.assertEqual(restored_tpl.canvas.theme, ThemeMode.LIGHT)
        self.assertEqual(len(restored_tpl.widgets), 3)

        w_plot = restored_tpl.find_widget("w_plot_ch1")
        self.assertIsNotNone(w_plot)
        self.assertEqual(w_plot.widget_type, WidgetType.PLOT)
        self.assertTrue(w_plot.locked)
        self.assertEqual(w_plot.binding["trace_id"], "ch1")

    def test_widget_typed_specs_and_validation(self):
        """Проверка типизированных спецификаций WidgetConfig.get_spec() и валидации rect."""
        from export_studio.template_schema import PlotSpec, MathSpec

        w_plot = WidgetConfig(
            widget_id="p1",
            widget_type=WidgetType.PLOT,
            rect=(0, 0, 800, 400),
            binding={"trace_id": "ch1", "log_x": True, "cursors": {"mode": "XY", "x1": 0.1, "x2": 0.5}},
        )
        plot_spec = w_plot.get_spec()
        self.assertIsInstance(plot_spec, PlotSpec)
        self.assertEqual(plot_spec.trace_ids, ["ch1"])
        self.assertTrue(plot_spec.log_x)
        self.assertEqual(plot_spec.cursors.mode, "XY")
        self.assertEqual(plot_spec.cursors.x2, 0.5)

        w_math = WidgetConfig(widget_id="m1", widget_type=WidgetType.MATH, rect=(0, 0, 200, 100))
        math_spec = w_math.get_spec()
        self.assertIsInstance(math_spec, MathSpec)
        self.assertIn("sin", math_spec.latex)

        with self.assertRaises(ValueError):
            WidgetConfig(widget_id="bad", widget_type=WidgetType.TEXT, rect=(0, 0, 100))


if __name__ == "__main__":
    unittest.main()
