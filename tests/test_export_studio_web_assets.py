"""
Тесты структуры веб-ассетов Export Studio, синтаксиса JS-модулей и чистых утилит si-math.js.
"""

import os
import re
import shutil
import subprocess
import unittest


class TestExportStudioWebAssets(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
        cls.web_dir = os.path.join(cls.repo_root, "export_studio", "web")
        cls.index_path = os.path.join(cls.web_dir, "index.html")
        cls.static_dir = os.path.join(cls.web_dir, "static")

    def test_all_script_tags_exist_and_no_es_modules(self):
        """Проверка, что все <script src> в index.html существуют и не используют type='module'."""
        with open(self.index_path, "r", encoding="utf-8") as f:
            html = f.read()

        self.assertNotIn('type="module"', html, "ES Modules заблокированы по file:// в pywebview")
        self.assertNotIn("type='module'", html, "ES Modules заблокированы по file:// в pywebview")

        scripts = re.findall(r'<script\s+[^>]*src=["\']([^"\']+)["\']', html)
        self.assertGreater(len(scripts), 3)

        for src in scripts:
            rel_path = src.split("?", 1)[0]
            full_path = os.path.join(self.web_dir, rel_path.replace("/", os.sep))
            self.assertTrue(os.path.exists(full_path), f"Не найден скрипт из index.html: {full_path}")

    def test_js_modules_syntax_with_node(self):
        """Проверка синтаксиса всех неминифицированных JS-файлов через node --check."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        js_files = []
        for root, _, files in os.walk(self.static_dir):
            for name in files:
                if name.endswith(".js") and not name.endswith(".min.js"):
                    js_files.append(os.path.join(root, name))

        self.assertGreaterEqual(len(js_files), 10)
        for js_path in js_files:
            res = subprocess.run([node_bin, "--check", js_path], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, f"Синтаксическая ошибка в {js_path}: {res.stderr}")

    def test_si_math_utils_with_node(self):
        """Unit-тесты для чистых функций из static/js/utils/si-math.js."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        si_math_path = os.path.join(self.static_dir, "js", "utils", "si-math.js").replace("\\", "/")
        js_test = f"""
const assert = require('node:assert/strict');
const u = require({si_math_path!r});

// parseSIValue: стандартные СИ, запятые и опечатки раскладки
assert.equal(u.parseSIValue('1,5мс'), 0.0015);
assert.equal(u.parseSIValue('1.5ms'), 0.0015);
assert.equal(u.parseSIValue('1.5ь'), 0.0015);
assert.equal(u.parseSIValue('500мкс'), 0.0005);
assert.equal(u.parseSIValue('10к'), 10000);
assert.equal(u.parseSIValue('10r'), 10000);
assert.equal(u.parseSIValue('2М'), 2000000);
assert.equal(u.parseSIValue('1г'), 1e9);

// formatSi
assert.equal(u.formatSi(0.0015, 'с', 2), '1.50 мс');
assert.equal(u.formatSi(2500, 'Гц', 1), '2.5 кГц');

// calculateAutoYLimits
const lim = u.calculateAutoYLimits(-2, 2);
assert.ok(lim.ymin <= -2.2 && lim.ymax >= 2.2 && lim.step > 0);

// getTraceYAtX (линейная интерполяция)
const tr = {{ x_data: [0, 1, 2], y_data: [0, 10, 20] }};
assert.equal(u.getTraceYAtX(tr, 0.5), 5);
assert.equal(u.getTraceYAtX(tr, -1), 0);
assert.equal(u.getTraceYAtX(tr, 5), 20);

// replacePlaceholders
const txt = u.replacePlaceholders('Прибор: {{device.model}}', {{ variables: {{ 'device.model': 'DSO2D10' }} }});
assert.equal(txt, 'Прибор: DSO2D10');
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест упал:\n{res.stderr}")

    def test_commands_registry_with_node(self):
        """Unit-тесты для реестра команд static/js/core/commands.js."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        cmd_path = os.path.join(self.static_dir, "js", "core", "commands.js").replace("\\", "/")
        js_test = f"""
const assert = require('node:assert/strict');
const cmds = require({cmd_path!r});

let ran = 0;
let notified = 0;
const unsub = cmds.subscribe(() => {{ notified += 1; }});

cmds.register({{
  id: 'test.action',
  label: 'Тест',
  group: 'test',
  isEnabled: () => ran === 0,
  run: () => {{ ran += 1; }}
}});

assert.equal(cmds.get('test.action').label, 'Тест');
assert.equal(cmds.execute('test.action'), true);
assert.equal(ran, 1);
assert.equal(notified, 1);
// Повторный вызов заблокирован через isEnabled
assert.equal(cmds.execute('test.action'), false);
assert.equal(ran, 1);
unsub();
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест commands.js упал:\n{res.stderr}")

    def test_bridge_ui_layout_persistence(self):
        """Проверка сохранения и загрузки раскладки IDE-интерфейса через StudioBridgeApi."""
        import tempfile
        from export_studio.gui.bridge import StudioBridgeApi

        with tempfile.TemporaryDirectory() as tmpdir:
            layout_file = os.path.join(tmpdir, "ui_layout.json")
            bridge = StudioBridgeApi(ui_layout_path=layout_file)

            initial = bridge.get_ui_layout()
            self.assertTrue(initial["success"])
            self.assertIsNone(initial["layout"])

            sample_layout = {
                "docks": {"left": {"open": True, "activePanel": "layers", "size": 280}},
                "toolbar": {"hiddenGroups": ["align"], "groupPositions": {"presets": {"row": 0, "x": 8}}},
                "uiState": {"theme": "light", "showGrid": False, "gridSnap": True, "gridSize": 25},
            }
            saved = bridge.save_ui_layout(sample_layout)
            self.assertTrue(saved["success"])
            self.assertTrue(os.path.exists(layout_file))

            # Частичное сохранение геометрии окна не должно затирать docks/toolbar/uiState
            bridge.save_ui_layout({"window": {"width": 1600, "height": 900, "x": 50, "y": 40}})

            loaded = bridge.get_ui_layout()
            self.assertTrue(loaded["success"])
            self.assertEqual(loaded["layout"]["docks"], sample_layout["docks"])
            self.assertEqual(loaded["layout"]["uiState"], sample_layout["uiState"])
            self.assertEqual(loaded["layout"]["window"]["width"], 1600)

    def test_widget_config_group_id_roundtrip(self):
        """Проверка сохранения и восстановления group_id в WidgetConfig."""
        from export_studio.template_schema import WidgetConfig, WidgetType

        cfg = WidgetConfig(
            widget_id="w1",
            widget_type=WidgetType.TEXT,
            rect=(10, 20, 200, 50),
            group_id="grp_test_1",
        )
        d = cfg.to_dict()
        self.assertEqual(d["group_id"], "grp_test_1")
        restored = WidgetConfig.from_dict(d)
        self.assertEqual(restored.group_id, "grp_test_1")

    def test_toolbar_rows_and_x_collisions_with_node(self):
        """Unit-тесты нормализации дискретных рядов Y и разрешения коллизий по X в toolbar.js."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        tb_path = os.path.join(self.static_dir, "js", "ui", "toolbar.js").replace("\\", "/")
        js_test = f"""
const assert = require('node:assert/strict');
const tb = require({tb_path!r});

// 1. Схлопывание пустых рядов при сохранении порядка
const norm = tb.normalizeRows({{
  a: {{ row: 0, x: 10 }},
  b: {{ row: 3, x: 50 }},
  c: {{ row: 2, x: 20 }},
}}, ['a', 'b']);
assert.equal(norm.a.row, 0);
assert.equal(norm.b.row, 1);

// 2. Разрешение наложений по оси X внутри ряда
const resolved = tb.resolveRowCollisions([
  {{ id: 'g1', x: 10, width: 100 }},
  {{ id: 'g2', x: 60, width: 80 }},
], 'g1', 800);
assert.equal(resolved.g1, 10);
assert.ok(resolved.g2 >= 118); // 10 + 100 + 8 (GROUP_GAP)
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест toolbar.js упал:\n{res.stderr}")

    def test_group_selection_manager_with_node(self):
        """Unit-тесты анализа и пересечения параметров в static/js/ui/group-selection.js."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        gs_path = os.path.join(self.static_dir, "js", "ui", "group-selection.js").replace("\\", "/")
        js_test = f"""
const assert = require('node:assert/strict');
const gs = require({gs_path!r});

// 1. commonValue / commonBool / commonArrayMembership
assert.equal(gs.commonValue([{{ v: 10 }}, {{ v: 10 }}], x => x.v), 10);
assert.equal(gs.commonValue([{{ v: 10 }}, {{ v: 20 }}], x => x.v), '*');

assert.deepEqual(gs.commonBool([{{ b: true }}, {{ b: true }}], x => x.b), {{ value: true, mixed: false }});
assert.deepEqual(gs.commonBool([{{ b: true }}, {{ b: false }}], x => x.b), {{ value: false, mixed: true }});

assert.deepEqual(
  gs.commonArrayMembership([{{ a: ['ch1', 'ch2'] }}, {{ a: ['ch1'] }}], x => x.a, 'ch1'),
  {{ checked: true, indeterminate: false }}
);
assert.deepEqual(
  gs.commonArrayMembership([{{ a: ['ch1', 'ch2'] }}, {{ a: ['ch1'] }}], x => x.a, 'ch2'),
  {{ checked: false, indeterminate: true }}
);
assert.deepEqual(
  gs.commonArrayMembership([{{ a: ['ch1'] }}, {{ a: ['ch2'] }}], x => x.a, 'ch3'),
  {{ checked: false, indeterminate: false }}
);

// 2. Однотипное выделение (2 графика) -> isSingleType = true, все параметры графика
const twoPlots = gs.getSelectionSummary([
  {{ widgetType: 'plot' }},
  {{ widgetType: 'plot' }},
]);
assert.equal(twoPlots.isSingleType, true);
assert.equal(twoPlots.commonType, 'plot');
assert.deepEqual(twoPlots.sharedCapabilities, ['font_size', 'title_font_size', 'font_family']);

// 3. Разнотипное выделение (plot + text) -> пересечение: font_size и font_family
const plotAndText = gs.getSelectionSummary([
  {{ widgetType: 'plot' }},
  {{ widgetType: 'text' }},
]);
assert.equal(plotAndText.isSingleType, false);
assert.equal(plotAndText.commonType, null);
assert.deepEqual(plotAndText.sharedCapabilities, ['font_size', 'font_family']);

// 4. Разнотипное выделение (text + math) -> пересечение: font_size и color
const textAndMath = gs.getSelectionSummary([
  {{ widgetType: 'text' }},
  {{ widgetType: 'math' }},
]);
assert.deepEqual(textAndMath.sharedCapabilities, ['font_size', 'color']);

// 5. Чтение/запись общих параметров (font_size для plot и text)
const plotMock = {{ widgetType: 'plot', widgetConfig: {{ style: {{ axis_font_size: 16 }} }} }};
const textMock = {{ widgetType: 'text', widgetConfig: {{ style: {{ font_size: 16 }} }}, set(k, v) {{ this[k] = v; }} }};
assert.equal(gs.getSharedFontSize(plotMock), 16);
assert.equal(gs.getSharedFontSize(textMock), 16);
assert.equal(gs.setSharedFontSize(plotMock, 20), 'rebuild');
assert.equal(gs.setSharedFontSize(textMock, 20), 'direct');
assert.equal(plotMock.widgetConfig.style.axis_font_size, 20);
assert.equal(textMock.widgetConfig.style.font_size, 20);
assert.equal(textMock.fontSize, 20);
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест group-selection.js упал:\n{res.stderr}")


if __name__ == "__main__":
    unittest.main()
