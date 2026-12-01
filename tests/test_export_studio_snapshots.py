"""
Тесты менеджера снимков, импорта из .esproj / .json / .csv и наложения кривых из разных снимков.
"""

import json
import os
import tempfile
import unittest

import numpy as np

from export_studio.dto import ExportDataSnapshot, MetricItem, SessionMetadata, TraceData, TraceType
from export_studio.engine.presets import create_standard_scope_preset
from export_studio.engine.renderer import StudioRenderer
from export_studio.gui.bridge import StudioBridgeApi
from export_studio.gui.editor_window import create_demo_snapshot
from export_studio.project import ProjectBundle
from export_studio.snapshot_io import load_snapshots_from_file
from export_studio.template_schema import WidgetConfig, WidgetType


class TestExportStudioSnapshots(unittest.TestCase):
    def setUp(self):
        self.snap1 = create_demo_snapshot()
        self.snap2 = ExportDataSnapshot(session=SessionMetadata(title="Моделирование фильтра"))
        t = np.linspace(0, 0.003, 100, dtype=np.float32)
        self.snap2.add_trace(
            TraceData(
                trace_id="out_sim",
                name="Выход модели",
                trace_type=TraceType.TIME_DOMAIN,
                x_data=t,
                y_data=(1.5 * np.cos(2 * np.pi * 1000 * t)).astype(np.float32),
                color="#69F0AE",
            )
        )
        self.snap2.add_metric(MetricItem(key="gain", title="Усиление", value=1.5, unit="x", formatted_value="1.5 x"))

    def test_import_csv_and_simplified_json_and_esproj(self):
        """Проверка импорта снимков из CSV, упрощённого JSON и другого .esproj проекта."""
        with tempfile.TemporaryDirectory() as tmpdir:
            # 1. CSV с заголовком и единицами измерения
            csv_path = os.path.join(tmpdir, "sim_data.csv")
            with open(csv_path, "w", encoding="utf-8") as f:
                f.write("Время [с];Сигнал A [В];Сигнал B [В]\n")
                f.write("0.0;0.0;1.0\n0.001;1.0;0.5\n0.002;0.0;-1.0\n")

            csv_items = load_snapshots_from_file(csv_path)
            self.assertEqual(len(csv_items), 1)
            csv_name, csv_snap = csv_items[0]
            self.assertEqual(csv_name, "sim_data")
            self.assertEqual(len(csv_snap.traces), 2)
            first_tr = next(iter(csv_snap.traces.values()))
            self.assertEqual(first_tr.x_unit, "с")
            self.assertEqual(first_tr.y_unit, "В")
            self.assertEqual(len(first_tr.x_data), 3)

            # 2. Упрощённый JSON (для ручного или внешнего Python-экспорта)
            json_path = os.path.join(tmpdir, "custom.json")
            with open(json_path, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "name": "Внешний расчёт",
                        "traces": {
                            "u_in": {"name": "U_вх", "x": [0, 1, 2], "y": [0, 2, 0]},
                        },
                        "metrics": {
                            "k_u": {"title": "Коэф. усиления", "value": 2.0, "unit": ""},
                        },
                    },
                    f,
                    ensure_ascii=False,
                )
            json_items = load_snapshots_from_file(json_path)
            self.assertEqual(len(json_items), 1)
            j_name, j_snap = json_items[0]
            self.assertEqual(j_name, "Внешний расчёт")
            self.assertIn("u_in", j_snap.traces)
            self.assertIn("k_u", j_snap.metrics)

            # 3. Импорт снимков из другого .esproj
            proj_path = os.path.join(tmpdir, "donor.esproj")
            tpl = create_standard_scope_preset()
            bundle = ProjectBundle(
                snapshot=self.snap1,
                template=tpl,
                snapshots={"snap_1": self.snap1, "snap_2": self.snap2},
                snapshot_names={"snap_1": "Измерение 1", "snap_2": "Модель"},
                active_snapshot_id="snap_1",
            )
            bundle.save_to_file(proj_path)

            proj_items = load_snapshots_from_file(proj_path)
            self.assertEqual(len(proj_items), 2)
            self.assertIn("donor: Модель", [it[0] for it in proj_items])

    def test_bridge_snapshot_manager_lifecycle(self):
        """Проверка add / set_active / rename / delete снимков через StudioBridgeApi."""
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "extra.csv")
            with open(csv_path, "w", encoding="utf-8") as f:
                f.write("t,v\n0,0\n1,2\n")

            api = StudioBridgeApi(snapshot=self.snap1)
            self.assertEqual(len(api.snapshots), 1)

            # Нельзя удалить последний снимок
            res_del_last = api.delete_snapshot("snap_1")
            self.assertFalse(res_del_last["success"])

            # Импорт второго снимка из файла
            res_add = api.add_snapshot_from_file(csv_path)
            self.assertTrue(res_add["success"])
            self.assertEqual(len(res_add["added_ids"]), 1)
            new_sid = res_add["added_ids"][0]
            self.assertEqual(len(api.snapshots), 2)

            # Переименование и назначение основным
            res_ren = api.rename_snapshot(new_sid, "Фильтр ВЧ")
            self.assertTrue(res_ren["success"])
            self.assertEqual(api.snapshot_names[new_sid], "Фильтр ВЧ")

            res_act = api.set_active_snapshot(new_sid)
            self.assertTrue(res_act["success"])
            self.assertEqual(api.active_snapshot_id, new_sid)

            # Удаление старого снимка
            res_del = api.delete_snapshot("snap_1")
            self.assertTrue(res_del["success"])
            self.assertEqual(len(api.snapshots), 1)

    def test_headless_render_multi_snapshot_and_overlay(self):
        """Проверка рендеринга виджетов из разных снимков и наложения кривых (snap_2:out_sim)."""
        tpl = create_standard_scope_preset()
        plot_w = next(w for w in tpl.widgets if w.widget_type == WidgetType.PLOT)
        plot_w.binding["trace_ids"] = ["ch1", "snap_2:out_sim"]

        tpl.widgets.append(
            WidgetConfig(
                widget_id="tbl_snap2",
                widget_type=WidgetType.METRICS_TABLE,
                title="Метрики модели",
                rect=(1410, 820, 470, 200),
                z_order=20,
                binding={"snapshot_id": "snap_2", "fields": ["gain"]},
            )
        )

        img = StudioRenderer().render(
            self.snap1,
            tpl,
            snapshots={"snap_1": self.snap1, "snap_2": self.snap2},
        )
        self.assertEqual(img.size, (tpl.canvas.width, tpl.canvas.height))

    def test_unlimited_cursors_and_cursor_info_deltas_render(self):
        """Проверка рендеринга неограниченного числа курсоров, фильтрации cursor_ids и дельт."""
        tpl = create_standard_scope_preset()
        plot_w = next(w for w in tpl.widgets if w.widget_type == WidgetType.PLOT)
        plot_w.binding["cursors"] = {
            "source": "ch1",
            "items": [
                {"id": "x1", "axis": "X", "label": "X1", "value": 0.0005, "color": "#00FFFF", "line_style": "dashed", "visible": True, "source": "ch1"},
                {"id": "x2", "axis": "X", "label": "X2", "value": 0.0015, "color": "#00FFFF", "line_style": "solid", "visible": True, "source": "ch2"},
                {"id": "x3", "axis": "X", "label": "X3", "value": 0.0022, "color": "#FACC15", "line_style": "dotted", "visible": True, "source": "snap_2:out_sim"},
                {"id": "y1", "axis": "Y", "label": "Y1", "value": 1.0, "color": "#FF00FF", "line_style": "dashdot", "visible": True},
            ],
        }
        cinfo_w = next(w for w in tpl.widgets if w.widget_type == WidgetType.CURSOR_INFO)
        cinfo_w.binding["cursor_ids"] = ["x1", "x2", "x3", "y1"]
        cinfo_w.binding["deltas"] = [
            {"id": "d1", "cursor_a": "x1", "cursor_b": "x3"},
            {"id": "d2", "cursor_a": "x1", "cursor_b": "y1"},
        ]

        img = StudioRenderer().render(
            self.snap1,
            tpl,
            snapshots={"snap_1": self.snap1, "snap_2": self.snap2},
        )
        self.assertEqual(img.size, (tpl.canvas.width, tpl.canvas.height))


if __name__ == "__main__":
    unittest.main()
