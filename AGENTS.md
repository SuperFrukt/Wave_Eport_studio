# Export Studio — Инструкции для AI-агентов

Добро пожаловать в проект **Export Studio**!

Подробное описание архитектуры, схемы данных и ключевых инженерных решений находится в:
👉 **[`.agents/PROJECT_CONTEXT.md`](.agents/PROJECT_CONTEXT.md)**
👉 **[`.agents/rules/agent_rules.md`](.agents/rules/agent_rules.md)**

---

## ⚡ Экспресс-сводка для новых сессий

### 1. Архитектурная иерархия
* [`export_studio/__main__.py`](export_studio/__main__.py): Точка входа для автономного запуска студии (`python -m export_studio`).
* [`export_studio/dto.py`](export_studio/dto.py): Слой DTO (чистые структуры данных `ExportDataSnapshot`, `TraceData`, `CursorItem`, `MetricItem`, `DeviceMetadata`, `SessionMetadata`). Полная изоляция от GUI и железа.
* [`export_studio/template_schema.py`](export_studio/template_schema.py): Декларативная схема шаблонов оформления (`LayoutTemplate`, `WidgetConfig`, `CanvasConfig`, `WidgetType`, `ThemeMode`), сериализуемых в JSON.
* [`export_studio/engine/renderer.py`](export_studio/engine/renderer.py): Headless-движок рендеринга `StudioRenderer` (Pillow + Matplotlib Agg + Mathtext + экспорт в PNG/JPEG/PDF и буфер обмена Windows).
* [`export_studio/engine/themes.py`](export_studio/engine/themes.py) & [`export_studio/engine/presets.py`](export_studio/engine/presets.py): Цветовые темы (Dark, Light, Print B&W, Blueprint) и базовые пресеты шаблонов.
* [`export_studio/gui/editor_window.py`](export_studio/gui/editor_window.py): Интерактивный визуальный редактор на `CustomTkinter` и `tk.Canvas` (Drag & Drop, 60+ FPS векторный оверлей, Undo/Redo, привязка к сетке, боковая панель свойств).
* [`tests/`](tests/): Набор модульных тестов `unittest` (всегда держим в 100% рабочем состоянии).

### 2. Главные правила работы
1. **НЕ ДЕЛАТЬ КОММИТЫ БЕЗ ЯВНОГО УКАЗАНИЯ:** Любые `git commit` выполняются только по прямому запросу пользователя.
2. **КОММИТЫ СТРОГО НА РУССКОМ:** Все сообщения коммитов оформлять исключительно на русском языке (допускаются префиксы вида `feat:`, `fix:`, `refactor:` с русским описанием).
3. **ВИРТУАЛЬНОЕ ОКРУЖЕНИЕ:** Запуск Python строго через:
   `& "D:/_study/проект/export_studio/.venv/Scripts/python.exe"`
4. **ТЕСТИРОВАНИЕ:** Перед завершением любой задачи проверять:
   `& "D:/_study/проект/export_studio/.venv/Scripts/python.exe" -m unittest discover tests -v`
