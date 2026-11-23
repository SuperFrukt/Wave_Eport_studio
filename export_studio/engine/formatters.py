"""
Утилиты автоматического форматирования физических величин в СИ
(время, частота, напряжение, амплитуда) для Export Studio.
"""

import re
from typing import Optional, Union


def parse_si_value(str_val: Union[str, float, int, None]) -> Optional[float]:
    """
    Умный парсер числовых величин с СИ-приставками.
    Понимает инженерные суффиксы:
      - п, p (10^-12)
      - н, n (10^-9)
      - мк, u, µ (10^-6)
      - м, m (строчные, 10^-3)
      - к, k (10^3)
      - М, M (заглавные, 10^6) / мгц / mhz / meg
      - Г, G (10^9)
      - Т, T (10^12)
    А также опечатки клавиатуры:
      - 'ь' -> 'm' (милли)
      - 'л' -> 'k' (кило)
      - 'r' -> 'к' (кило)
      - 'y' -> 'н' (нано)
      - 'з' -> 'p' (пико)
    Разрешение конфликтов раскладки:
      - Русская буква 'Г'/'г' имеет приоритет как ГИГА (10^9), а НЕ опечатка 'u' (микро).
      - Русская буква 'п'/'П' имеет приоритет как ПИКО (10^-12), а НЕ опечатка 'g' (гига).
    """
    if str_val is None:
        return None
    if isinstance(str_val, (int, float)):
        return float(str_val)

    s = str(str_val).strip().replace(",", ".")
    if not s:
        return None

    m = re.match(r"^([+-]?[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?)(.*)$", s)
    if not m:
        return None

    try:
        num = float(m.group(1))
    except ValueError:
        return None

    raw_suffix = m.group(2).strip()
    if not raw_suffix:
        return num

    low_suffix = raw_suffix.lower()

    # 1. ГИГА (10^9): русские 'г'/'Г', 'ггц', 'гв' имеют приоритет над 'u' (микро)!
    if (
        low_suffix in ("г", "g")
        or low_suffix.startswith("ггц")
        or low_suffix.startswith("ghz")
        or low_suffix.startswith("гв")
        or low_suffix.startswith("gv")
        or low_suffix.startswith("га")
        or low_suffix.startswith("ga")
        or low_suffix.startswith("гом")
        or low_suffix.startswith("gohm")
    ):
        return num * 1e9

    # 2. МЕГА (10^6): заглавная 'М'/'M', суффиксы 'мгц'/'mhz'/'meg'/'мег'
    if (
        low_suffix.startswith("мгц")
        or low_suffix.startswith("mhz")
        or low_suffix.startswith("meg")
        or low_suffix.startswith("мег")
        or raw_suffix.startswith("М")
        or raw_suffix.startswith("M")
        or raw_suffix in ("М", "M", "Ь")
    ):
        return num * 1e6

    # 3. КИЛО (10^3): 'к'/'k' (в любом регистре), 'r' (опечатка 'к'), 'л' (опечатка 'k')
    if (
        low_suffix in ("к", "k", "r", "л")
        or low_suffix.startswith("кгц")
        or low_suffix.startswith("khz")
        or low_suffix.startswith("кв")
        or low_suffix.startswith("kv")
        or low_suffix.startswith("ка")
        or low_suffix.startswith("ka")
        or low_suffix.startswith("ком")
        or low_suffix.startswith("kohm")
        or low_suffix.startswith("кб")
        or low_suffix.startswith("kb")
        or low_suffix.startswith("ks")
        or low_suffix.startswith("кс")
    ):
        return num * 1e3

    # 4. МИКРО (10^-6): 'мк', 'u', 'µ', 'мкс', 'us', 'мкв', 'uv', 'vr'
    if (
        low_suffix in ("мк", "u", "µ", "vr")
        or low_suffix.startswith("мк")
        or low_suffix.startswith("us")
        or low_suffix.startswith("uv")
        or low_suffix.startswith("ua")
        or low_suffix.startswith("uf")
        or low_suffix.startswith("uh")
        or low_suffix.startswith("µ")
        or low_suffix.startswith("vr")
    ):
        return round(num * 1e-6, 15)

    # 5. МИЛЛИ (10^-3): строчная 'м'/'m', 'мс', 'ms', 'мв', 'mv', опечатка 'ь'/'ьс'
    if (
        low_suffix in ("м", "m", "ь")
        or low_suffix.startswith("мс")
        or low_suffix.startswith("ms")
        or low_suffix.startswith("ьс")
        or low_suffix.startswith("мв")
        or low_suffix.startswith("mv")
        or low_suffix.startswith("ма")
        or low_suffix.startswith("ma")
        or low_suffix.startswith("мф")
        or low_suffix.startswith("mf")
        or low_suffix.startswith("мгн")
        or low_suffix.startswith("mh")
    ):
        return round(num * 1e-3, 12)

    # 6. НАНО (10^-9): 'н'/'n', 'нс', 'ns', 'y', 'тс', 'нв', 'nv'
    if (
        low_suffix in ("н", "n", "y")
        or low_suffix.startswith("нс")
        or low_suffix.startswith("ns")
        or low_suffix.startswith("y")
        or low_suffix.startswith("тс")
        or low_suffix.startswith("нв")
        or low_suffix.startswith("nv")
        or low_suffix.startswith("нф")
        or low_suffix.startswith("nf")
        or low_suffix.startswith("на")
        or low_suffix.startswith("na")
        or low_suffix.startswith("нгн")
        or low_suffix.startswith("nh")
    ):
        return round(num * 1e-9, 18)

    # 7. ПИКО (10^-12): 'п'/'p', 'пс', 'ps', 'зс', 'пв', 'pv', 'пф', 'pf'
    if (
        low_suffix in ("п", "p", "з")
        or low_suffix.startswith("пс")
        or low_suffix.startswith("ps")
        or low_suffix.startswith("зс")
        or low_suffix.startswith("пв")
        or low_suffix.startswith("pv")
        or low_suffix.startswith("пф")
        or low_suffix.startswith("pf")
        or low_suffix.startswith("пгн")
        or low_suffix.startswith("ph")
    ):
        return round(num * 1e-12, 21)

    # 8. ТЕРА (10^12): 'тгц', 'thz', 'тв', 'tv', 't', 'т'
    if (
        low_suffix.startswith("тгц")
        or low_suffix.startswith("thz")
        or low_suffix.startswith("тв")
        or low_suffix.startswith("tv")
        or raw_suffix in ("Т", "T")
    ):
        return num * 1e12

    # 9. Базовые физические единицы без приставки
    if low_suffix in ("с", "s", "sec", "сек", "в", "v", "volt", "вольт", "гц", "hz", "а", "a", "ом", "ohm", "ф", "f"):
        return num * 1.0

    return round(num, 15)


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
