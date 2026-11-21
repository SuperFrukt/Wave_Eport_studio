"""
Утилиты автоматического форматирования физических величин в СИ
(время, частота, напряжение, амплитуда) для Export Studio.
"""

from typing import Union


def format_time_si(val: Union[float, int]) -> str:
    """Форматирование временных интервалов с приставками СИ."""
    val = float(val)
    abs_v = abs(val)
    if abs_v == 0.0:
        return "0 с"
    if abs_v < 1e-6:
        return f"{val * 1e9:.2f} нс"
    elif abs_v < 1e-3:
        return f"{val * 1e6:.2f} мкс"
    elif abs_v < 1.0:
        return f"{val * 1e3:.2f} мс"
    else:
        return f"{val:.4g} с"


def format_freq_si(val: Union[float, int]) -> str:
    """Форматирование частоты с русскими приставками СИ."""
    val = float(val)
    abs_v = abs(val)
    if abs_v == 0.0:
        return "0 Гц"
    if abs_v < 1e3:
        return f"{val:.2f} Гц"
    elif abs_v < 1e6:
        return f"{val / 1e3:.3f} кГц"
    elif abs_v < 1e9:
        return f"{val / 1e6:.3f} МГц"
    else:
        return f"{val / 1e9:.3f} ГГц"


def format_voltage_si(val: Union[float, int], unit: str = "В") -> str:
    """Форматирование напряжения или амплитуды."""
    val = float(val)
    if unit in ("дБ", "дБВ", "дБм", "dB", "dBV", "dBm", "%", "град", "deg"):
        return f"{val:.2f} {unit}"
    abs_v = abs(val)
    if abs_v == 0.0 or abs_v < 1e-6:
        return f"0 {unit}"
    if abs_v < 1e-3:
        return f"{val * 1e6:.2f} мк{unit}"
    elif abs_v < 1.0:
        return f"{val * 1e3:.2f} м{unit}"
    elif abs_v < 1e3:
        return f"{val:.3f} {unit}"
    else:
        return f"{val / 1e3:.3f} к{unit}"
