"""
Data Transfer Objects (DTO) и контракт данных для Export Studio.

Данный модуль содержит абстракции и структуры данных, полностью отвязанные
от конкретных протоколов оборудования (Hantek, Pico, Rigol и др.) и графических библиотек.
Любое измерительное приложение формирует ExportDataSnapshot и передает его в Export Studio.
"""

from __future__ import annotations
import base64
from dataclasses import dataclass, field, asdict
from datetime import datetime
from enum import Enum
import io
import json
from typing import Any, Dict, List, Optional, Protocol, Union
import zlib

import numpy as np


class TraceType(str, Enum):
    """Тип графических данных / кривой."""
    TIME_DOMAIN = "TIME_DOMAIN"            # Осциллограмма V(t)
    FREQUENCY_DOMAIN = "FREQUENCY_DOMAIN"  # Спектр БПФ A(f) в В, дБВ, дБм
    BODE_MAG = "BODE_MAG"                  # АЧХ свип-развертки (дБ)
    BODE_PHASE = "BODE_PHASE"              # ФЧХ свип-развертки (град)
    XY_PARAMETRIC = "XY_PARAMETRIC"        # Лиссажу, ВАХ X-Y
    DIGITAL_BUS = "DIGITAL_BUS"            # Цифровая шина / логический анализатор


class CursorType(str, Enum):
    """Тип курсора."""
    X = "X"          # Вертикальная линия (время, частота)
    Y = "Y"          # Горизонтальная линия (напряжение, амплитуда)
    XY = "XY"        # Перекрестие (точка)
    PEAK = "PEAK"    # Автоматический маркер экстремума/гармоники


class MetricCategory(str, Enum):
    """Категория параметра сигнала."""
    VOLTAGE = "VOLTAGE"        # Vpp, Vrms, Vmax, Vmin, Vtop, Vbase, Offset
    TIME = "TIME"              # Period, RiseTime, FallTime, Width, DutyCycle
    FREQUENCY = "FREQUENCY"    # Frequency, PeakFreq, Bandwidth, RBW
    DISTORTION = "DISTORTION"  # THD, THD+N, 2nd..5th Harmonic
    NOISE = "NOISE"            # SNR, SINAD, ENOB, NoiseFloor
    POWER = "POWER"            # P_avg, P_peak, dBm
    SYSTEM = "SYSTEM"          # SampleRate, PointsCount, Timebase, Vdiv
    CUSTOM = "CUSTOM"          # Произвольные пользовательские метрики


@dataclass
class TraceData:
    """
    Универсальное представление одномерного или параметрического измерительного сигнала.
    """
    trace_id: str                                  # Уникальный ID ("ch1", "ch2", "fft_ch1", "bode_gain")
    name: str                                      # Название для легенды ("Канал 1", "FFT Спектр")
    trace_type: TraceType                          # Тип графика
    x_data: np.ndarray                             # Значения по оси X (секунды, Гц, Вольты)
    y_data: np.ndarray                             # Значения по оси Y (Вольты, дБВ, градусы)
    x_unit: str = "s"                              # Единица измерения оси X ("s", "Hz", "V", "deg")
    y_unit: str = "V"                              # Единица измерения оси Y ("V", "dBV", "dB", "deg")
    x_label: str = "Время"                         # Подпись оси X
    y_label: str = "Напряжение"                    # Подпись оси Y
    color: str = "#FFD700"                         # Цвет кривой в HEX формате
    line_width: float = 1.5                        # Толщина линии
    line_style: str = "-"                          # Стиль линии ("-", "--", ":", "-.")
    scale_x: Optional[float] = None                # Масштаб X на деление (например, s/div)
    scale_y: Optional[float] = None                # Масштаб Y на деление (например, V/div)
    offset_x: float = 0.0                          # Смещение нуля по X
    offset_y: float = 0.0                          # Смещение нуля по Y
    metadata: Dict[str, Any] = field(default_factory=dict) # Дополнительные данные (аттенюатор, связь входа и т.д.)

    @property
    def points_count(self) -> int:
        return len(self.y_data)

    def to_dict(self, compress_arrays: bool = True) -> Dict[str, Any]:
        """Сериализация кривой в словарь."""
        data = {
            "trace_id": self.trace_id,
            "name": self.name,
            "trace_type": self.trace_type.value,
            "x_unit": self.x_unit,
            "y_unit": self.y_unit,
            "x_label": self.x_label,
            "y_label": self.y_label,
            "color": self.color,
            "line_width": self.line_width,
            "line_style": self.line_style,
            "scale_x": self.scale_x,
            "scale_y": self.scale_y,
            "offset_x": self.offset_x,
            "offset_y": self.offset_y,
            "metadata": self.metadata,
        }

        if compress_arrays:
            # Сжатие numpy массивов в base64 zlib для компактного хранения
            x_bytes = zlib.compress(np.ascontiguousarray(self.x_data, dtype=np.float32).tobytes())
            y_bytes = zlib.compress(np.ascontiguousarray(self.y_data, dtype=np.float32).tobytes())
            data["x_data_b64"] = base64.b64encode(x_bytes).decode("ascii")
            data["y_data_b64"] = base64.b64encode(y_bytes).decode("ascii")
            data["points_count"] = len(self.y_data)
        else:
            data["x_data"] = self.x_data.tolist()
            data["y_data"] = self.y_data.tolist()

        return data

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> TraceData:
        """Десериализация кривой из словаря."""
        if "x_data_b64" in d and "y_data_b64" in d:
            x_raw = zlib.decompress(base64.b64decode(d["x_data_b64"]))
            y_raw = zlib.decompress(base64.b64decode(d["y_data_b64"]))
            x_arr = np.frombuffer(x_raw, dtype=np.float32)
            y_arr = np.frombuffer(y_raw, dtype=np.float32)
        else:
            x_arr = np.array(d.get("x_data", []), dtype=np.float32)
            y_arr = np.array(d.get("y_data", []), dtype=np.float32)

        return cls(
            trace_id=d["trace_id"],
            name=d.get("name", d["trace_id"]),
            trace_type=TraceType(d.get("trace_type", TraceType.TIME_DOMAIN.value)),
            x_data=x_arr,
            y_data=y_arr,
            x_unit=d.get("x_unit", "s"),
            y_unit=d.get("y_unit", "V"),
            x_label=d.get("x_label", "X"),
            y_label=d.get("y_label", "Y"),
            color=d.get("color", "#FFD700"),
            line_width=float(d.get("line_width", 1.5)),
            line_style=d.get("line_style", "-"),
            scale_x=d.get("scale_x"),
            scale_y=d.get("scale_y"),
            offset_x=float(d.get("offset_x", 0.0)),
            offset_y=float(d.get("offset_y", 0.0)),
            metadata=d.get("metadata", {}),
        )


@dataclass
class CursorItem:
    """
    Индивидуальный курсор или маркер на графике.
    """
    cursor_id: str                                 # "x1", "x2", "y1", "y2", "delta_x", "peak_1"
    cursor_type: CursorType                        # X, Y, XY или PEAK
    value: float                                   # Координата на оси (время в с, частота в Гц или напряжение в В)
    label: str = ""                                # Отображаемый текст ("X1 = 1.25 мкс", "ΔU = 320 мВ")
    color: str = "#00FFFF"                         # Цвет линии курсора
    line_style: str = "--"                         # Стиль линии ("--", ":", "-")
    line_width: float = 1.0                        # Толщина линии
    visible: bool = True                           # Флаг видимости
    associated_trace_id: Optional[str] = None      # Привязка к конкретной осциллограмме

    def to_dict(self) -> Dict[str, Any]:
        return {
            "cursor_id": self.cursor_id,
            "cursor_type": self.cursor_type.value,
            "value": self.value,
            "label": self.label,
            "color": self.color,
            "line_style": self.line_style,
            "line_width": self.line_width,
            "visible": self.visible,
            "associated_trace_id": self.associated_trace_id,
        }

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> CursorItem:
        return cls(
            cursor_id=d["cursor_id"],
            cursor_type=CursorType(d["cursor_type"]),
            value=float(d["value"]),
            label=d.get("label", ""),
            color=d.get("color", "#00FFFF"),
            line_style=d.get("line_style", "--"),
            line_width=float(d.get("line_width", 1.0)),
            visible=d.get("visible", True),
            associated_trace_id=d.get("associated_trace_id"),
        )


@dataclass
class MetricItem:
    """
    Характеристика или измерение сигнала (например, Vpp, Freq, THD).
    """
    key: str                                       # Системный ключ ("vpp", "freq", "thd", "snr")
    title: str                                     # Человекочитаемое название ("Размах Vpp", "Частота", "КНИ")
    value: Union[float, int, str]                  # Числовое значение
    unit: str = ""                                 # Единица измерения ("В", "Гц", "%", "дБ", "с")
    formatted_value: str = ""                      # Форматированная строка ("1.42 В", "10.00 кГц")
    category: MetricCategory = MetricCategory.VOLTAGE # Категория
    channel_or_source: str = "CH1"                 # Источник ("CH1", "CH2", "FFT", "SYS")
    status: str = "NORMAL"                         # "NORMAL", "PASS", "FAIL", "WARNING"

    def __post_init__(self):
        if not self.formatted_value:
            if isinstance(self.value, (float, int)):
                self.formatted_value = f"{self.value:.4g} {self.unit}".strip()
            else:
                self.formatted_value = f"{self.value} {self.unit}".strip()

    def to_dict(self) -> Dict[str, Any]:
        return {
            "key": self.key,
            "title": self.title,
            "value": self.value,
            "unit": self.unit,
            "formatted_value": self.formatted_value,
            "category": self.category.value,
            "channel_or_source": self.channel_or_source,
            "status": self.status,
        }

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> MetricItem:
        return cls(
            key=d["key"],
            title=d.get("title", d["key"]),
            value=d["value"],
            unit=d.get("unit", ""),
            formatted_value=d.get("formatted_value", ""),
            category=MetricCategory(d.get("category", MetricCategory.VOLTAGE.value)),
            channel_or_source=d.get("channel_or_source", "CH1"),
            status=d.get("status", "NORMAL"),
        )


@dataclass
class DeviceMetadata:
    """
    Паспортные данные измерительного устройства.
    """
    vendor: str = "Generic"                        # Производитель ("Hantek", "PicoScope", "Rigol")
    model: str = "Virtual Scope"                   # Модель ("DSO2D10", "DSO2C10")
    serial: str = "N/A"                            # Серийный номер
    firmware: str = "N/A"                          # Версия прошивки
    channels: int = 2                              # Количество каналов
    bandwidth_hz: Optional[float] = None           # Полоса пропускания в Гц
    max_sample_rate: Optional[float] = None        # Максимальная частота дискретизации в Гц
    custom_props: Dict[str, str] = field(default_factory=dict) # Дополнительные свойства стенда

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> DeviceMetadata:
        return cls(**d)


@dataclass
class SessionMetadata:
    """
    Метаданные сессии измерений и протокола испытаний.
    """
    title: str = "Отчет об измерении"              # Название протокола / отчета
    timestamp: str = field(default_factory=lambda: datetime.now().isoformat(sep=" ", timespec="seconds"))
    operator: str = ""                             # Имя инженера / оператора
    dut_name: str = ""                             # Объект испытаний (Device Under Test)
    dut_serial: str = ""                           # Серийный номер испытуемого изделия
    notes: str = ""                                # Заметки и комментарии инженера
    tags: List[str] = field(default_factory=list)  # Теги ("Lab", "Sine 1kHz", "Pass")

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> SessionMetadata:
        return cls(**d)


@dataclass
class ExportDataSnapshot:
    """
    Главный универсальный контейнер измерений (Snapshot DTO).
    Содержит снимок всех данных прибора на момент вызова мастера экспорта.
    """
    device: DeviceMetadata = field(default_factory=DeviceMetadata)
    session: SessionMetadata = field(default_factory=SessionMetadata)
    traces: Dict[str, TraceData] = field(default_factory=dict)
    cursors: Dict[str, CursorItem] = field(default_factory=dict)
    metrics: Dict[str, MetricItem] = field(default_factory=dict)
    images: Dict[str, str] = field(default_factory=dict) # key -> base64 PNG/JPEG или относительный путь

    def add_trace(self, trace: TraceData) -> ExportDataSnapshot:
        """Добавить график в снимок."""
        self.traces[trace.trace_id] = trace
        return self

    def add_cursor(self, cursor: CursorItem) -> ExportDataSnapshot:
        """Добавить курсор в снимок."""
        self.cursors[cursor.cursor_id] = cursor
        return self

    def add_metric(self, metric: MetricItem) -> ExportDataSnapshot:
        """Добавить метрику в снимок."""
        self.metrics[metric.key] = metric
        return self

    def add_image(self, image_id: str, image_bytes_or_b64: Union[bytes, str]) -> ExportDataSnapshot:
        """Добавить встроенное изображение (логотип, схема DUT, фото)."""
        if isinstance(image_bytes_or_b64, bytes):
            b64_str = base64.b64encode(image_bytes_or_b64).decode("ascii")
            self.images[image_id] = f"data:image/png;base64,{b64_str}"
        else:
            self.images[image_id] = image_bytes_or_b64
        return self

    def get_variables_dict(self) -> Dict[str, str]:
        """
        Формирует словарь переменных для автоподстановки в текстовых виджетах.
        Поддерживает форматы:
          {device.model}, {device.vendor}, {device.serial}
          {session.title}, {session.date}, {session.operator}, {session.dut}
          {metric.vpp}, {metric.freq}, {metric.thd} и т.д.
        """
        vars_map: Dict[str, str] = {
            "date": self.session.timestamp.split(" ")[0] if " " in self.session.timestamp else self.session.timestamp,
            "time": self.session.timestamp.split(" ")[1] if " " in self.session.timestamp else "",
            "timestamp": self.session.timestamp,
            "session.title": self.session.title,
            "session.operator": self.session.operator,
            "session.dut": self.session.dut_name,
            "session.notes": self.session.notes,
            "device.vendor": self.device.vendor,
            "device.model": self.device.model,
            "device.serial": self.device.serial,
            "device.firmware": self.device.firmware,
        }

        # Добавляем все метрики
        for k, m in self.metrics.items():
            vars_map[f"metric.{k}"] = m.formatted_value
            vars_map[f"metric.{k}.value"] = str(m.value)
            vars_map[f"metric.{k}.unit"] = m.unit

        # Добавляем инфо по графикам (размах, отсчеты)
        for t_id, trace in self.traces.items():
            vars_map[f"trace.{t_id}.points"] = str(trace.points_count)
            vars_map[f"trace.{t_id}.name"] = trace.name
            if trace.scale_x is not None:
                vars_map[f"trace.{t_id}.scale_x"] = str(trace.scale_x)
            if trace.scale_y is not None:
                vars_map[f"trace.{t_id}.scale_y"] = str(trace.scale_y)

        return vars_map

    def to_dict(self, compress_arrays: bool = True) -> Dict[str, Any]:
        """Сериализует полный снимок в JSON-совместимый словарь."""
        return {
            "version": "1.0",
            "device": self.device.to_dict(),
            "session": self.session.to_dict(),
            "traces": {k: t.to_dict(compress_arrays=compress_arrays) for k, t in self.traces.items()},
            "cursors": {k: c.to_dict() for k, c in self.cursors.items()},
            "metrics": {k: m.to_dict() for k, m in self.metrics.items()},
            "images": self.images,
        }

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> ExportDataSnapshot:
        """Восстанавливает снимок из словаря."""
        snapshot = cls(
            device=DeviceMetadata.from_dict(d.get("device", {})),
            session=SessionMetadata.from_dict(d.get("session", {})),
            images=d.get("images", {}),
        )

        for k, t_dict in d.get("traces", {}).items():
            snapshot.traces[k] = TraceData.from_dict(t_dict)

        for k, c_dict in d.get("cursors", {}).items():
            snapshot.cursors[k] = CursorItem.from_dict(c_dict)

        for k, m_dict in d.get("metrics", {}).items():
            snapshot.metrics[k] = MetricItem.from_dict(m_dict)

        return snapshot

    def to_json(self, indent: Optional[int] = None) -> str:
        """Сохранение снимка в строку JSON."""
        return json.dumps(self.to_dict(compress_arrays=True), indent=indent, ensure_ascii=False)

    @classmethod
    def from_json(cls, json_str: str) -> ExportDataSnapshot:
        """Загрузка снимка из строки JSON."""
        d = json.loads(json_str)
        return cls.from_dict(d)


class ExportDataProvider(Protocol):
    """
    Протокол, реализуемый любым измерительным приложением или драйвером,
    который хочет предоставлять данные в Master Export Studio.
    """
    def capture_export_snapshot(self) -> ExportDataSnapshot:
        """Возвращает актуальный снимок состояния измерений."""
        ...
