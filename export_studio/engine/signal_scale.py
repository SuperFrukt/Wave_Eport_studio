"""
Модуль масштабирования и преобразования физических величин (Signal Scale) для Export Studio.

Концентрирует алгоритмы автоматического выбора пределов осей, округления шага сетки
и единый фасад над парсером/форматтерами СИ-величин.
"""

from __future__ import annotations
import math
from typing import Optional, Tuple, Union

import numpy as np

from export_studio.engine.formatters import (
    format_freq_si,
    format_time_si,
    format_voltage_si,
    parse_si_value,
)


def calculate_auto_y_limits(
    min_val: float,
    max_val: float,
    margin_percent: float = 0.10,
    target_divs: int = 6,
) -> Tuple[float, float, float]:
    """
    Автоматический расчет шкалы оси Y виджета графика:
    - Запас на 10% (margin_percent) больше максимального и минимального значения;
    - Округление пределов кратно круглому числу, чтобы шаг на графике был целым и круглым.

    Возвращает:
        (ymin, ymax, step)
    """
    min_val = float(min_val)
    max_val = float(max_val)

    if not np.isfinite(min_val) or not np.isfinite(max_val):
        return -1.0, 1.0, 1.0

    if min_val > max_val:
        min_val, max_val = max_val, min_val

    if min_val == max_val:
        if min_val == 0.0:
            return -1.0, 1.0, 1.0
        delta = abs(min_val) * 0.2
        min_val -= delta
        max_val += delta

    span = max_val - min_val

    # 1. Запас 10% от пиков / диапазона
    if min_val < 0.0 and max_val > 0.0:
        peak = max(abs(min_val), abs(max_val))
        target_max = peak * (1.0 + margin_percent)
        target_min = -peak * (1.0 + margin_percent)
    else:
        target_max = max_val + span * margin_percent
        target_min = min_val - span * margin_percent
        if min_val == 0.0:
            target_min = 0.0

    target_span = target_max - target_min
    if target_span <= 0.0:
        target_span = 1.0

    # 2. Выбор круглого шага (1, 2, 5 * 10^k)
    raw_step = target_span / float(target_divs)
    k = math.floor(math.log10(raw_step))
    unit = 10.0 ** k
    fraction = raw_step / unit

    if fraction <= 1.2:
        step = 1.0 * unit
    elif fraction <= 2.5:
        step = 2.0 * unit
    elif fraction <= 6.0:
        step = 5.0 * unit
    else:
        step = 10.0 * unit

    # Если диапазон >= 2, шаг строго делаем целым числом (1, 2, 5, 10, ...)
    if target_span >= 2.0 and step < 1.0:
        step = 1.0
    if step >= 1.0:
        step = float(round(step))

    # 3. Привязка пределов кратно шагу сетки
    ymin = math.floor(target_min / step) * step
    ymax = math.ceil(target_max / step) * step

    if step >= 1.0:
        ymin = float(round(ymin))
        ymax = float(round(ymax))
        step = float(round(step))
    else:
        dec_places = max(0, -k + 2)
        ymin = round(ymin, dec_places)
        ymax = round(ymax, dec_places)
        step = round(step, dec_places)

    if ymin == ymax:
        ymax += step
        ymin -= step

    return ymin, ymax, step


def parse_si(value: Union[str, float, int, None]) -> Optional[float]:
    """Единая точка разбора инженерных величин с СИ-приставками."""
    return parse_si_value(value)


__all__ = [
    "calculate_auto_y_limits",
    "parse_si",
    "parse_si_value",
    "format_time_si",
    "format_freq_si",
    "format_voltage_si",
]
