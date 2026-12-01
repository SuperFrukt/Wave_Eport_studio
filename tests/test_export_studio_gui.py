"""
Тесты жизненного цикла окна ExportStudioWindow и интеграции с pywebview / StudioBridgeApi.
"""

import os
import sys
import types
import unittest
from unittest.mock import MagicMock, patch

from export_studio.template_schema import ThemeMode
from export_studio.engine.presets import create_gost_print_preset
from export_studio.gui.bridge import StudioBridgeApi
from export_studio.gui.editor_window import (
    ExportStudioWindow,
    create_demo_snapshot,
    open_export_studio,
)


class TestExportStudioWindow(unittest.TestCase):
    def setUp(self):
        self.snapshot = create_demo_snapshot()

    def test_initialization_without_tkinter(self):
        """Проверка инициализации окна без создания Tkinter/CustomTkinter рантайма."""
        win = ExportStudioWindow(snapshot=self.snapshot, parent="legacy_parent_placeholder")

        self.assertIsNotNone(win.template)
        self.assertEqual(win.template.canvas.theme, ThemeMode.DARK)
        self.assertIsInstance(win.bridge_api, StudioBridgeApi)
        self.assertIs(win.bridge_api.snapshot, self.snapshot)
        self.assertFalse(hasattr(win, "root"))

    def test_web_entry_path_exists(self):
        """Проверка существования локальной точки входа веб-интерфейса (web/index.html)."""
        index_path = ExportStudioWindow.get_web_entry_path()
        self.assertTrue(index_path.endswith(os.path.join("web", "index.html")))
        self.assertTrue(os.path.exists(index_path))

    def test_run_launches_pywebview_window(self):
        """Проверка запуска нативного окна pywebview и привязки StudioBridgeApi."""
        mock_window = MagicMock()
        mock_webview = types.SimpleNamespace(
            create_window=MagicMock(return_value=mock_window),
            start=MagicMock(),
        )

        import tempfile
        with tempfile.TemporaryDirectory() as tmpdir:
            win = ExportStudioWindow(snapshot=self.snapshot)
            win.bridge_api.ui_layout_path = os.path.join(tmpdir, "ui_layout.json")
            with patch.dict(sys.modules, {"webview": mock_webview}):
                win.run(debug=True)

        mock_webview.create_window.assert_called_once()
        kwargs = mock_webview.create_window.call_args.kwargs
        self.assertEqual(kwargs["title"], ExportStudioWindow.WINDOW_TITLE)
        self.assertEqual(kwargs["url"], ExportStudioWindow.get_web_entry_path())
        self.assertIs(kwargs["js_api"], win.bridge_api)
        self.assertEqual(kwargs["width"], 1400)
        self.assertEqual(kwargs["height"], 880)

        self.assertIs(win.webview_window, mock_window)
        self.assertIs(win.bridge_api._webview_window, mock_window)
        mock_webview.start.assert_called_once_with(debug=True)

    def test_run_raises_clear_error_when_pywebview_missing(self):
        """Проверка понятного сообщения об ошибке, если pywebview недоступен."""
        win = ExportStudioWindow(snapshot=self.snapshot)
        with patch.dict(sys.modules, {"webview": None}):
            with self.assertRaises(RuntimeError) as ctx:
                win.run()
        self.assertIn("pywebview", str(ctx.exception))

    def test_open_export_studio_with_custom_template_and_no_run(self):
        """Проверка точки входа open_export_studio с пользовательским шаблоном."""
        custom_template = create_gost_print_preset()
        win = open_export_studio(
            snapshot=self.snapshot,
            template=custom_template,
            parent=object(),
            run_window=False,
        )

        self.assertIsInstance(win, ExportStudioWindow)
        self.assertEqual(win.template.canvas.theme, ThemeMode.LIGHT)
        self.assertIsNone(win.webview_window)
        self.assertIs(win.bridge_api.snapshot, self.snapshot)


if __name__ == "__main__":
    unittest.main()
