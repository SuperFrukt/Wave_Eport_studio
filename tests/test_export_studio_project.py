"""
Модульные тесты системы сохранения и открытия проектов (.esproj) и истории недавних проектов.
"""

import base64
import io
import os
import tempfile
import unittest
import zipfile

import numpy as np
from PIL import Image

from export_studio.gui.bridge import StudioBridgeApi
from export_studio.gui.editor_window import create_demo_snapshot, open_export_studio
from export_studio.project import ProjectBundle, RecentProjectsStore
from export_studio.template_schema import WidgetConfig, WidgetType


class TestExportStudioProject(unittest.TestCase):
    def setUp(self):
        self.snapshot = create_demo_snapshot()

    def test_project_bundle_roundtrip_preserves_data_and_groups(self):
        """Проверка сохранения .esproj и точного восстановления массивов, group_id, состояния и миниатюры."""
        api = StudioBridgeApi(snapshot=self.snapshot)
        tpl = api.template
        tpl.widgets.append(
            WidgetConfig(
                widget_id="math_test",
                widget_type=WidgetType.MATH,
                title="ФОРМУЛА",
                rect=(100, 120, 300, 100),
                z_order=10,
                group_id="grp_alpha",
                style={"formula": r"\Delta U = U_{\max} - U_{\min}", "font_size": 22},
            )
        )

        img = Image.new("RGBA", (120, 68), (20, 20, 24, 255))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        thumb_bytes = buf.getvalue()

        with tempfile.TemporaryDirectory() as tmpdir:
            proj_path = os.path.join(tmpdir, "demo_report.esproj")
            bundle = ProjectBundle(
                snapshot=self.snapshot,
                template=tpl,
                editor_state={"zoomLevel": 0.75, "gridSize": 25, "showGrid": False},
                thumbnail_bytes=thumb_bytes,
            )
            saved = bundle.save_to_file(proj_path)
            self.assertTrue(os.path.exists(saved))
            self.assertTrue(zipfile.is_zipfile(saved))

            loaded = ProjectBundle.load_from_file(saved)
            self.assertEqual(loaded.metadata.name, "demo_report")
            self.assertEqual(loaded.editor_state["zoomLevel"], 0.75)
            self.assertEqual(loaded.editor_state["gridSize"], 25)
            self.assertEqual(loaded.thumbnail_bytes, thumb_bytes)

            # Проверяем восстановление numpy-осциллограмм
            orig_ch1 = self.snapshot.traces["ch1"]
            load_ch1 = loaded.snapshot.traces["ch1"]
            np.testing.assert_allclose(load_ch1.x_data, orig_ch1.x_data, rtol=1e-6)
            np.testing.assert_allclose(load_ch1.y_data, orig_ch1.y_data, rtol=1e-6)

            # Проверяем сохранение group_id и формулы
            math_w = next(w for w in loaded.template.widgets if w.widget_id == "math_test")
            self.assertEqual(math_w.group_id, "grp_alpha")
            self.assertEqual(math_w.style["formula"], r"\Delta U = U_{\max} - U_{\min}")

    def test_load_invalid_project_raises(self):
        """Проверка: несуществующий или повреждённый .esproj вызывает ошибку."""
        with tempfile.TemporaryDirectory() as tmpdir:
            missing = os.path.join(tmpdir, "missing.esproj")
            with self.assertRaises(FileNotFoundError):
                ProjectBundle.load_from_file(missing)

            bad_zip = os.path.join(tmpdir, "broken.esproj")
            with open(bad_zip, "w", encoding="utf-8") as f:
                f.write("not a zip")
            with self.assertRaises(ValueError):
                ProjectBundle.load_from_file(bad_zip)

    def test_recent_projects_store(self):
        """Проверка добавления, порядка, фильтрации удалённых файлов и очистки RecentProjectsStore."""
        with tempfile.TemporaryDirectory() as tmpdir:
            store_file = os.path.join(tmpdir, "recent.json")
            p1 = os.path.join(tmpdir, "a.esproj")
            p2 = os.path.join(tmpdir, "b.esproj")
            open(p1, "wb").close()
            open(p2, "wb").close()

            store = RecentProjectsStore(store_path=store_file)
            store.add(p1)
            store.add(p2)
            items = store.list_recent()
            self.assertEqual(len(items), 2)
            self.assertEqual(os.path.abspath(items[0]["path"]), os.path.abspath(p2))

            os.remove(p1)
            pruned = store.list_recent(prune_missing=True)
            self.assertEqual(len(pruned), 1)
            self.assertEqual(os.path.abspath(pruned[0]["path"]), os.path.abspath(p2))

            store.clear()
            self.assertEqual(store.list_recent(), [])

    def test_bridge_project_lifecycle_and_window_load(self):
        """Проверка полного цикла save_project_as -> save_project -> open_project -> new_project через мост."""
        img = Image.new("RGBA", (80, 45), (10, 10, 12, 255))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        thumb_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

        with tempfile.TemporaryDirectory() as tmpdir:
            recent_file = os.path.join(tmpdir, "recent.json")
            proj_path = os.path.join(tmpdir, "lab_test")  # без расширения — должно добавиться .esproj

            api = StudioBridgeApi(snapshot=self.snapshot, recent_projects_path=recent_file)
            res_save_as = api.save_project_as(
                template_data=api.template.to_dict(),
                editor_state={"zoomLevel": 0.8},
                thumbnail_data_url=thumb_url,
                file_path=proj_path,
            )
            self.assertTrue(res_save_as["success"])
            self.assertTrue(res_save_as["path"].endswith(".esproj"))
            self.assertTrue(os.path.exists(res_save_as["path"]))

            # Быстрое сохранение в тот же файл
            api.template.name = "Обновлённый макет"
            res_save = api.save_project(template_data=api.template.to_dict(), editor_state={"zoomLevel": 1.2})
            self.assertTrue(res_save["success"])
            self.assertEqual(res_save["path"], res_save_as["path"])

            # Новый проект сбрасывает текущий путь
            res_new = api.new_project()
            self.assertTrue(res_new["success"])
            self.assertIsNone(res_new["path"])

            # Открытие сохранённого проекта восстанавливает макет и editor_state
            res_open = api.open_project(file_path=res_save_as["path"])
            self.assertTrue(res_open["success"])
            self.assertEqual(res_open["template"]["name"], "Обновлённый макет")
            self.assertEqual(res_open["editor_state"]["zoomLevel"], 1.2)

            # Открытие проекта через open_export_studio(project_path=...)
            win = open_export_studio(run_window=False, project_path=res_save_as["path"])
            self.assertEqual(win.template.name, "Обновлённый макет")
            self.assertEqual(win.bridge_api.current_project_path, os.path.abspath(res_save_as["path"]))


if __name__ == "__main__":
    unittest.main()
