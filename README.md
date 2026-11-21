# 🎨 Export Studio

> **Независимый визуальный мастер компоновки, оформления и экспорта отчетов измерительных приборов и осциллограмм.**

[![Python](https://img.shields.io/badge/Python-3.10%2B-blue.svg)](https://www.python.org/)
[![GUI](https://img.shields.io/badge/GUI-CustomTkinter-blueviolet.svg)](https://github.com/TomSchimansky/CustomTkinter)
[![Renderer](https://img.shields.io/badge/Engine-Pillow%20%7C%20Matplotlib-orange.svg)](https://matplotlib.org/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)]()

---

## 🌟 Основные возможности

* **Интерактивный WYSIWYG-редактор:** Свободное перемещение (Drag & Drop) и изменение размеров блоков с частотой 60+ FPS благодаря легковесному векторному оверлею.
* **Богатый набор виджетов:**
  * 📈 **Графики (Plot):** Векторные осциллограммы, БПФ-спектры, АЧХ/ФЧХ, настраиваемые сетки, легенды, курсоры и логарифмические шкалы.
  * 📝 **Текст (Text):** Динамические подстановки переменных (`{device.model}`, `{date}`, `{metric.vpp}`, `{session.operator}`).
  * 🧮 **Формулы LaTeX (Math):** Рендеринг математических выражений радиоэлектроники (КНИ/THD, СКЗ/RMS, ОСШ/SNR, формулы Томсона).
  * 📊 **Таблицы параметров (Metrics Table):** Автоматическая сводная таблица измеренных характеристик сигнала с единицами СИ.
  * 📏 **Курсорные панели (Cursor Info):** Вычисление интервалов $\Delta X$, частоты $1/\Delta X$, разности напряжений $\Delta Y$.
  * 🖼 **Изображения и схемы (Image):** Вставка логотипов, фото исследуемого устройства (DUT) или принципиальных схем.
* **Цветовые темы и ГОСТ:**
  * 🌑 **Dark:** Фирменная тёмная тема цифрового осциллографа.
  * ☀️ **Light:** Светлая тема для презентаций и отчетов.
  * 📄 **Print B&W (ГОСТ):** Контрастная монохромная схема для прямой печати на принтере по стандартам ЕСКД.
  * 📐 **Blueprint:** Инженерный чертёжный синий стиль.
* **Мгновенный экспорт:**
  * Сохранение в файлы **PNG** высокого разрешения, **JPEG**, **PDF**.
  * **Копирование в буфер обмена Windows** в один клик (мгновенная вставка `Ctrl+V` в Telegram, Word, документацию).
* **Управление и история:**
  * Полный стек отмены и повтора действий (`Ctrl+Z`, `Ctrl+Y`).
  * Точное позиционирование клавишами стрелок с привязкой к сетке (Snap-to-Grid).
  * Удаление активного виджета клавишей `Delete`.
  * Сохранение и загрузка шаблонов разметки в формате JSON.

---

## 🚀 Установка и запуск

### 1. Клонирование и настройка окружения
```bash
git clone <url-репозитория>
cd export_studio

# Создание виртуального окружения
python -m venv .venv

# Активация окружения (Windows PowerShell)
.\.venv\Scripts\Activate.ps1

# Установка зависимостей
pip install -r requirements.txt
```

### 2. Автономный запуск студии
Для запуска редактора с демонстрационным набором данных:
```bash
python -m export_studio
```

---

## 🔌 Интеграция в сторонние проекты

Модуль спроектирован полностью независимым от конкретного типа измерительного прибора. Для интеграции в ваше приложение (осциллограф, анализатор, стенд) достаточно собрать снимок данных `ExportDataSnapshot` и вызвать функцию `open_export_studio`:

```python
import numpy as np
from export_studio import (
    open_export_studio,
    ExportDataSnapshot,
    TraceData,
    TraceType,
    MetricItem,
    DeviceMetadata,
    SessionMetadata
)

# 1. Формируем снимок измерений
snapshot = ExportDataSnapshot(
    device=DeviceMetadata(vendor="Hantek", model="DSO2D10", firmware="3.2.14"),
    session=SessionMetadata(title="Тест усилителя", operator="Инженер")
)

# 2. Добавляем форму сигнала
t = np.linspace(0, 0.002, 1000)
v = 2.5 * np.sin(2 * np.pi * 1000 * t)
snapshot.add_trace(TraceData(
    trace_id="ch1",
    name="Канал 1",
    trace_type=TraceType.TIME_DOMAIN,
    x_data=t,
    y_data=v,
    x_unit="с",
    y_unit="В"
))

# 3. Добавляем измеренные параметры
snapshot.add_metric(MetricItem(key="vpp", title="Размах Vpp", formatted_value="5.00 В"))
snapshot.add_metric(MetricItem(key="freq", title="Частота", formatted_value="1.00 кГц"))

# 4. Открываем окно мастера
studio_window = open_export_studio(snapshot=snapshot, parent=root_window)
```

Также рендерер может работать в **headless-режиме** (без графического интерфейса) для автоматической генерации отчетов в консольных скриптах или CI/CD:
```python
from export_studio import StudioRenderer, get_preset

renderer = StudioRenderer()
template = get_preset("gost_print")
renderer.export_to_file(snapshot, template, "report.pdf", format="pdf")
```

---

## ⌨️ Горячие клавиши

| Сочетание клавиш | Действие |
| :--- | :--- |
| **`Delete`** | Удалить активный виджет (блокируется при вводе текста) |
| **`Ctrl + Z`** | Отменить последнее действие (Undo) |
| **`Ctrl + Y`** / **`Ctrl + Shift + Z`** | Повторить отмененное действие (Redo) |
| **`↑` `↓` `←` `→`** | Сдвинуть активный виджет на шаг сетки |
| **`Shift + ↑ / ↓ / ← / →`** | Сдвинуть активный виджет на учетверенный шаг |

---

## 🧪 Тестирование

Запуск полного набора модульных тестов:
```bash
python -m unittest discover tests -v
```

---

## 📂 Структура проекта

```
export_studio/
├── .agents/                    # Инструкции и контекст для AI-агентов
├── .gitignore                  # Исключения версионного контроля
├── AGENTS.md                   # Точка входа для AI-ассистентов
├── README.md                   # Документация проекта
├── requirements.txt            # Список зависимостей
├── export_studio/              # Исходный код пакета
│   ├── dto.py                  # DTO-модели измерительного снимка
│   ├── template_schema.py      # Схема JSON-шаблонов компоновки
│   ├── __main__.py             # Точка входа автономного запуска
│   ├── engine/                 # Движок рендеринга и стили
│   │   ├── renderer.py         # Headless StudioRenderer (Pillow + Matplotlib)
│   │   ├── presets.py          # Готовые шаблоны оформления
│   │   ├── themes.py           # Палитры оформления
│   │   └── formatters.py       # Инженерное форматирование чисел в СИ
│   └── gui/                    # Графический интерфейс
│       └── editor_window.py    # Главное окно редактора (CustomTkinter)
└── tests/                      # Модульные тесты unittest
```
