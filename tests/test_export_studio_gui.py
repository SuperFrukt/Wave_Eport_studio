"""
Тесты графического интерфейса и логики ExportStudioWindow.
"""

import unittest
from unittest.mock import MagicMock, patch
import tkinter as tk
import customtkinter as ctk

from export_studio.dto import ExportDataSnapshot
from export_studio.template_schema import WidgetType, ThemeMode
from export_studio.gui.editor_window import ExportStudioWindow, create_demo_snapshot


class TestExportStudioGUI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Создаем скрытый корневой tk для безопасного тестирования виджетов без отображения на экране
        cls.test_root = tk.Tk()
        cls.test_root.withdraw()

    @classmethod
    def tearDownClass(cls):
        try:
            cls.test_root.destroy()
        except Exception:
            pass

    def setUp(self):
        self.snapshot = create_demo_snapshot()
        self.patcher_photo = patch("export_studio.gui.editor_window.ImageTk.PhotoImage")
        self.mock_photo = self.patcher_photo.start()

        self.studio = ExportStudioWindow(snapshot=self.snapshot, parent=self.test_root)

    def tearDown(self):
        self.patcher_photo.stop()
        try:
            self.studio.root.destroy()
        except Exception:
            pass

    def test_initialization_and_widgets_count(self):
        """Проверка успешной инициализации окна и стандартного набора виджетов."""
        self.assertIsNotNone(self.studio.template)
        self.assertTrue(len(self.studio.template.widgets) >= 3)
        self.assertEqual(self.studio.template.canvas.theme, ThemeMode.DARK)

    def test_add_and_delete_widget(self):
        """Проверка добавления нового виджета и последующего его удаления."""
        initial_count = len(self.studio.template.widgets)

        # Добавляем текстовый виджет
        self.studio._add_widget(WidgetType.TEXT)
        self.assertEqual(len(self.studio.template.widgets), initial_count + 1)
        self.assertIsNotNone(self.studio.selected_widget_id)

        # Удаляем его
        self.studio._delete_selected_widget()
        self.assertEqual(len(self.studio.template.widgets), initial_count)
        self.assertIsNone(self.studio.selected_widget_id)

    def test_delete_key_shortcut(self):
        """Проверка удаления активного виджета по клавише Delete."""
        self.studio._add_widget(WidgetType.TEXT)
        added_id = self.studio.selected_widget_id
        count_before = len(self.studio.template.widgets)

        # Нажимаем Delete (когда фокус на холсте сцены)
        with patch.object(self.studio, "_is_text_input_focused", return_value=False):
            res = self.studio._on_key_delete()
            self.assertEqual(res, "break")

        self.assertEqual(len(self.studio.template.widgets), count_before - 1)
        self.assertIsNone(self.studio.template.find_widget(added_id))

    def test_delete_key_ignored_when_text_input_focused(self):
        """Проверка: если активно текстовое поле ввода, Delete НЕ удаляет виджет с холста."""
        self.studio._add_widget(WidgetType.TEXT)
        count_before = len(self.studio.template.widgets)

        with patch.object(self.studio, "_is_text_input_focused", return_value=True):
            res = self.studio._on_key_delete()
            self.assertIsNone(res)

        self.assertEqual(len(self.studio.template.widgets), count_before)

    def test_arrow_keys_move_selected_widget(self):
        """Проверка перемещения активного виджета стрелками клавиатуры."""
        self.studio._add_widget(WidgetType.TEXT)
        w = self.studio.template.find_widget(self.studio.selected_widget_id)
        orig_x, orig_y, orig_w, orig_h = w.rect

        with patch.object(self.studio, "_is_text_input_focused", return_value=False):
            # Вправо
            self.studio._on_key_arrow(1, 0)
            self.assertGreater(w.rect[0], orig_x)

            # Вниз
            self.studio._on_key_arrow(0, 1)
            self.assertGreater(w.rect[1], orig_y)

    def test_arrow_keys_ignored_when_text_input_focused(self):
        """Проверка: если активно текстовое поле ввода, стрелки НЕ сдвигают виджет."""
        self.studio._add_widget(WidgetType.TEXT)
        w = self.studio.template.find_widget(self.studio.selected_widget_id)
        orig_rect = w.rect

        with patch.object(self.studio, "_is_text_input_focused", return_value=True):
            self.studio._on_key_arrow(1, 0)
            self.studio._on_key_arrow(0, 1)

        self.assertEqual(w.rect, orig_rect)

    def test_undo_and_redo_stack(self):
        """Проверка стека отмены (Ctrl+Z) и повтора (Ctrl+Y)."""
        initial_count = len(self.studio.template.widgets)

        # 1. Добавляем виджет (сохраняется undo состояние)
        self.studio._add_widget(WidgetType.MATH)
        self.assertEqual(len(self.studio.template.widgets), initial_count + 1)

        # 2. Делаем Undo (Ctrl+Z)
        self.studio._undo()
        self.assertEqual(len(self.studio.template.widgets), initial_count)

        # 3. Делаем Redo (Ctrl+Y)
        self.studio._redo()
        self.assertEqual(len(self.studio.template.widgets), initial_count + 1)

    def test_fast_drag_does_not_trigger_full_render(self):
        """Проверка: во время перетаскивания (drag) full render НЕ вызывается до момента release."""
        self.studio.selected_widget_id = self.studio.template.widgets[0].widget_id
        w = self.studio.template.find_widget(self.studio.selected_widget_id)

        self.studio.drag_data = {
            "handle": "move",
            "start_x": 100,
            "start_y": 100,
            "orig_rect": w.rect,
            "orig_template_json": self.studio.template.to_json()
        }

        with patch.object(self.studio, "_schedule_render") as mock_sched:
            with patch.object(self.studio, "_canvas_to_canvas_coords", return_value=(150, 150)):
                # Симулируем событие перемещения мыши
                mock_event = MagicMock()
                mock_event.x = 200
                mock_event.y = 200
                self.studio._on_canvas_drag(mock_event)

                # _schedule_render НЕ должен был вызваться во время drag!
                mock_sched.assert_not_called()

            # Симулируем отпускание кнопки мыши (release)
            self.studio._on_canvas_release(mock_event)
            # При release _schedule_render ОБЯЗАН быть вызван для отрисовки финального кадра
            mock_sched.assert_called_once()

    def test_theme_change(self):
        """Проверка смены темы оформления."""
        self.studio._on_theme_changed("light")
        self.assertEqual(self.studio.template.canvas.theme, ThemeMode.LIGHT)

        self.studio._on_theme_changed("print_bw")
        self.assertEqual(self.studio.template.canvas.theme, ThemeMode.PRINT_BW)

    def test_preset_change(self):
        """Проверка переключения стандартных пресетов."""
        self.studio._on_preset_selected("Осциллограмма + Спектр")
        self.assertEqual(self.studio.template.template_id, "preset_scope_and_spectrum")

        self.studio._on_preset_selected("Печатный ГОСТ (Светлый)")
        self.assertEqual(self.studio.template.template_id, "preset_gost_print")
        self.assertEqual(self.studio.template.canvas.theme, ThemeMode.LIGHT)

    def test_plot_add_and_remove_trace(self):
        """Проверка добавления кривой из снимка на график и её удаления."""
        plot_w = next(w for w in self.studio.template.widgets if w.widget_type == WidgetType.PLOT)
        self.studio.selected_widget_id = plot_w.widget_id

        # Исходно есть ch1, ch2
        # Добавляем fft_ch1
        self.studio._on_add_trace_selected("fft_ch1")
        self.assertIn("fft_ch1", plot_w.binding["trace_ids"])

        # Удаляем ch2
        self.studio._on_remove_trace_from_plot("ch2")
        self.assertNotIn("ch2", plot_w.binding["trace_ids"])
        self.assertIn("fft_ch1", plot_w.binding["trace_ids"])

    def test_plot_display_limits(self):
        """Проверка ручной настройки пределов шкалы и сброса в Авто."""
        plot_w = next(w for w in self.studio.template.widgets if w.widget_type == WidgetType.PLOT)
        self.studio.selected_widget_id = plot_w.widget_id

        # Устанавливаем ручные пределы
        plot_w.binding["auto_x"] = False
        plot_w.binding["xmin"] = 0.0001
        plot_w.binding["xmax"] = 0.002
        plot_w.binding["auto_y"] = False
        plot_w.binding["ymin"] = -2.5
        plot_w.binding["ymax"] = 2.5

        self.assertEqual(plot_w.binding["xmin"], 0.0001)
        self.assertEqual(plot_w.binding["ymax"], 2.5)

        # Сброс в Авто
        self.studio._on_reset_limits_to_auto()
        self.assertTrue(plot_w.binding["auto_x"])
        self.assertTrue(plot_w.binding["auto_y"])
        self.assertNotIn("xmin", plot_w.binding)

    def test_plot_cursor_manager_modes_and_center(self):
        """Проверка меню управления курсорами: смена режима, источника и центрирование."""
        plot_w = next(w for w in self.studio.template.widgets if w.widget_type == WidgetType.PLOT)
        self.studio.selected_widget_id = plot_w.widget_id

        # Включаем режим XY
        self.studio._on_cursor_mode_segmented("XY")
        c_cfg = plot_w.binding.get("cursors", {})
        self.assertEqual(c_cfg.get("mode"), "XY")
        self.assertIn("x1", c_cfg)
        self.assertIn("y1", c_cfg)

        # Смена канала источника
        self.studio._on_cursor_source_changed("ch2")
        self.assertEqual(c_cfg.get("source"), "ch2")

        # Центрирование X
        self.studio._on_center_x_cursors()
        self.assertGreater(c_cfg["x2"], c_cfg["x1"])

    def test_cursor_info_widget_binding(self):
        """Проверка привязки виджета CURSOR_INFO к графику."""
        info_w = next(w for w in self.studio.template.widgets if w.widget_type == WidgetType.CURSOR_INFO)
        plot_w = next(w for w in self.studio.template.widgets if w.widget_type == WidgetType.PLOT)
        self.studio.selected_widget_id = info_w.widget_id

        # Привязываем к первому графику
        self.studio._on_cursor_info_target_changed(plot_w.widget_id)
        self.assertEqual(info_w.binding.get("plot_id"), plot_w.widget_id)


if __name__ == "__main__":
    unittest.main()
