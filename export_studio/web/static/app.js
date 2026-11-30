/**
 * Export Studio — Interactive Fabric.js Web Editor Engine
 * Обеспечивает автономное интерактивное редактирование холста с 60+ FPS,
 * осями координат, интерактивными курсорами (X1, X2, Y1, Y2), зуммированием (Fit to Screen / Wheel Zoom),
 * масштабированием курсоров при изменении размера графика, редактированием названий кривых,
 * и универсальным парсером чисел с приставками СИ, запятыми и исправлением опечаток раскладки (ь -> m, r -> к).
 */

(function () {
  'use strict';

  // ── ГЛОБАЛЬНОЕ СОСТОЯНИЕ РЕДАКТОРА ─────────────────────────────────────────
  const state = {
    canvas: null,
    template: null,
    snapshot: null,
    palettes: {},
    currentTheme: 'dark',
    selectedObject: null,
    isUpdatingUI: false,
    undoStack: [],
    redoStack: [],
    maxHistory: 50,
    guides: { x: null, y: null },
    zoomLevel: 1.0,
    plotCursors: {}, // plotId -> { x1, x2, y1, y2 }
    clipboard: null, // Буфер обмена виджетов
    _pasteCount: 0,
    showGrid: true, // Отображение сетки
    gridSnap: true, // Привязка к сетке
    gridSize: 20, // Шаг сетки (px)
    isPanning: false, // Флаг панорамирования холста
    isSpacePressed: false, // Удержание клавиши Пробел
    panX: 0,
    panY: 0,
    panStart: { clientX: 0, clientY: 0, panX: 0, panY: 0 },
  };

  // ── ИНЖЕНЕРНЫЙ ПАРСЕР ЧИСЕЛ С ПРИСТАВКАМИ И ИСПРАВЛЕНИЕМ РАСКЛАДКИ ────────
  /**
   * Умный парсер числовых величин с СИ-приставками (parseSIValue):
   * Принимает строку с числом и инженерной приставкой:
   * '1,5мс', '1.5ms', '1.5ь', '500мкс', '500us', '10к', '10r', '10л', '10М', '10M', '10г', '10g', '2,2В', '-1.5в', '0,001'
   * Распознает точку и запятую, русские и английские буквы, а также опечатки раскладки клавиатуры.
   * Приоритет отдается законной приставке на активной раскладке:
   * например, 'г' / 'Г' -> Гига (10^9), а не опечатка 'u' (микро).
   */
  function parseSIValue(str) {
    if (str === null || str === undefined) return null;
    let s = String(str).trim().replace(',', '.');
    if (!s) return null;

    // Извлекаем мантиссу числа и буквенный суффикс
    const m = s.match(/^([+-]?[0-9]*\.?[0-9]+(?:e[+-]?[0-9]+)?)(.*)$/i);
    if (!m) return null;

    const num = parseFloat(m[1]);
    if (isNaN(num)) return null;

    const rawSuffix = m[2].trim();
    if (!rawSuffix) return num;

    const lowSuffix = rawSuffix.toLowerCase();

    // 1. Гига (10^9): русские 'г'/'Г', 'ггц', 'гв' имеют строгий приоритет перед 'u' (микро)!
    if (
      lowSuffix === 'г' || lowSuffix === 'g' ||
      lowSuffix.startsWith('ггц') || lowSuffix.startsWith('ghz') ||
      lowSuffix.startsWith('гв') || lowSuffix.startsWith('gv') ||
      lowSuffix.startsWith('га') || lowSuffix.startsWith('ga') ||
      lowSuffix.startsWith('гом') || lowSuffix.startsWith('gohm')
    ) {
      return num * 1e9;
    }

    // 2. Мега (10^6): заглавная 'М'/'M', суффиксы 'мгц', 'mhz', 'meg', 'мег', Shift+Ь
    if (
      lowSuffix.startsWith('мгц') || lowSuffix.startsWith('mhz') ||
      lowSuffix.startsWith('meg') || lowSuffix.startsWith('мег') ||
      rawSuffix.startsWith('М') || rawSuffix.startsWith('M') ||
      rawSuffix === 'Ь'
    ) {
      return num * 1e6;
    }

    // 3. Кило (10^3): 'к'/'k', 'r' (опечатка 'к' на en), 'л' (опечатка 'k' на ru)
    if (
      lowSuffix === 'к' || lowSuffix === 'k' || lowSuffix === 'r' || lowSuffix === 'л' ||
      lowSuffix.startsWith('кгц') || lowSuffix.startsWith('khz') ||
      lowSuffix.startsWith('кв') || lowSuffix.startsWith('kv') ||
      lowSuffix.startsWith('ка') || lowSuffix.startsWith('ka') ||
      lowSuffix.startsWith('ком') || lowSuffix.startsWith('kohm') ||
      lowSuffix.startsWith('кб') || lowSuffix.startsWith('kb') ||
      lowSuffix.startsWith('ks') || lowSuffix.startsWith('кс')
    ) {
      return num * 1e3;
    }

    // 4. Микро (10^-6): 'мк', 'u', 'µ', 'мкс', 'us', 'мкв', 'uv', 'vr' (опечатка 'мк' на en)
    if (
      lowSuffix === 'мк' || lowSuffix === 'u' || lowSuffix === 'µ' || lowSuffix === 'vr' ||
      lowSuffix.startsWith('мк') || lowSuffix.startsWith('us') ||
      lowSuffix.startsWith('uv') || lowSuffix.startsWith('ua') ||
      lowSuffix.startsWith('uf') || lowSuffix.startsWith('uh') ||
      lowSuffix.startsWith('µ') || lowSuffix.startsWith('vr')
    ) {
      return num * 1e-6;
    }

    // 5. Милли (10^-3): строчная 'м'/'m', 'мс', 'ms', 'мв', 'mv', 'ь'/'ьс' (опечатка клавиши 'm' на ru)
    if (
      lowSuffix === 'м' || lowSuffix === 'm' || lowSuffix === 'ь' ||
      lowSuffix.startsWith('мс') || lowSuffix.startsWith('ms') || lowSuffix.startsWith('ьс') ||
      lowSuffix.startsWith('мв') || lowSuffix.startsWith('mv') ||
      lowSuffix.startsWith('ма') || lowSuffix.startsWith('ma') ||
      lowSuffix.startsWith('мф') || lowSuffix.startsWith('mf') ||
      lowSuffix.startsWith('мгн') || lowSuffix.startsWith('mh')
    ) {
      return num * 1e-3;
    }

    // 6. Нано (10^-9): 'н'/'n', 'нс', 'ns', 'y' (опечатка 'н' на en), 'тс' (опечатка 'ns' на ru)
    if (
      lowSuffix === 'н' || lowSuffix === 'n' || lowSuffix === 'y' ||
      lowSuffix.startsWith('нс') || lowSuffix.startsWith('ns') ||
      lowSuffix.startsWith('y') || lowSuffix.startsWith('тс') ||
      lowSuffix.startsWith('нв') || lowSuffix.startsWith('nv') ||
      lowSuffix.startsWith('нф') || lowSuffix.startsWith('nf') ||
      lowSuffix.startsWith('на') || lowSuffix.startsWith('na') ||
      lowSuffix.startsWith('нгн') || lowSuffix.startsWith('nh')
    ) {
      return num * 1e-9;
    }

    // 7. Пико (10^-12): 'п'/'p', 'пс', 'ps', 'зс' (опечатка 'ps' на ru), 'пв', 'pv'
    if (
      lowSuffix === 'п' || lowSuffix === 'p' || lowSuffix === 'з' ||
      lowSuffix.startsWith('пс') || lowSuffix.startsWith('ps') || lowSuffix.startsWith('зс') ||
      lowSuffix.startsWith('пв') || lowSuffix.startsWith('pv') ||
      lowSuffix.startsWith('пф') || lowSuffix.startsWith('pf') ||
      lowSuffix.startsWith('пгн') || lowSuffix.startsWith('ph')
    ) {
      return num * 1e-12;
    }

    // 8. Тера (10^12): 'тгц', 'thz', 'тв', 'tv', 't', 'т'
    if (
      lowSuffix.startsWith('тгц') || lowSuffix.startsWith('thz') ||
      lowSuffix.startsWith('тв') || lowSuffix.startsWith('tv') ||
      rawSuffix === 'Т' || rawSuffix === 'T'
    ) {
      return num * 1e12;
    }

    // 9. Базовые физические единицы без приставки (множитель 1.0)
    if (
      ['с', 's', 'sec', 'сек', 'в', 'v', 'volt', 'вольт', 'гц', 'hz', 'а', 'a', 'ом', 'ohm', 'ф', 'f'].includes(lowSuffix)
    ) {
      return num * 1.0;
    }

    return num;
  }

  // Синоним для обратной совместимости и глобальный доступ
  const parseEngineeringNumber = parseSIValue;
  if (typeof window !== 'undefined') {
    window.parseSIValue = parseSIValue;
    window.parseEngineeringNumber = parseSIValue;
  }

  // ── ВСПОМОГАТЕЛЬНЫЕ ФОРМАТТЕРЫ СИ ──────────────────────────────────────────
  function formatSi(value, unit = '', decimals = 2) {
    if (value === null || value === undefined || isNaN(value)) return '-';
    const abs = Math.abs(value);
    if (abs === 0 || abs < 1e-12) return `0 ${unit}`.trim();
    // Отсечка машинного нуля (например, float32 остаток тригонометрии при нулевых переходах синуса)
    if ((unit === 'В' || unit === 'V') && abs < 1e-5) return `0 ${unit}`.trim();

    if (abs >= 1e9) return `${(value / 1e9).toFixed(decimals)} Г${unit}`.trim();
    if (abs >= 1e6) return `${(value / 1e6).toFixed(decimals)} М${unit}`.trim();
    if (abs >= 1e3) return `${(value / 1e3).toFixed(decimals)} к${unit}`.trim();
    if (abs >= 1) return `${value.toFixed(decimals)} ${unit}`.trim();
    if (abs >= 1e-3) return `${(value * 1e3).toFixed(decimals)} м${unit}`.trim();

    const isTime = (unit === 'с' || unit === 's');
    if (abs >= 1e-6) {
      const u = isTime ? 'мкс' : `мк${unit}`;
      return `${(value * 1e6).toFixed(decimals)} ${u}`.trim();
    }
    if (abs >= 1e-9) {
      const u = isTime ? 'нс' : `н${unit}`;
      return `${(value * 1e9).toFixed(decimals)} ${u}`.trim();
    }
    if (abs >= 1e-12) {
      const u = isTime ? 'пс' : `п${unit}`;
      return `${(value * 1e12).toFixed(decimals)} ${u}`.trim();
    }
    return `${value.toExponential(decimals)} ${unit}`.trim();
  }

  // Автоматический расчет шкалы оси Y: +10% запаса и круглый целый шаг
  function calculateAutoYLimits(dataYmin, dataYmax, marginPercent = 0.10, targetDivs = 6) {
    let minVal = Number(dataYmin);
    let maxVal = Number(dataYmax);

    if (!isFinite(minVal) || !isFinite(maxVal)) {
      return { ymin: -1, ymax: 1, step: 1 };
    }

    if (minVal > maxVal) {
      const tmp = minVal; minVal = maxVal; maxVal = tmp;
    }

    if (minVal === maxVal) {
      if (minVal === 0) return { ymin: -1, ymax: 1, step: 1 };
      const delta = Math.abs(minVal) * 0.2;
      minVal -= delta;
      maxVal += delta;
    }

    const span = maxVal - minVal;
    let targetMin, targetMax;

    if (minVal < 0 && maxVal > 0) {
      const peak = Math.max(Math.abs(minVal), Math.abs(maxVal));
      targetMax = peak * (1.0 + marginPercent);
      targetMin = -peak * (1.0 + marginPercent);
    } else {
      targetMax = maxVal + span * marginPercent;
      targetMin = minVal - span * marginPercent;
      if (minVal === 0) targetMin = 0;
    }

    let targetSpan = targetMax - targetMin;
    if (targetSpan <= 0) targetSpan = 1.0;

    const rawStep = targetSpan / targetDivs;
    const k = Math.floor(Math.log10(rawStep));
    const unit = Math.pow(10, k);
    const fraction = rawStep / unit;

    let step;
    if (fraction <= 1.2) {
      step = 1.0 * unit;
    } else if (fraction <= 2.5) {
      step = 2.0 * unit;
    } else if (fraction <= 6.0) {
      step = 5.0 * unit;
    } else {
      step = 10.0 * unit;
    }

    if (targetSpan >= 2.0 && step < 1.0) {
      step = 1.0;
    }
    if (step >= 1.0) {
      step = Math.round(step);
    }

    let ymin = Math.floor(targetMin / step) * step;
    let ymax = Math.ceil(targetMax / step) * step;

    if (step >= 1.0) {
      ymin = Math.round(ymin);
      ymax = Math.round(ymax);
      step = Math.round(step);
    } else {
      const decPlaces = Math.max(0, -k + 2);
      const factor = Math.pow(10, decPlaces);
      ymin = Math.round(ymin * factor) / factor;
      ymax = Math.round(ymax * factor) / factor;
      step = Math.round(step * factor) / factor;
    }

    if (ymin === ymax) {
      ymax += step;
      ymin -= step;
    }

    return { ymin, ymax, step };
  }

  // Поиск кривой в снимке по id или имени (регистронезависимо)
  function findTrace(snapshot, sourceId) {
    if (!snapshot?.traces || !sourceId) return null;
    if (snapshot.traces[sourceId]) return snapshot.traces[sourceId];
    const s = String(sourceId).toLowerCase();
    for (const [k, tr] of Object.entries(snapshot.traces)) {
      if (k.toLowerCase() === s || (tr.name && tr.name.toLowerCase() === s)) {
        return tr;
      }
    }
    return null;
  }

  function formatFreq(freqHz) {
    if (freqHz === null || isNaN(freqHz) || !isFinite(freqHz)) return '-';
    if (freqHz >= 1e6) return `${(freqHz / 1e6).toFixed(3)} МГц`;
    if (freqHz >= 1e3) return `${(freqHz / 1e3).toFixed(3)} кГц`;
    return `${freqHz.toFixed(1)} Гц`;
  }

  // Интерполяция значения Y по координате X для произвольной кривой
  function getTraceYAtX(trace, xTarget) {
    if (!trace || !trace.x_data || !trace.y_data || trace.x_data.length === 0) return null;
    const xArr = trace.x_data;
    const yArr = trace.y_data;
    const n = xArr.length;
    if (xTarget <= xArr[0]) return yArr[0];
    if (xTarget >= xArr[n - 1]) return yArr[n - 1];

    let low = 0, high = n - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (xArr[mid] === xTarget) return yArr[mid];
      if (xArr[mid] < xTarget) low = mid + 1;
      else high = mid - 1;
    }
    const i0 = Math.max(0, high);
    const i1 = Math.min(n - 1, low);
    if (i0 === i1 || xArr[i1] === xArr[i0]) return yArr[i0];
    const t = (xTarget - xArr[i0]) / (xArr[i1] - xArr[i0]);
    return yArr[i0] + t * (yArr[i1] - yArr[i0]);
  }

  // ── ДЕМОНСТРАЦИОННЫЙ СНИМОК ДАННЫХ ─────────────────────────────────────────
  function createDemoSnapshot() {
    const t = [];
    const v1 = [];
    const v2 = [];
    for (let i = 0; i < 600; i++) {
      const time = (i / 600) * 0.003;
      t.push(time);
      v1.push(Math.sin(2 * Math.PI * 1000 * time));
      v2.push(2.2 * Math.sin(2 * Math.PI * 1000 * time - 0.2));
    }
    return {
      device: { vendor: 'Hantek', model: 'DSO2D10', serial: 'HTK-2026-X88', firmware: '3.2.14' },
      session: { title: 'Протокол испытаний УЗЧ-01', operator: 'Ведущий инженер', dut_name: 'Усилитель УЗЧ-01' },
      traces: {
        ch1: { trace_id: 'ch1', name: 'CH1 (Вход генератора)', color: '#FFD700', x_data: t, y_data: v1, x_unit: 'с', y_unit: 'В', x_label: 'Время', y_label: 'Напряжение' },
        ch2: { trace_id: 'ch2', name: 'CH2 (Выход усилителя)', color: '#00E5FF', x_data: t, y_data: v2, x_unit: 'с', y_unit: 'В', x_label: 'Время', y_label: 'Напряжение' },
      },
      metrics: {
        vpp: { key: 'vpp', title: 'Размах Vpp', formatted_value: '4.42 В' },
        freq: { key: 'freq', title: 'Частота', formatted_value: '1.000 кГц' },
        thd: { key: 'thd', title: 'КНИ (THD)', formatted_value: '0.032 %' },
      },
      variables: {
        'device.vendor': 'Hantek', 'device.model': 'DSO2D10',
        'session.title': 'Протокол испытаний', 'session.operator': 'Ведущий инженер',
        'metric.vpp': '4.42 В', 'metric.freq': '1.000 кГц', 'metric.thd': '0.032 %',
        'date': new Date().toLocaleDateString('ru-RU'),
      }
    };
  }

  // ── ПАЛИТРЫ ТЕМ ПО УМОЛЧАНИЮ ───────────────────────────────────────────────
  const DEFAULT_PALETTES = {
    dark: {
      bg_canvas: '#121214', bg_card: '#1A1A1E', border_card: '#2E2E36',
      text_primary: '#FFFFFF', text_secondary: '#94A3B8',
      grid_major: '#33333F', grid_minor: '#23232B', axis_line: '#444452',
      plot_bg: '#0A0A0C',
      trace_colors: ['#FFD700', '#00E5FF', '#FF5252', '#69F0AE'],
    },
    light: {
      bg_canvas: '#F8F9FA', bg_card: '#FFFFFF', border_card: '#D0D5DD',
      text_primary: '#0F172A', text_secondary: '#64748B',
      grid_major: '#CBD5E1', grid_minor: '#E2E8F0', axis_line: '#94A3B8',
      plot_bg: '#FFFFFF',
      trace_colors: ['#D97706', '#0284C7', '#DC2626', '#059669'],
    },
    print_bw: {
      bg_canvas: '#FFFFFF', bg_card: '#FFFFFF', border_card: '#000000',
      text_primary: '#000000', text_secondary: '#444444',
      grid_major: '#999999', grid_minor: '#DDDDDD', axis_line: '#000000',
      plot_bg: '#FFFFFF',
      trace_colors: ['#000000', '#444444', '#777777'],
    },
    blueprint: {
      bg_canvas: '#0B2545', bg_card: '#133C55', border_card: '#38BDF8',
      text_primary: '#E0F2FE', text_secondary: '#7DD3FC',
      grid_major: '#1E5F74', grid_minor: '#184D60', axis_line: '#38BDF8',
      plot_bg: '#081C30',
      trace_colors: ['#38BDF8', '#FACC15', '#F43F5E', '#4ADE80'],
    }
  };

  // ── ИНИЦИАЛИЗАЦИЯ И СВЯЗЬ С PYWEBVIEW ───────────────────────────────────────
  async function initApp() {
    state.palettes = DEFAULT_PALETTES;
    initFabricCanvas();
    setupEventListeners();
    setupKeyboardShortcuts();

    if (window.pywebview?.api) {
      await loadDataFromBridge();
    } else {
      window.addEventListener('pywebviewready', async () => {
        await loadDataFromBridge();
      });
      setTimeout(() => {
        if (!state.snapshot) {
          loadFallbackData();
        }
      }, 500);
    }

    window.addEventListener('resize', () => {
      fitCanvasToViewport();
    });
  }

  async function loadDataFromBridge() {
    try {
      showStatus('Синхронизация с Python...');
      const bridge = window.pywebview.api;
      
      const [snap, tmpl, pals] = await Promise.all([
        bridge.get_snapshot_data(),
        bridge.get_template(),
        bridge.get_theme_palettes().catch(() => null),
      ]);

      state.snapshot = snap;
      state.template = tmpl;
      if (pals && Object.keys(pals).length > 0) {
        state.palettes = pals;
      }
      if (tmpl?.canvas?.theme) {
        state.currentTheme = tmpl.canvas.theme;
      }

      applyTemplateToCanvas(state.template);
      saveUndoState();
      updateSnapshotInfoUI();
      fitCanvasToViewport();
      showStatus('Готов к работе');
    } catch (e) {
      console.error('Ошибка загрузки данных через мост:', e);
      loadFallbackData();
    }
  }

  function loadFallbackData() {
    state.snapshot = createDemoSnapshot();
    state.template = {
      template_id: 'preset_standard_scope',
      name: 'Стандартный шаблон',
      canvas: { width: 1920, height: 1080, theme: 'dark', grid_snap: true, grid_size: 20 },
      widgets: [
        {
          widget_id: 'header_text',
          widget_type: 'text',
          rect: [40, 20, 1100, 40],
          z_order: 1,
          style: { text: '{session.title} — {device.model}', font_size: 22, text_color: '#00E5FF', font_weight: 'bold' }
        },
        {
          widget_id: 'main_plot',
          widget_type: 'plot',
          title: 'ОСЦИЛЛОГРАММА (ВРЕМЕННАЯ ОБЛАСТЬ)',
          rect: [40, 80, 1340, 950],
          z_order: 2,
          style: { title_align: 'center', title_font_size: 18 },
          binding: {
            trace_ids: ['ch1', 'ch2'],
            auto_x: true, auto_y: true,
            cursors: { mode: 'XY', source: 'ch1', x1: 0.0005, x2: 0.0018, y1: -0.8, y2: 1.2 }
          }
        },
        {
          widget_id: 'cursor_info_1',
          widget_type: 'cursor_info',
          title: 'КУРСОРНЫЕ ИЗМЕРЕНИЯ',
          rect: [1410, 80, 470, 160],
          z_order: 3,
          binding: { plot_id: 'main_plot' }
        },
        {
          widget_id: 'formula_thd',
          widget_type: 'math',
          title: 'РАСЧЕТНАЯ ФОРМУЛА',
          rect: [1410, 260, 470, 140],
          z_order: 4,
          style: { formula: 'THD = \\frac{\\sqrt{U_2^2 + U_3^2 + \\dots}}{U_1} \\cdot 100\\%', font_size: 20, color: '#00E5FF' }
        }
      ]
    };
    applyTemplateToCanvas(state.template);
    saveUndoState();
    updateSnapshotInfoUI();
    fitCanvasToViewport();
    showStatus('Режим автономной отладки');
  }

  // ── НАСТРОЙКА FABRIC CANVAS ────────────────────────────────────────────────
  function initFabricCanvas() {
    const canvasEl = document.getElementById('fabricCanvas');
    state.canvas = new fabric.Canvas(canvasEl, {
      width: 1920,
      height: 1080,
      backgroundColor: '#121214',
      preserveObjectStacking: true,
      selection: true,
      fireRightClick: true,
      stopContextMenu: true,
    });

    fabric.Object.prototype.transparentCorners = false;
    fabric.Object.prototype.cornerColor = '#00E5FF';
    fabric.Object.prototype.cornerStrokeColor = '#FFFFFF';
    fabric.Object.prototype.borderColor = '#00E5FF';
    fabric.Object.prototype.cornerSize = 9;
    fabric.Object.prototype.cornerStyle = 'rect';
    fabric.Object.prototype.borderScaleFactor = 1.5;

    fabric.Object.prototype.setControlsVisibility({
      tl: true, tr: true, bl: true, br: true,
      ml: true, mr: true, mt: true, mb: true,
      mtr: true,
    });

    state.canvas.on('selection:created', onObjectSelected);
    state.canvas.on('selection:updated', onObjectSelected);
    state.canvas.on('selection:cleared', onSelectionCleared);
    state.canvas.on('object:moving', onObjectMovingHandler);
    state.canvas.on('object:scaling', onObjectScalingHandler);
    state.canvas.on('object:modified', onObjectModified);
    state.canvas.on('after:render', renderSmartGuides);

    state.canvas.on('mouse:down', function (opt) {
      if (opt.e.button === 1 || (state.isSpacePressed && opt.e.button === 0)) {
        opt.e.preventDefault();
        opt.e.stopPropagation();
        startPanning(opt.e);
        return;
      }
      if (opt.e.button === 2) {
        opt.e.preventDefault();
        opt.e.stopPropagation();
        showContextMenu(opt.e.clientX, opt.e.clientY, opt.target);
        return;
      }
      hideContextMenu();

      if (opt.target?.isPlotCursor) {
        state._activePlotCursor = opt.target;
        state._parentPlotOfCursor = opt.target.targetPlotId;
      }
    });

    state.canvas.on('mouse:move', function (opt) {
      if (state.isPanning) {
        doPanning(opt.e);
      }
    });

    state.canvas.on('mouse:up', function (opt) {
      if (state.isPanning) {
        stopPanning();
        return;
      }
      if (state._activePlotCursor && state._parentPlotOfCursor) {
        const plotId = state._parentPlotOfCursor;
        const plotObj = state.canvas.getObjects().find(o => o.widgetId === plotId);
        if (plotObj) {
          state.canvas.setActiveObject(plotObj);
          state.selectedObject = plotObj;
          updateInspectorFromSelectedObject(plotObj);
          state.canvas.requestRenderAll();
        }
        state._activePlotCursor = null;
        state._parentPlotOfCursor = null;
        saveUndoState();
      }
    });

    state.canvas.on('mouse:wheel', function (opt) {
      const delta = opt.e.deltaY;
      let zoom = state.zoomLevel * (delta < 0 ? 1.08 : 0.92);
      const vp = document.getElementById('canvasViewport');
      const vpRect = vp ? vp.getBoundingClientRect() : { left: 0, top: 0 };
      const originPoint = {
        x: opt.e.clientX - vpRect.left,
        y: opt.e.clientY - vpRect.top
      };
      setZoomLevel(zoom, originPoint);
      opt.e.preventDefault();
      opt.e.stopPropagation();
    });

    // Дополнительные обработчики панорамирования колесиком на самом контейнере вьюпорта
    const vp = document.getElementById('canvasViewport');
    if (vp) {
      vp.addEventListener('mousedown', function (e) {
        if (e.button === 1 || (state.isSpacePressed && e.button === 0)) {
          e.preventDefault();
          startPanning(e);
        }
      });
      vp.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        showContextMenu(e.clientX, e.clientY, null);
      });
      window.addEventListener('mousemove', function (e) {
        if (state.isPanning) doPanning(e);
      });
      window.addEventListener('mouseup', function (e) {
        if (state.isPanning) stopPanning();
      });
    }
  }

  // ── ЗУММИРОВАНИЕ И МАСШТАБИРОВАНИЕ ХОЛСТА ──────────────────────────────────
  function setZoomLevel(newZoom, originPoint) {
    newZoom = Math.max(0.15, Math.min(3.0, newZoom));
    const oldZoom = state.zoomLevel;
    state.zoomLevel = newZoom;

    const origW = state.template?.canvas?.width || 1920;
    const origH = state.template?.canvas?.height || 1080;

    const vp = document.getElementById('canvasViewport');
    if (vp && oldZoom > 0) {
      const focusX = originPoint ? originPoint.x : (vp.clientWidth / 2);
      const focusY = originPoint ? originPoint.y : (vp.clientHeight / 2);
      state.panX = Math.round(focusX - (focusX - state.panX) * (newZoom / oldZoom));
      state.panY = Math.round(focusY - (focusY - state.panY) * (newZoom / oldZoom));
      applyPanTransform();
    }

    const scaledW = Math.round(origW * newZoom);
    const scaledH = Math.round(origH * newZoom);

    state.canvas.setDimensions({
      width: scaledW,
      height: scaledH,
    });
    state.canvas.setZoom(newZoom);

    const wrapper = document.getElementById('canvasWrapper');
    if (wrapper) {
      wrapper.style.width = `${scaledW}px`;
      wrapper.style.height = `${scaledH}px`;
    }

    updateGridDisplay();

    const zoomLbl = document.getElementById('canvasZoomLabel');
    if (zoomLbl) zoomLbl.textContent = `${Math.round(newZoom * 100)}%`;
  }

  function fitCanvasToViewport() {
    const vp = document.getElementById('canvasViewport');
    if (!vp) return;

    const pad = 40;
    const availW = Math.max(200, vp.clientWidth - pad * 2);
    const availH = Math.max(200, vp.clientHeight - pad * 2);

    const origW = state.template?.canvas?.width || 1920;
    const origH = state.template?.canvas?.height || 1080;

    const scale = Math.min(availW / origW, availH / origH, 1.0);
    state.zoomLevel = scale;

    const scaledW = Math.round(origW * scale);
    const scaledH = Math.round(origH * scale);

    state.canvas.setDimensions({
      width: scaledW,
      height: scaledH,
    });
    state.canvas.setZoom(scale);

    const wrapper = document.getElementById('canvasWrapper');
    if (wrapper) {
      wrapper.style.width = `${scaledW}px`;
      wrapper.style.height = `${scaledH}px`;
    }

    state.panX = Math.round((vp.clientWidth - scaledW) / 2);
    state.panY = Math.round((vp.clientHeight - scaledH) / 2);
    applyPanTransform();
    updateGridDisplay();

    const zoomLbl = document.getElementById('canvasZoomLabel');
    if (zoomLbl) zoomLbl.textContent = `${Math.round(scale * 100)}%`;
  }

  // ── ПАНОРАМИРОВАНИЕ ХОЛСТА (КОЛЕСИКО / ПРОБЕЛ + DRAG) ─────────────────────
  function startPanning(e) {
    state.isPanning = true;
    const vp = document.getElementById('canvasViewport');
    state.panStart = {
      clientX: e.clientX,
      clientY: e.clientY,
      panX: state.panX || 0,
      panY: state.panY || 0,
    };
    if (vp) vp.classList.add('panning');
  }

  function doPanning(e) {
    if (!state.isPanning) return;
    const dx = e.clientX - state.panStart.clientX;
    const dy = e.clientY - state.panStart.clientY;
    state.panX = state.panStart.panX + dx;
    state.panY = state.panStart.panY + dy;
    applyPanTransform();
  }

  function stopPanning() {
    if (state.isPanning) {
      state.isPanning = false;
      const vp = document.getElementById('canvasViewport');
      if (vp) vp.classList.remove('panning');
    }
  }

  function applyPanTransform() {
    const wrapper = document.getElementById('canvasWrapper');
    if (wrapper) {
      wrapper.style.transform = `translate(${state.panX || 0}px, ${state.panY || 0}px)`;
    }
  }

  function resetPan() {
    state.panX = 0;
    state.panY = 0;
    applyPanTransform();
  }

  // ── СЕТКА ХОЛСТА И ПРИВЯЗКА (GRID & SNAP) ──────────────────────────────────
  function updateGridDisplay() {
    const wrapper = document.getElementById('canvasWrapper');
    if (!wrapper) return;
    wrapper.classList.toggle('show-grid', !!state.showGrid);
    const scaledSize = Math.max(8, Math.round((state.gridSize || 20) * state.zoomLevel));
    wrapper.style.setProperty('--grid-scaled-size', `${scaledSize}px`);
    const btn = document.getElementById('btnToggleGrid');
    if (btn) btn.classList.toggle('active', !!state.showGrid);
  }

  function toggleGridDisplay(forceState) {
    state.showGrid = forceState !== undefined ? forceState : !state.showGrid;
    updateGridDisplay();
    showStatus(state.showGrid ? 'Сетка включена' : 'Сетка скрыта');
  }

  function toggleGridSnap(forceState) {
    state.gridSnap = forceState !== undefined ? forceState : !state.gridSnap;
    if (state.template?.canvas) {
      state.template.canvas.grid_snap = state.gridSnap;
    }
    const btn = document.getElementById('btnToggleSnap');
    if (btn) btn.classList.toggle('active', state.gridSnap);
    const chk = document.getElementById('canvasGridSnap');
    if (chk) chk.checked = state.gridSnap;
    showStatus(state.gridSnap ? `Привязка к сетке: ${state.gridSize} px` : 'Свободное перемещение (без сетки)');
  }

  // ── БЛОКИРОВКА ВИДЖЕТОВ (LOCK / UNLOCK) ───────────────────────────────────
  function toggleLockSelectedWidget(forceState) {
    const active = state.canvas.getActiveObject();
    if (!active || active.isPlotCursor || !active.widgetConfig) {
      showStatus('Сначала выделите виджет на холсте для блокировки');
      return;
    }
    const isLocked = forceState !== undefined ? forceState : !active.widgetConfig.locked;
    active.widgetConfig.locked = isLocked;

    active.set({
      lockMovementX: isLocked,
      lockMovementY: isLocked,
      lockScalingX: isLocked,
      lockScalingY: isLocked,
      lockRotation: isLocked,
      hasControls: !isLocked,
      hoverCursor: isLocked ? 'not-allowed' : 'move'
    });
    active.setCoords();
    state.canvas.requestRenderAll();

    const chk = document.getElementById('propWidgetLocked');
    if (chk) chk.checked = isLocked;
    const lockBtn = document.getElementById('btnLockWidget');
    if (lockBtn) {
      lockBtn.textContent = isLocked ? '🔒' : '🔓';
      lockBtn.classList.toggle('active', isLocked);
    }
    const ctxTxt = document.getElementById('ctxLockText');
    if (ctxTxt) ctxTxt.textContent = isLocked ? '🔓 Разблокировать' : '🔒 Заблокировать';

    saveUndoState();
    showStatus(isLocked ? 'Виджет заблокирован от сдвига (Lock)' : 'Виджет разблокирован');
  }

  // ── БУФЕР ОБМЕНА (COPY / PASTE / DUPLICATE: SINGLE & GROUP) ───────────────
  function copySelected() {
    const active = state.canvas.getActiveObject();
    if (!active || active.isPlotCursor) {
      showStatus('Сначала выделите виджет на холсте для копирования');
      return;
    }

    if (active.type === 'activeSelection') {
      const objs = active.getObjects().filter(o => o.widgetId && o.widgetConfig);
      if (objs.length === 0) {
        showStatus('Нет доступных виджетов для копирования');
        return;
      }
      state.clipboard = {
        isGroup: true,
        widgets: objs.map(o => JSON.parse(JSON.stringify(o.widgetConfig)))
      };
      state._pasteCount = 0;
      showStatus(`Скопирована группа виджетов (${objs.length} шт.)`);
    } else if (active.widgetConfig) {
      state.clipboard = {
        isGroup: false,
        widgets: [JSON.parse(JSON.stringify(active.widgetConfig))]
      };
      state._pasteCount = 0;
      showStatus(`Скопировано в буфер: ${active.widgetType} (${active.widgetConfig.title || active.widgetId})`);
    }
  }

  function paste() {
    if (!state.clipboard || !state.clipboard.widgets || state.clipboard.widgets.length === 0 || !state.template) {
      showStatus('Буфер обмена пуст (скопируйте виджет через Ctrl+C)');
      return;
    }

    state._pasteCount = (state._pasteCount || 0) + 1;
    const offset = state._pasteCount * (state.gridSize || 20);

    const canvasW = state.template.canvas?.width || 1920;
    const canvasH = state.template.canvas?.height || 1080;

    const newCreatedObjects = [];

    state.clipboard.widgets.forEach((srcWidget, idx) => {
      const clone = JSON.parse(JSON.stringify(srcWidget));
      clone.widget_id = `${clone.widget_type}_${Date.now().toString(36)}_${idx}`;
      clone.locked = false;
      clone.rect = [...clone.rect];
      const maxW = canvasW - clone.rect[2];
      const maxH = canvasH - clone.rect[3];
      clone.rect[0] = Math.max(0, Math.min(maxW, clone.rect[0] + offset));
      clone.rect[1] = Math.max(0, Math.min(maxH, clone.rect[1] + offset));
      clone.z_order = state.template.widgets.length + 1;

      state.template.widgets.push(clone);
      createFabricWidget(clone);

      const fObj = state.canvas.getObjects().find(o => o.widgetId === clone.widget_id);
      if (fObj) newCreatedObjects.push(fObj);
    });

    saveUndoState();

    if (newCreatedObjects.length > 1) {
      const newSel = new fabric.ActiveSelection(newCreatedObjects, { canvas: state.canvas });
      state.canvas.setActiveObject(newSel);
      state.canvas.requestRenderAll();
      showStatus(`Вставлена группа виджетов (${newCreatedObjects.length} шт.)`);
    } else if (newCreatedObjects.length === 1) {
      state.canvas.setActiveObject(newCreatedObjects[0]);
      updateInspectorFromSelectedObject(newCreatedObjects[0]);
      state.canvas.requestRenderAll();
      showStatus(`Вставлен виджет: ${newCreatedObjects[0].widgetType}`);
    }
  }

  function duplicateSelected() {
    const active = state.canvas.getActiveObject();
    if (!active || active.isPlotCursor || (!active.widgetConfig && active.type !== 'activeSelection')) {
      showStatus('Сначала выделите виджет или группу для дублирования');
      return;
    }
    copySelected();
    paste();
  }

  // ── ВЫРАВНИВАНИЕ ВИДЖЕТОВ (ALIGNMENT: SINGLE & ACTIVE SELECTION) ───────────
  function alignSelectedWidget(dir) {
    const active = state.canvas.getActiveObject();
    if (!active || active.isPlotCursor) {
      showStatus('Сначала выделите виджет или группу виджетов');
      return;
    }

    // ── СЛУЧАЙ А: Выделена группа объектов (ActiveSelection) ──
    if (active.type === 'activeSelection') {
      const objects = active.getObjects().filter(o => o.widgetId && !o.widgetConfig?.locked);
      if (objects.length === 0) {
        showStatus('Все выбранные объекты заблокированы');
        return;
      }

      // Разбираем группу в абсолютные координаты холста
      state.canvas.discardActiveObject();

      const items = objects.map(obj => {
        const w = Math.round(obj.width * (obj.scaleX || 1));
        const h = Math.round(obj.height * (obj.scaleY || 1));
        return {
          obj: obj,
          left: obj.left,
          top: obj.top,
          width: w,
          height: h,
          right: obj.left + w,
          bottom: obj.top + h,
        };
      });

      const minLeft = Math.min(...items.map(it => it.left));
      const maxRight = Math.max(...items.map(it => it.right));
      const minTop = Math.min(...items.map(it => it.top));
      const maxBottom = Math.max(...items.map(it => it.bottom));
      const groupCenterH = Math.round((minLeft + maxRight) / 2);
      const groupCenterV = Math.round((minTop + maxBottom) / 2);

      items.forEach(it => {
        let newL = it.left;
        let newT = it.top;

        switch (dir) {
          case 'left':
            newL = minLeft;
            break;
          case 'right':
            newL = maxRight - it.width;
            break;
          case 'centerH':
          case 'center_h':
            newL = Math.round(groupCenterH - it.width / 2);
            break;
          case 'top':
            newT = minTop;
            break;
          case 'bottom':
            newT = maxBottom - it.height;
            break;
          case 'centerV':
          case 'center_v':
            newT = Math.round(groupCenterV - it.height / 2);
            break;
        }

        if (state.gridSnap) {
          const gs = state.gridSize || 20;
          newL = Math.round(newL / gs) * gs;
          newT = Math.round(newT / gs) * gs;
        }

        const dL = newL - it.obj.left;
        const dT = newT - it.obj.top;

        it.obj.set({ left: newL, top: newT });
        it.obj.setCoords();
        syncObjectToTemplate(it.obj);

        if (it.obj.widgetType === 'plot') {
          shiftPlotCursors(it.obj.widgetId, dL, dT);
          it.obj._prevLeft = newL;
          it.obj._prevTop = newT;
        }
      });

      const newSelection = new fabric.ActiveSelection(objects, { canvas: state.canvas });
      state.canvas.setActiveObject(newSelection);
      state.canvas.requestRenderAll();
      saveUndoState();
      showStatus(`Выравнивание группы (${objects.length}): ${dir}`);
      return;
    }

    // ── СЛУЧАЙ Б: Выделен один одиночный виджет (относительно листа) ──
    if (!active.widgetConfig) return;
    if (active.widgetConfig.locked) {
      showStatus('Виджет заблокирован (снимите замок перед выравниванием)');
      return;
    }

    const canvasW = state.template?.canvas?.width || 1920;
    const canvasH = state.template?.canvas?.height || 1080;
    const objW = Math.round(active.width * (active.scaleX || 1));
    const objH = Math.round(active.height * (active.scaleY || 1));

    let targetL = active.left;
    let targetT = active.top;

    switch (dir) {
      case 'left':
        targetL = 0;
        break;
      case 'centerH':
      case 'center_h':
        targetL = Math.round((canvasW - objW) / 2);
        break;
      case 'right':
        targetL = canvasW - objW;
        break;
      case 'top':
        targetT = 0;
        break;
      case 'centerV':
      case 'center_v':
        targetT = Math.round((canvasH - objH) / 2);
        break;
      case 'bottom':
        targetT = canvasH - objH;
        break;
    }

    if (state.gridSnap) {
      const gs = state.gridSize || 20;
      targetL = Math.round(targetL / gs) * gs;
      targetT = Math.round(targetT / gs) * gs;
    }

    const dL = targetL - active.left;
    const dT = targetT - active.top;

    active.set({ left: targetL, top: targetT });
    active.setCoords();
    syncObjectToTemplate(active);
    updateInspectorFromSelectedObject(active);

    if (active.widgetType === 'plot') {
      shiftPlotCursors(active.widgetId, dL, dT);
      active._prevLeft = targetL;
      active._prevTop = targetT;
      refreshWidget(active.widgetId, true);
    } else {
      state.canvas.requestRenderAll();
    }
    saveUndoState();
    showStatus(`Выравнивание: ${dir}`);
  }

  // ── КОНТЕКСТНОЕ МЕНЮ (CONTEXT MENU) ───────────────────────────────────────
  function showContextMenu(clientX, clientY, targetObj) {
    const menu = document.getElementById('contextMenu');
    if (!menu) return;

    if (targetObj && !targetObj.isPlotCursor && targetObj.widgetId) {
      state.canvas.setActiveObject(targetObj);
      state.selectedObject = targetObj;
      updateInspectorFromSelectedObject(targetObj);
      state.canvas.requestRenderAll();
    }

    const active = state.canvas.getActiveObject();
    const hasActive = !!(active && !active.isPlotCursor && (active.widgetId || active.type === 'activeSelection'));
    const isLocked = !!active?.widgetConfig?.locked;

    const widgetActionIds = [
      'ctxCopy', 'ctxDuplicate', 'ctxLock', 'ctxBringForward', 'ctxSendBackward',
      'ctxAlignLeft', 'ctxAlignCenterH', 'ctxAlignRight', 'ctxAlignTop',
      'ctxAlignCenterV', 'ctxAlignBottom', 'ctxDelete'
    ];
    widgetActionIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = hasActive ? 'flex' : 'none';
    });

    const pasteEl = document.getElementById('ctxPaste');
    if (pasteEl) pasteEl.style.display = state.clipboard ? 'flex' : 'none';

    const ctxLockTxt = document.getElementById('ctxLockText');
    if (ctxLockTxt) ctxLockTxt.textContent = isLocked ? '🔓 Разблокировать' : '🔒 Заблокировать';

    menu.style.display = 'block';
    menu.classList.add('active');

    const winW = window.innerWidth;
    const winH = window.innerHeight;
    const menuW = menu.offsetWidth || 210;
    const menuH = menu.offsetHeight || 320;

    let posX = clientX;
    let posY = clientY;
    if (posX + menuW > winW) posX = Math.max(10, winW - menuW - 10);
    if (posY + menuH > winH) posY = Math.max(10, winH - menuH - 10);

    menu.style.left = `${posX}px`;
    menu.style.top = `${posY}px`;
  }

  function hideContextMenu() {
    const menu = document.getElementById('contextMenu');
    if (menu) {
      menu.classList.remove('active');
      menu.style.display = 'none';
    }
  }

  // ── ОБРАБОТЧИК МАСШТАБИРОВАНИЯ (Scaling) ВИДЖЕТОВ И КУРСОРОВ ───────────────
  function onObjectScalingHandler(e) {
    const target = e.target;
    if (!target) return;

    if (target.widgetType === 'plot') {
      updatePlotCursorsDuringScaling(target);
    }
  }

  function updatePlotCursorsDuringScaling(plotObj) {
    const plotId = plotObj.widgetId;
    const curs = state.plotCursors[plotId];
    if (!curs || !plotObj._currentLimits) return;

    const lim = plotObj._currentLimits;
    const currentW = plotObj.width * (plotObj.scaleX || 1);
    const currentH = plotObj.height * (plotObj.scaleY || 1);

    const plotW = Math.max(50, currentW - lim.padLeft - lim.padRight);
    const plotH = Math.max(50, currentH - lim.padTop - lim.padBottom);

    const plotAbsLeft = plotObj.left + lim.padLeft;
    const plotAbsTop = plotObj.top + lim.padTop;

    const cCfg = plotObj.widgetConfig?.binding?.cursors || {};

    if (curs.x1 && cCfg.x1 !== undefined) {
      curs.x1.left = plotAbsLeft + ((cCfg.x1 - lim.xmin) / lim.xSpan) * plotW;
      curs.x1.top = plotAbsTop - 18;
      curs.x1.setCoords();
    }
    if (curs.x2 && cCfg.x2 !== undefined) {
      curs.x2.left = plotAbsLeft + ((cCfg.x2 - lim.xmin) / lim.xSpan) * plotW;
      curs.x2.top = plotAbsTop - 18;
      curs.x2.setCoords();
    }
    if (curs.y1 && cCfg.y1 !== undefined) {
      curs.y1.left = plotAbsLeft - 28;
      curs.y1.top = plotAbsTop + plotH - ((cCfg.y1 - lim.ymin) / lim.ySpan) * plotH;
      curs.y1.setCoords();
    }
    if (curs.y2 && cCfg.y2 !== undefined) {
      curs.y2.left = plotAbsLeft - 28;
      curs.y2.top = plotAbsTop + plotH - ((cCfg.y2 - lim.ymin) / lim.ySpan) * plotH;
      curs.y2.setCoords();
    }
  }

  // ── ОБРАБОТЧИК ПЕРЕМЕЩЕНИЯ ОБЪЕКТОВ (КУРСОРЫ + ВИДЖЕТЫ + GUIDES) ───────────
  function onObjectMovingHandler(e) {
    const target = e.target;
    if (!target) return;

    if (target.isPlotCursor) {
      handlePlotCursorMoving(target);
      return;
    }

    // Если виджет заблокирован от сдвига (Lock), возвращаем на исходную позицию
    if (target.widgetConfig?.locked) {
      target.left = target._prevLeft !== undefined ? target._prevLeft : target.left;
      target.top = target._prevTop !== undefined ? target._prevTop : target.top;
      target.setCoords();
      state.canvas.requestRenderAll();
      return;
    }

    // Привязка к координатной сетке (Snap to Grid)
    if (state.gridSnap) {
      const gs = state.gridSize || 20;
      target.left = Math.round(target.left / gs) * gs;
      target.top = Math.round(target.top / gs) * gs;
    }

    if (target.widgetType === 'plot') {
      const prevL = target._prevLeft !== undefined ? target._prevLeft : target.left;
      const prevT = target._prevTop !== undefined ? target._prevTop : target.top;
      const dL = target.left - prevL;
      const dT = target.top - prevT;

      target._prevLeft = target.left;
      target._prevTop = target.top;

      shiftPlotCursors(target.widgetId, dL, dT);
    } else if (target.type === 'activeSelection') {
      const prevL = target._prevLeft !== undefined ? target._prevLeft : target.left;
      const prevT = target._prevTop !== undefined ? target._prevTop : target.top;
      const dL = target.left - prevL;
      const dT = target.top - prevT;

      target._prevLeft = target.left;
      target._prevTop = target.top;

      target.forEachObject(obj => {
        if (obj.widgetType === 'plot') {
          shiftPlotCursors(obj.widgetId, dL, dT);
        }
      });
    }

    handleSmartGuides(target);
  }

  function handlePlotCursorMoving(cursorObj) {
    const plotId = cursorObj.targetPlotId;
    const plotW = state.canvas.getObjects().find(o => o.widgetId === plotId);
    if (!plotW || !plotW._currentLimits || !plotW.widgetConfig) return;

    const lim = plotW._currentLimits;
    const plotCfg = plotW.widgetConfig;
    plotCfg.binding = plotCfg.binding || {};
    plotCfg.binding.cursors = plotCfg.binding.cursors || {};
    const cursors = plotCfg.binding.cursors;

    const plotAbsLeft = plotW.left + lim.padLeft;
    const plotAbsRight = plotAbsLeft + lim.plotW;
    const plotAbsTop = plotW.top + lim.padTop;
    const plotAbsBottom = plotAbsTop + lim.plotH;

    if (cursorObj.cursorType === 'X') {
      if (cursorObj.left < plotAbsLeft) cursorObj.left = plotAbsLeft;
      if (cursorObj.left > plotAbsRight) cursorObj.left = plotAbsRight;
      cursorObj.top = plotAbsTop - 18;

      const ratio = (cursorObj.left - plotAbsLeft) / lim.plotW;
      const val = lim.isLogX
        ? Math.pow(10, lim.logXmin + ratio * lim.logXSpan)
        : lim.xmin + ratio * (lim.xmax - lim.xmin);

      if (cursorObj.cursorId === 'x1') cursors.x1 = val;
      if (cursorObj.cursorId === 'x2') cursors.x2 = val;

    } else if (cursorObj.cursorType === 'Y') {
      if (cursorObj.top < plotAbsTop) cursorObj.top = plotAbsTop;
      if (cursorObj.top > plotAbsBottom) cursorObj.top = plotAbsBottom;
      cursorObj.left = plotAbsLeft - 28;

      const ratio = (plotAbsBottom - cursorObj.top) / lim.plotH;
      const val = lim.isLogY
        ? Math.pow(10, lim.logYmin + ratio * lim.logYSpan)
        : lim.ymin + ratio * (lim.ymax - lim.ymin);

      if (cursorObj.cursorId === 'y1') cursors.y1 = val;
      if (cursorObj.cursorId === 'y2') cursors.y2 = val;
    }

    updateCursorReadouts(cursors, plotCfg);
    updateCursorInputFields(cursors, plotCfg);
    updateAllCursorInfoWidgets(plotId);
    state.canvas.requestRenderAll();
  }

  function shiftPlotCursors(plotId, dL, dT) {
    const curs = state.plotCursors[plotId];
    if (!curs) return;
    Object.values(curs).forEach(cObj => {
      if (cObj) {
        cObj.left += dL;
        cObj.top += dT;
        cObj.setCoords();
      }
    });
  }

  function handleSmartGuides(target) {
    const snapDist = 7;
    const canvasW = state.canvas.width / state.zoomLevel;
    const canvasH = state.canvas.height / state.zoomLevel;
    state.guides.x = null;
    state.guides.y = null;

    const tBounds = target.getBoundingRect();
    const tLeft = tBounds.left;
    const tCenter = tBounds.left + tBounds.width / 2;
    const tRight = tBounds.left + tBounds.width;
    const tTop = tBounds.top;
    const tMiddle = tBounds.top + tBounds.height / 2;
    const tBottom = tBounds.top + tBounds.height;

    if (Math.abs(tCenter - canvasW / 2) < snapDist) {
      target.left += (canvasW / 2 - tCenter);
      state.guides.x = canvasW / 2;
    }
    if (Math.abs(tMiddle - canvasH / 2) < snapDist) {
      target.top += (canvasH / 2 - tMiddle);
      state.guides.y = canvasH / 2;
    }

    const objects = state.canvas.getObjects();
    for (const obj of objects) {
      if (obj === target || obj.isPlotCursor || obj.name === 'guideLine') continue;
      const oBounds = obj.getBoundingRect();
      const oLeft = oBounds.left;
      const oCenter = oBounds.left + oBounds.width / 2;
      const oRight = oBounds.left + oBounds.width;
      const oTop = oBounds.top;
      const oMiddle = oBounds.top + oBounds.height / 2;
      const oBottom = oBounds.top + oBounds.height;

      if (Math.abs(tLeft - oLeft) < snapDist) {
        target.left += (oLeft - tLeft); state.guides.x = oLeft;
      } else if (Math.abs(tCenter - oCenter) < snapDist) {
        target.left += (oCenter - tCenter); state.guides.x = oCenter;
      } else if (Math.abs(tRight - oRight) < snapDist) {
        target.left += (oRight - tRight); state.guides.x = oRight;
      }

      if (Math.abs(tTop - oTop) < snapDist) {
        target.top += (oTop - tTop); state.guides.y = oTop;
      } else if (Math.abs(tMiddle - oMiddle) < snapDist) {
        target.top += (oMiddle - tMiddle); state.guides.y = oMiddle;
      } else if (Math.abs(tBottom - oBottom) < snapDist) {
        target.top += (oBottom - tBottom); state.guides.y = oBottom;
      }
    }
    state.canvas.requestRenderAll();
  }

  function renderSmartGuides() {
    const ctx = state.canvas.getContext();
    if (!ctx) return;
    ctx.save();
    ctx.strokeStyle = '#00E5FF';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    const canvasH = state.canvas.height / state.zoomLevel;
    const canvasW = state.canvas.width / state.zoomLevel;

    if (state.guides.x !== null) {
      ctx.beginPath();
      ctx.moveTo(state.guides.x, 0);
      ctx.lineTo(state.guides.x, canvasH);
      ctx.stroke();
    }
    if (state.guides.y !== null) {
      ctx.beginPath();
      ctx.moveTo(0, state.guides.y);
      ctx.lineTo(canvasW, state.guides.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function onObjectModified(e) {
    state.guides.x = null;
    state.guides.y = null;
    state.canvas.requestRenderAll();

    if (!e.target.isPlotCursor) {
      if (e.target.widgetConfig?.locked) {
        e.target.left = e.target._prevLeft !== undefined ? e.target._prevLeft : e.target.left;
        e.target.top = e.target._prevTop !== undefined ? e.target._prevTop : e.target.top;
        e.target.setCoords();
        state.canvas.requestRenderAll();
        return;
      }

      if (e.target.scaleX !== 1 || e.target.scaleY !== 1) {
        let newW = Math.round(e.target.width * (e.target.scaleX || 1));
        let newH = Math.round(e.target.height * (e.target.scaleY || 1));
        if (state.gridSnap) {
          const gs = state.gridSize || 20;
          newW = Math.max(gs, Math.round(newW / gs) * gs);
          newH = Math.max(gs, Math.round(newH / gs) * gs);
        }
        e.target.set({
          width: newW,
          height: newH,
          scaleX: 1,
          scaleY: 1
        });
        syncObjectToTemplate(e.target);
        refreshWidget(e.target.widgetId, true);
      } else {
        if (state.gridSnap) {
          const gs = state.gridSize || 20;
          e.target.set({
            left: Math.round(e.target.left / gs) * gs,
            top: Math.round(e.target.top / gs) * gs
          });
          e.target.setCoords();
        }
        syncObjectToTemplate(e.target);
        updateInspectorFromSelectedObject(e.target);
      }

      if (e.target.widgetType === 'plot') {
        e.target._prevLeft = e.target.left;
        e.target._prevTop = e.target.top;
      }
    }
    saveUndoState();
  }

  // ── РЕНДЕРИНГ ШАБЛОНА НА FABRIC CANVAS ────────────────────────────────────
  function applyTemplateToCanvas(template) {
    state.template = template;
    const canvasCfg = template.canvas || { width: 1920, height: 1080, theme: 'dark' };
    state.currentTheme = canvasCfg.theme || 'dark';
    state.gridSnap = canvasCfg.grid_snap !== false;
    state.gridSize = canvasCfg.grid_size || 20;

    const pal = getPalette(state.currentTheme);
    updateCanvasDimensions(canvasCfg.width, canvasCfg.height);
    updateGridDisplay();

    removeAllPlotCursors();
    state.canvas.clear();
    state.canvas.backgroundColor = pal.bg_canvas;

    const sorted = [...(template.widgets || [])].sort((a, b) => (a.z_order || 0) - (b.z_order || 0));
    for (const w of sorted) {
      if (w.visible !== false) {
        createFabricWidget(w);
      }
    }

    state.canvas.renderAll();
    updateThemeSelectorUI();
  }

  function getPalette(themeName) {
    return state.palettes[themeName] || DEFAULT_PALETTES[themeName] || DEFAULT_PALETTES.dark;
  }

  function createFabricWidget(widgetConfig) {
    const pal = getPalette(state.currentTheme);
    const [x, y, w, h] = widgetConfig.rect;
    let fabricObj = null;

    switch (widgetConfig.widget_type) {
      case 'text':
        fabricObj = createTextWidget(widgetConfig, pal);
        break;
      case 'math':
        fabricObj = createMathWidget(widgetConfig, pal);
        break;
      case 'plot':
        fabricObj = createPlotWidget(widgetConfig, pal);
        break;
      case 'metrics_table':
        fabricObj = createMetricsTableWidget(widgetConfig, pal);
        break;
      case 'cursor_info':
        fabricObj = createCursorInfoWidget(widgetConfig, pal);
        break;
      default:
        fabricObj = new fabric.Rect({
          left: x, top: y, width: w, height: h,
          fill: pal.bg_card, stroke: pal.border_card, strokeWidth: 1, rx: 6, ry: 6,
        });
        break;
    }

    if (fabricObj) {
      fabricObj.widgetId = widgetConfig.widget_id;
      fabricObj.widgetType = widgetConfig.widget_type;
      fabricObj.widgetConfig = widgetConfig;
      fabricObj._prevLeft = x;
      fabricObj._prevTop = y;

      if (widgetConfig.locked) {
        fabricObj.set({
          lockMovementX: true,
          lockMovementY: true,
          lockScalingX: true,
          lockScalingY: true,
          lockRotation: true,
          hasControls: false,
          hoverCursor: 'not-allowed',
        });
      }

      state.canvas.add(fabricObj);

      if (widgetConfig.widget_type === 'plot') {
        createPlotCursors(widgetConfig, fabricObj, pal);
      }
    }
  }

  // 1. Текстовый виджет (fabric.Textbox)
  function createTextWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const style = cfg.style || {};
    let rawText = cfg.binding?.template_string ?? style.text ?? 'Новый текст';
    const displayText = replacePlaceholders(rawText);

    const textbox = new fabric.Textbox(displayText, {
      left: x, top: y, width: w,
      fontSize: style.font_size || 18,
      fill: style.text_color || pal.text_primary,
      fontFamily: style.font_family || 'Segoe UI',
      fontWeight: style.font_weight || 'normal',
      textAlign: style.alignment || 'left',
      splitByGrapheme: false,
      editable: true,
    });

    textbox.on('changed', () => {
      cfg.style = cfg.style || {};
      cfg.style.text = textbox.text;
      cfg.binding = cfg.binding || {};
      cfg.binding.template_string = textbox.text;
      saveUndoState();
    });

    return textbox;
  }

  const VARIABLE_LABELS_RU = {
    'device.vendor': 'Производитель',
    'device.model': 'Модель прибора',
    'device.serial': 'Серийный №',
    'device.firmware': 'Прошивка',
    'session.title': 'Протокол',
    'session.operator': 'Оператор',
    'session.dut': 'Объект (DUT)',
    'session.notes': 'Примечание',
    'timestamp': 'Время снимка',
    'date': 'Дата',
  };

  function resolveMetricsTableRows(cfg) {
    const hasExplicitFields = Array.isArray(cfg.binding?.fields);
    const fields = hasExplicitFields ? cfg.binding.fields : [];
    const metrics = state.snapshot?.metrics || {};
    const vars = state.snapshot?.variables || {};
    const rows = [];

    if (hasExplicitFields) {
      for (const key of fields) {
        if (metrics[key]) {
          const m = metrics[key];
          const lbl = m.channel_or_source ? `${m.title} (${m.channel_or_source})` : m.title;
          rows.push({ key, label: lbl, value: m.formatted_value });
        } else if (vars[key] !== undefined) {
          rows.push({ key, label: VARIABLE_LABELS_RU[key] || key, value: String(vars[key]) });
        }
      }
    } else {
      for (const [key, m] of Object.entries(metrics)) {
        const lbl = m.channel_or_source ? `${m.title} (${m.channel_or_source})` : m.title;
        rows.push({ key, label: lbl, value: m.formatted_value });
      }
    }
    return rows;
  }

  // 1.5. Виджет таблицы параметров и метаданных (metrics_table)
  function createMetricsTableWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const style = cfg.style || {};
    const pad = style.pad || 12;
    const fontSize = style.font_size || 14;
    const titleFontSize = style.title_font_size || 15;
    const fontFamily = style.font_family || 'Segoe UI';

    const bg = new fabric.Rect({
      left: 0, top: 0, width: w, height: h,
      fill: pal.bg_card, stroke: pal.border_card, strokeWidth: 1, rx: 6, ry: 6,
    });
    const elements = [bg];

    let currY = pad;
    if (cfg.title) {
      elements.push(new fabric.Text(cfg.title, {
        left: pad + 2, top: currY, fontSize: titleFontSize,
        fontFamily: fontFamily, fontWeight: 'bold', fill: pal.text_secondary,
        selectable: false,
      }));
      currY += titleFontSize + 10;
    }

    const rows = resolveMetricsTableRows(cfg);
    const headerH = Math.max(24, Math.round(fontSize * 1.9));
    const rowH = Math.max(22, Math.round(fontSize * 1.75));
    const innerW = Math.max(40, w - 2 * pad);

    if (rows.length === 0) {
      elements.push(new fabric.Text('Нет выбранных полей (выберите в инспекторе справа)', {
        left: pad + 4, top: currY + 8, fontSize: fontSize,
        fontFamily: fontFamily, fill: pal.text_secondary, selectable: false,
      }));
      return new fabric.Group(elements, { left: x, top: y, width: w, height: h });
    }

    // Шапка таблицы
    elements.push(new fabric.Rect({
      left: pad, top: currY, width: innerW, height: headerH,
      fill: pal.grid_major || '#1E293B', rx: 3, ry: 3, selectable: false,
    }));
    elements.push(new fabric.Text('Параметр', {
      left: pad + 8, top: currY + Math.round((headerH - fontSize) / 2),
      fontSize: fontSize, fontFamily: fontFamily, fontWeight: 'bold',
      fill: pal.text_secondary, selectable: false,
    }));
    elements.push(new fabric.Text('Значение', {
      left: pad + innerW - 8, top: currY + Math.round((headerH - fontSize) / 2),
      originX: 'right', fontSize: fontSize, fontFamily: fontFamily, fontWeight: 'bold',
      fill: pal.text_secondary, selectable: false,
    }));
    currY += headerH + 2;

    const valColor = state.currentTheme === 'dark' ? '#00E5FF' : pal.text_primary;
    rows.forEach((row, idx) => {
      if (currY + rowH > h - pad) return;
      if (idx % 2 === 1) {
        elements.push(new fabric.Rect({
          left: pad, top: currY, width: innerW, height: rowH,
          fill: 'rgba(148, 163, 184, 0.08)', selectable: false,
        }));
      }
      const textTop = currY + Math.round((rowH - fontSize) / 2);
      elements.push(new fabric.Text(String(row.label), {
        left: pad + 8, top: textTop,
        fontSize: fontSize, fontFamily: fontFamily, fill: pal.text_primary,
        selectable: false,
      }));
      elements.push(new fabric.Text(String(row.value), {
        left: pad + innerW - 8, top: textTop, originX: 'right',
        fontSize: fontSize, fontFamily: fontFamily, fontWeight: 'bold',
        fill: valColor, selectable: false,
      }));
      currY += rowH;
    });

    return new fabric.Group(elements, { left: x, top: y, width: w, height: h });
  }

  // 2. Виджет формулы LaTeX (KaTeX)
  function createMathWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const style = cfg.style || {};
    const formula = style.formula || 'y(t) = A \\sin(\\omega t + \\varphi)';
    const color = style.color || pal.trace_colors[1] || '#00E5FF';
    const fontSize = style.font_size || 22;

    let mathHtml = '';
    try {
      mathHtml = katex.renderToString(formula, { displayMode: true, throwOnError: false });
    } catch (e) {
      mathHtml = `<span style="color:red">Ошибка LaTeX: ${e.message}</span>`;
    }

    const titleHtml = cfg.title ? `<div style="font-size:11px;font-weight:bold;color:${pal.text_secondary};margin-bottom:6px;text-transform:uppercase;">${cfg.title}</div>` : '';

    const svgContent = `
      <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
        <foreignObject width="100%" height="100%">
          <div xmlns="http://www.w3.org/1999/xhtml" style="display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;height:100%;background:${pal.bg_card};border:1px solid ${pal.border_card};border-radius:6px;color:${color};font-size:${fontSize}px;box-sizing:border-box;padding:8px;">
            ${titleHtml}
            <div>${mathHtml}</div>
          </div>
        </foreignObject>
      </svg>
    `;
    const svgUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgContent);

    const img = new fabric.Image.fromURL(svgUrl, (oImg) => {
      oImg.set({ left: x, top: y, width: w, height: h });
      oImg.widgetId = cfg.widget_id;
      oImg.widgetType = cfg.widget_type;
      oImg.widgetConfig = cfg;
    });
    return img;
  }

  // 3. Виджет графика с осями координат, шкалами, делениями и кривыми
  function createPlotWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const binding = cfg.binding || {};
    const style = cfg.style || {};
    const traceIds = binding.trace_ids || [];

    const cardRect = new fabric.Rect({
      left: 0, top: 0, width: w, height: h,
      fill: pal.bg_card, stroke: pal.border_card, strokeWidth: 1, rx: 6, ry: 6,
    });

    const elements = [cardRect];

    const axisFontSize = style.axis_font_size || 14;
    const titleFontSize = style.title_font_size || 18;
    const fontFamily = style.font_family || 'Segoe UI, Consolas, sans-serif';
    const axisFontWeight = style.axis_bold !== false ? 'bold' : 'normal';

    const titleText = cfg.title || '';
    if (titleText) {
      const titleAlign = style.title_align || 'center';
      let titleLeft = 16;
      let titleOriginX = 'left';
      if (titleAlign === 'center') {
        titleLeft = Math.round(w / 2);
        titleOriginX = 'center';
      } else if (titleAlign === 'right') {
        titleLeft = Math.round(w - 16);
        titleOriginX = 'right';
      }
      elements.push(new fabric.Text(titleText, {
        left: titleLeft, top: 12, originX: titleOriginX,
        fontSize: titleFontSize, fill: pal.text_primary,
        fontFamily: fontFamily, fontWeight: 'bold', selectable: false
      }));
    }

    const padTop = titleText ? Math.max(42, titleFontSize + 22) : 34;
    const padBottom = Math.max(54, axisFontSize * 2 + 24);
    const padLeft = Math.max(78, axisFontSize * 4 + 20);
    const padRight = 24;

    const plotW = Math.max(50, w - padLeft - padRight);
    const plotH = Math.max(50, h - padTop - padBottom);

    const plotBg = new fabric.Rect({
      left: padLeft, top: padTop, width: plotW, height: plotH,
      fill: pal.plot_bg || '#0A0A0C', stroke: pal.axis_line, strokeWidth: 1.2,
      selectable: false
    });
    elements.push(plotBg);

    let allX = [];
    let allY = [];
    let firstTrace = null;

    for (const tid of traceIds) {
      const tr = state.snapshot?.traces?.[tid];
      if (tr && tr.x_data && tr.x_data.length > 0) {
        if (!firstTrace) firstTrace = tr;
        allX.push(...tr.x_data);
        allY.push(...tr.y_data);
      }
    }

    const isLogX = !!binding.log_x;
    const isLogY = !!binding.log_y;

    const positiveX = allX.filter(v => v > 0);
    const positiveY = allY.filter(v => v > 0);

    const dataXmin = isLogX
      ? (positiveX.length > 0 ? Math.min(...positiveX) : 1e-3)
      : (allX.length > 0 ? Math.min(...allX) : 0);
    const dataXmax = isLogX
      ? (positiveX.length > 0 ? Math.max(...positiveX) : 1.0)
      : (allX.length > 0 ? Math.max(...allX) : 0.003);
    const dataYmin = isLogY
      ? (positiveY.length > 0 ? Math.min(...positiveY) : 1e-3)
      : (allY.length > 0 ? Math.min(...allY) : -2.5);
    const dataYmax = isLogY
      ? (positiveY.length > 0 ? Math.max(...positiveY) : 1.0)
      : (allY.length > 0 ? Math.max(...allY) : 2.5);

    const autoX = binding.auto_x !== false;
    const autoY = binding.auto_y !== false;

    let xmin = autoX ? dataXmin : (binding.xmin !== undefined ? binding.xmin : dataXmin);
    let xmax = autoX ? dataXmax : (binding.xmax !== undefined ? binding.xmax : dataXmax);

    let ymin, ymax, stepY;
    if (!isLogY && autoY) {
      const autoLim = calculateAutoYLimits(dataYmin, dataYmax);
      ymin = autoLim.ymin;
      ymax = autoLim.ymax;
      stepY = autoLim.step;
    } else {
      ymin = binding.ymin !== undefined ? binding.ymin : dataYmin;
      ymax = binding.ymax !== undefined ? binding.ymax : dataYmax;
      if (isLogY) {
        if (ymin <= 0) ymin = 1e-12;
        if (ymax <= ymin) ymax = ymin * 10;
      }
      stepY = (ymax - ymin) / 8 || 1;
    }

    if (isLogX) {
      if (xmin <= 0) xmin = 1e-12;
      if (xmax <= xmin) xmax = xmin * 10;
    }
    if (isLogY) {
      if (ymin <= 0) ymin = 1e-12;
      if (ymax <= ymin) ymax = ymin * 10;
    }

    const xSpan = (xmax - xmin) || 1e-9;
    const ySpan = (ymax - ymin) || 1e-9;

    const logXmin = isLogX ? Math.log10(xmin) : 0;
    const logXmax = isLogX ? Math.log10(xmax) : 0;
    const logXSpan = (logXmax - logXmin) || 1e-6;

    const logYmin = isLogY ? Math.log10(ymin) : 0;
    const logYmax = isLogY ? Math.log10(ymax) : 0;
    const logYSpan = (logYmax - logYmin) || 1e-6;

    const xUnit = firstTrace?.x_unit || 'с';
    const yUnit = firstTrace?.y_unit || 'В';
    const xLabel = firstTrace?.x_label || 'Время';
    const yLabel = firstTrace?.y_label || 'Напряжение';

    // Ось X и вертикальная сетка
    if (isLogX) {
      const startDec = Math.floor(logXmin);
      const endDec = Math.ceil(logXmax);
      for (let d = startDec; d <= endDec; d++) {
        for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
          const valX = m * Math.pow(10, d);
          if (valX < xmin || valX > xmax) continue;
          const frac = (Math.log10(valX) - logXmin) / logXSpan;
          const gx = Math.round(padLeft + frac * plotW);
          const isMajor = (m === 1);

          if (isMajor || m === 2 || m === 5) {
            elements.push(new fabric.Line([gx, padTop, gx, padTop + plotH], {
              stroke: isMajor ? pal.axis_line : pal.grid_minor,
              strokeWidth: isMajor ? 1.0 : 0.6,
              strokeDashArray: isMajor ? null : [2, 2],
              selectable: false,
            }));
          }

          if (isMajor) {
            elements.push(new fabric.Line([gx, padTop + plotH, gx, padTop + plotH + 5], {
              stroke: pal.axis_line, strokeWidth: 1.2, selectable: false,
            }));
            const lblXStr = formatSi(valX, xUnit, 1);
            elements.push(new fabric.Text(lblXStr, {
              left: gx, top: Math.round(padTop + plotH + 8),
              fontSize: axisFontSize, originX: 'center', fill: pal.text_secondary,
              fontFamily: fontFamily, fontWeight: axisFontWeight, selectable: false
            }));
          }
        }
      }
    } else {
      const divX = 10;
      for (let i = 0; i <= divX; i++) {
        const gx = Math.round(padLeft + (plotW / divX) * i);
        const isCenter = (i === 5);

        elements.push(new fabric.Line([gx, padTop, gx, padTop + plotH], {
          stroke: isCenter ? pal.axis_line : pal.grid_minor,
          strokeWidth: isCenter ? 1.2 : 0.7,
          selectable: false,
        }));

        elements.push(new fabric.Line([gx, padTop + plotH, gx, padTop + plotH + 5], {
          stroke: pal.axis_line, strokeWidth: 1.2, selectable: false,
        }));

        const valX = xmin + (i / divX) * xSpan;
        const lblXStr = i === 0 ? '0' : formatSi(valX, xUnit, 1);
        elements.push(new fabric.Text(lblXStr, {
          left: gx, top: Math.round(padTop + plotH + 8),
          fontSize: axisFontSize, originX: 'center', fill: pal.text_secondary,
          fontFamily: fontFamily, fontWeight: axisFontWeight, selectable: false
        }));
      }
    }

    // Ось Y и горизонтальная сетка
    if (isLogY) {
      const startDec = Math.floor(logYmin);
      const endDec = Math.ceil(logYmax);
      for (let d = startDec; d <= endDec; d++) {
        for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
          const valY = m * Math.pow(10, d);
          if (valY < ymin || valY > ymax) continue;
          const frac = (Math.log10(valY) - logYmin) / logYSpan;
          const gy = Math.round(padTop + plotH - frac * plotH);
          const isMajor = (m === 1);

          if (isMajor || m === 2 || m === 5) {
            elements.push(new fabric.Line([padLeft, gy, padLeft + plotW, gy], {
              stroke: isMajor ? pal.axis_line : pal.grid_minor,
              strokeWidth: isMajor ? 1.0 : 0.6,
              strokeDashArray: isMajor ? null : [2, 2],
              selectable: false,
            }));
          }

          if (isMajor) {
            elements.push(new fabric.Line([padLeft - 5, gy, padLeft, gy], {
              stroke: pal.axis_line, strokeWidth: 1.2, selectable: false,
            }));
            const lblYStr = formatSi(valY, yUnit, 1);
            elements.push(new fabric.Text(lblYStr, {
              left: Math.round(padLeft - 8), top: gy,
              fontSize: axisFontSize, originX: 'right', originY: 'center', fill: pal.text_secondary,
              fontFamily: fontFamily, fontWeight: axisFontWeight, selectable: false
            }));
          }
        }
      }
    } else {
      const divY = Math.max(1, Math.min(20, Math.round((ymax - ymin) / stepY)));
      for (let j = 0; j <= divY; j++) {
        const gy = Math.round(padTop + (plotH / divY) * j);
        const valY = ymax - (j / divY) * ySpan;
        const isCenter = Math.abs(valY) < 1e-6 || (ymin >= 0 && j === divY) || (ymax <= 0 && j === 0);

        elements.push(new fabric.Line([padLeft, gy, padLeft + plotW, gy], {
          stroke: isCenter ? pal.axis_line : pal.grid_minor,
          strokeWidth: isCenter ? 1.2 : 0.7,
          selectable: false,
        }));

        elements.push(new fabric.Line([padLeft - 5, gy, padLeft, gy], {
          stroke: pal.axis_line, strokeWidth: 1.2, selectable: false,
        }));

        const isIntVal = Math.abs(valY - Math.round(valY)) < 1e-5;
        const decimals = (stepY >= 1 && isIntVal) ? 0 : (stepY >= 0.1 ? 1 : 2);
        const lblYStr = formatSi(valY, yUnit, decimals);
        elements.push(new fabric.Text(lblYStr, {
          left: Math.round(padLeft - 8), top: gy,
          fontSize: axisFontSize, originX: 'right', originY: 'center', fill: pal.text_secondary,
          fontFamily: fontFamily, fontWeight: axisFontWeight, selectable: false
        }));
      }
    }

    const axisNameFontSize = Math.max(12, Math.round(axisFontSize * 1.05));
    elements.push(new fabric.Text(`${xLabel} [${xUnit}]`, {
      left: Math.round(padLeft + plotW / 2), top: Math.round(padTop + plotH + axisFontSize + 14),
      fontSize: axisNameFontSize, originX: 'center', fill: pal.text_secondary,
      fontFamily: fontFamily, fontWeight: 'bold', selectable: false
    }));

    elements.push(new fabric.Text(`${yLabel} [${yUnit}]`, {
      left: Math.round(padLeft + 6), top: Math.round(padTop - axisNameFontSize - 8),
      fontSize: axisNameFontSize, fill: pal.text_secondary,
      fontFamily: fontFamily, fontWeight: 'bold', selectable: false
    }));

    let colorIdx = 0;
    let legendOffset = padLeft + plotW - 10;

    for (const tid of traceIds) {
      const trace = state.snapshot?.traces?.[tid];
      if (!trace || !trace.x_data || trace.x_data.length === 0) continue;

      const tColor = trace.color || pal.trace_colors[colorIdx % pal.trace_colors.length];
      colorIdx++;

      const pts = [];
      const xArr = trace.x_data;
      const yArr = trace.y_data;
      const step = Math.max(1, Math.floor(xArr.length / 500));

      for (let i = 0; i < xArr.length; i += step) {
        const curX = xArr[i];
        const curY = yArr[i];
        if (isLogX && curX <= 0) continue;
        if (isLogY && curY <= 0) continue;

        const px = isLogX
          ? padLeft + ((Math.log10(curX) - logXmin) / logXSpan) * plotW
          : padLeft + ((curX - xmin) / xSpan) * plotW;
        const py = isLogY
          ? padTop + plotH - ((Math.log10(curY) - logYmin) / logYSpan) * plotH
          : padTop + plotH - ((curY - ymin) / ySpan) * plotH;

        if (px >= padLeft && px <= padLeft + plotW && py >= padTop && py <= padTop + plotH) {
          pts.push({ x: px, y: py });
        }
      }

      if (pts.length > 1) {
        elements.push(new fabric.Polyline(pts, {
          fill: 'transparent',
          stroke: tColor,
          strokeWidth: 2,
          strokeLineJoin: 'round',
          selectable: false,
        }));
      }

      const legText = new fabric.Text(trace.name || tid, {
        left: Math.round(legendOffset), top: Math.round(padTop - axisNameFontSize - 8),
        fontSize: axisNameFontSize, originX: 'right', fill: tColor,
        fontFamily: fontFamily, fontWeight: 'bold', selectable: false
      });
      legendOffset -= (trace.name.length * (axisNameFontSize * 0.65) + 28);
      elements.push(legText);
    }

    const group = new fabric.Group(elements, {
      left: x, top: y, width: w, height: h,
    });

    group._currentLimits = {
      xmin, xmax, ymin, ymax, xSpan, ySpan, stepY,
      isLogX, isLogY,
      logXmin, logXmax, logXSpan,
      logYmin, logYmax, logYSpan,
      padLeft, padTop, plotW, plotH, xUnit, yUnit
    };

    return group;
  }

  // ── ИНТЕРАКТИВНЫЕ КУРСОРЫ ДЛЯ ГРАФИКА ─────────────────────────────────────
  function createPlotCursors(plotCfg, plotObj, pal) {
    const plotId = plotCfg.widget_id;
    removePlotCursors(plotId);

    const cCfg = plotCfg.binding?.cursors || {};
    const mode = cCfg.mode || 'OFF';
    if (mode === 'OFF') return;

    const lim = plotObj._currentLimits;
    if (!lim) return;

    const plotAbsLeft = plotObj.left + lim.padLeft;
    const plotAbsTop = plotObj.top + lim.padTop;

    state.plotCursors[plotId] = {};

    if (mode === 'X' || mode === 'XY') {
      const x1Val = cCfg.x1 !== undefined
        ? cCfg.x1
        : (lim.isLogX ? Math.pow(10, lim.logXmin + 0.25 * lim.logXSpan) : lim.xmin + 0.25 * lim.xSpan);
      const x2Val = cCfg.x2 !== undefined
        ? cCfg.x2
        : (lim.isLogX ? Math.pow(10, lim.logXmin + 0.75 * lim.logXSpan) : lim.xmin + 0.75 * lim.xSpan);
      cCfg.x1 = x1Val;
      cCfg.x2 = x2Val;

      const x1Frac = lim.isLogX
        ? ((Math.log10(Math.max(1e-12, x1Val)) - lim.logXmin) / lim.logXSpan)
        : ((x1Val - lim.xmin) / lim.xSpan);
      const x2Frac = lim.isLogX
        ? ((Math.log10(Math.max(1e-12, x2Val)) - lim.logXmin) / lim.logXSpan)
        : ((x2Val - lim.xmin) / lim.xSpan);

      const x1Px = Math.round(plotAbsLeft + x1Frac * lim.plotW);
      const x2Px = Math.round(plotAbsLeft + x2Frac * lim.plotW);

      state.plotCursors[plotId].x1 = createSingleXCursor(plotId, 'x1', x1Px, plotAbsTop, lim.plotH, '#00FFFF', 'X1');
      state.plotCursors[plotId].x2 = createSingleXCursor(plotId, 'x2', x2Px, plotAbsTop, lim.plotH, '#00FFFF', 'X2');
    }

    if (mode === 'Y' || mode === 'XY') {
      const y1Val = cCfg.y1 !== undefined
        ? cCfg.y1
        : (lim.isLogY ? Math.pow(10, lim.logYmin + 0.35 * lim.logYSpan) : lim.ymin + 0.35 * lim.ySpan);
      const y2Val = cCfg.y2 !== undefined
        ? cCfg.y2
        : (lim.isLogY ? Math.pow(10, lim.logYmin + 0.65 * lim.logYSpan) : lim.ymin + 0.65 * lim.ySpan);
      cCfg.y1 = y1Val;
      cCfg.y2 = y2Val;

      const y1Frac = lim.isLogY
        ? ((Math.log10(Math.max(1e-12, y1Val)) - lim.logYmin) / lim.logYSpan)
        : ((y1Val - lim.ymin) / lim.ySpan);
      const y2Frac = lim.isLogY
        ? ((Math.log10(Math.max(1e-12, y2Val)) - lim.logYmin) / lim.logYSpan)
        : ((y2Val - lim.ymin) / lim.ySpan);

      const y1Px = Math.round(plotAbsTop + lim.plotH - y1Frac * lim.plotH);
      const y2Px = Math.round(plotAbsTop + lim.plotH - y2Frac * lim.plotH);

      state.plotCursors[plotId].y1 = createSingleYCursor(plotId, 'y1', plotAbsLeft, y1Px, lim.plotW, '#FF00FF', 'Y1');
      state.plotCursors[plotId].y2 = createSingleYCursor(plotId, 'y2', plotAbsLeft, y2Px, lim.plotW, '#FF00FF', 'Y2');
    }

    updateCursorReadouts(cCfg, plotCfg);
    updateCursorInputFields(cCfg, plotCfg);
  }

  function createSingleXCursor(plotId, cursorId, left, top, height, color, label) {
    const line = new fabric.Line([0, 0, 0, height], {
      stroke: color, strokeWidth: 1.6, strokeDashArray: [4, 3], selectable: false
    });

    const flagBox = new fabric.Rect({
      left: -14, top: -18, width: 28, height: 18,
      fill: color, rx: 4, ry: 4, selectable: false
    });

    const flagTxt = new fabric.Text(label, {
      left: 0, top: -17, fontSize: 12, originX: 'center',
      fill: '#000000', fontFamily: 'Segoe UI, sans-serif', fontWeight: 'bold', selectable: false
    });

    const group = new fabric.Group([line, flagBox, flagTxt], {
      left: left, top: top - 18,
      originX: 'center', originY: 'top',
      hasControls: false, hasBorders: false,
      lockMovementY: true,
      hoverCursor: 'ew-resize', moveCursor: 'ew-resize',
    });

    group.isPlotCursor = true;
    group.cursorType = 'X';
    group.cursorId = cursorId;
    group.targetPlotId = plotId;

    state.canvas.add(group);
    return group;
  }

  function createSingleYCursor(plotId, cursorId, left, top, width, color, label) {
    const line = new fabric.Line([0, 0, width, 0], {
      stroke: color, strokeWidth: 1.6, strokeDashArray: [4, 3], selectable: false
    });

    const flagBox = new fabric.Rect({
      left: -28, top: -9, width: 28, height: 18,
      fill: color, rx: 4, ry: 4, selectable: false
    });

    const flagTxt = new fabric.Text(label, {
      left: -14, top: -8, fontSize: 12, originX: 'center',
      fill: '#000000', fontFamily: 'Segoe UI, sans-serif', fontWeight: 'bold', selectable: false
    });

    const group = new fabric.Group([line, flagBox, flagTxt], {
      left: left - 28, top: top,
      originX: 'left', originY: 'center',
      hasControls: false, hasBorders: false,
      lockMovementX: true,
      hoverCursor: 'ns-resize', moveCursor: 'ns-resize',
    });

    group.isPlotCursor = true;
    group.cursorType = 'Y';
    group.cursorId = cursorId;
    group.targetPlotId = plotId;

    state.canvas.add(group);
    return group;
  }

  function removePlotCursors(plotId) {
    if (state.plotCursors[plotId]) {
      Object.values(state.plotCursors[plotId]).forEach(obj => {
        if (obj) state.canvas.remove(obj);
      });
      delete state.plotCursors[plotId];
    }
  }

  function removeAllPlotCursors() {
    Object.keys(state.plotCursors).forEach(pid => removePlotCursors(pid));
  }

  // 4. Плашка инфо курсоров (CURSOR_INFO)
  function createCursorInfoWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const style = cfg.style || {};
    const infoFontSize = style.font_size || 16;
    const titleFontSize = style.title_font_size || 15;
    const fontFamily = style.font_family || 'Consolas, monospace';

    const bg = new fabric.Rect({
      left: 0, top: 0, width: w, height: h,
      fill: pal.bg_card, stroke: pal.border_card, strokeWidth: 1, rx: 6, ry: 6
    });

    const titleStr = cfg.title || 'КУРСОРНЫЕ ИЗМЕРЕНИЯ';
    const title = new fabric.Text(titleStr, {
      left: 14, top: 12, fontSize: titleFontSize, fill: pal.text_primary, fontWeight: 'bold', fontFamily: 'Segoe UI, sans-serif'
    });

    let plotId = cfg.binding?.plot_id;
    let targetPlot = state.template?.widgets?.find(wItem => wItem.widget_id === plotId);
    if (!targetPlot) {
      targetPlot = state.template?.widgets?.find(wItem => wItem.widget_type === 'plot');
      if (targetPlot) {
        plotId = targetPlot.widget_id;
        cfg.binding = cfg.binding || {};
        cfg.binding.plot_id = plotId;
      }
    }

    const lines = [];

    if (targetPlot?.binding?.cursors) {
      const c = targetPlot.binding.cursors;
      const mode = c.mode || 'OFF';
      const tid = c.source || targetPlot.binding?.trace_ids?.[0];
      const trace = tid ? findTrace(state.snapshot, tid) : null;
      const xUnit = trace?.x_unit || 'с';
      const yUnit = trace?.y_unit || 'В';

      if (mode !== 'OFF') {
        const traceLabel = trace?.name || (tid ? tid.toUpperCase() : 'CH1');
        lines.push({ text: `Канал: ${traceLabel}`, color: trace?.color || pal.text_secondary });

        if (mode === 'X' || mode === 'XY') {
          if (c.x1 !== undefined) {
            const y1 = trace ? getTraceYAtX(trace, c.x1) : null;
            const y1Str = y1 !== null ? ` (Y: ${formatSi(y1, yUnit)})` : '';
            lines.push({ text: `X1: ${formatSi(c.x1, xUnit)}${y1Str}`, color: '#00FFFF' });
          }
          if (c.x2 !== undefined) {
            const y2 = trace ? getTraceYAtX(trace, c.x2) : null;
            const y2Str = y2 !== null ? ` (Y: ${formatSi(y2, yUnit)})` : '';
            lines.push({ text: `X2: ${formatSi(c.x2, xUnit)}${y2Str}`, color: '#00FFFF' });
          }
          if (c.x1 !== undefined && c.x2 !== undefined) {
            const dx = Math.abs(c.x2 - c.x1);
            lines.push({ text: `ΔX: ${formatSi(dx, xUnit)}`, color: '#38BDF8' });
            if (xUnit === 'с' || xUnit === 's') {
              lines.push({ text: `1/ΔX: ${dx > 0 ? formatFreq(1 / dx) : '-'}`, color: '#38BDF8' });
            }
          }
        }

        if (mode === 'Y' || mode === 'XY') {
          if (c.y1 !== undefined) lines.push({ text: `Y1: ${formatSi(c.y1, yUnit)}`, color: '#FF00FF' });
          if (c.y2 !== undefined) lines.push({ text: `Y2: ${formatSi(c.y2, yUnit)}`, color: '#FF00FF' });
          if (c.y1 !== undefined && c.y2 !== undefined) {
            const dy = Math.abs(c.y2 - c.y1);
            lines.push({ text: `ΔY: ${formatSi(dy, yUnit)}`, color: '#F43F5E' });
          }
        } else if (mode === 'X' && trace && c.x1 !== undefined && c.x2 !== undefined) {
          const y1 = getTraceYAtX(trace, c.x1);
          const y2 = getTraceYAtX(trace, c.x2);
          if (y1 !== null && y2 !== null) {
            const dy = Math.abs(y2 - y1);
            lines.push({ text: `ΔY: ${formatSi(dy, yUnit)}`, color: '#F43F5E' });
          }
        }
      }
    }

    if (lines.length === 0) {
      lines.push({ text: 'Курсоры не активны', color: pal.text_secondary || '#94A3B8' });
    }

    const elements = [bg, title];
    const lineSpacing = Math.round(infoFontSize * 1.5);
    let currTop = 14 + titleFontSize + 10;

    for (const item of lines) {
      elements.push(new fabric.Text(item.text, {
        left: 16, top: currTop, fontSize: infoFontSize, fill: item.color,
        fontFamily: fontFamily, fontWeight: 'bold'
      }));
      currTop += lineSpacing;
    }

    return new fabric.Group(elements, {
      left: x, top: y, width: w, height: Math.max(h, currTop + 14)
    });
  }

  function updateAllCursorInfoWidgets(plotId) {
    const infos = (state.template?.widgets || []).filter(w => {
      if (w.widget_type !== 'cursor_info') return false;
      return !w.binding?.plot_id || w.binding.plot_id === plotId;
    });
    infos.forEach(infoCfg => {
      refreshWidget(infoCfg.widget_id, false);
    });
  }

  // ── СИНХРОНИЗАЦИЯ ОБЪЕКТОВ С ШАБЛОНОМ ─────────────────────────────────────
  function syncObjectToTemplate(fabricObj) {
    if (!fabricObj || !fabricObj.widgetId || !state.template) return;
    const w = state.template.widgets.find(item => item.widget_id === fabricObj.widgetId);
    if (!w) return;

    w.rect = [
      Math.round(fabricObj.left),
      Math.round(fabricObj.top),
      Math.round(fabricObj.width * (fabricObj.scaleX || 1)),
      Math.round(fabricObj.height * (fabricObj.scaleY || 1)),
    ];
  }

  function replacePlaceholders(text) {
    if (!text || !state.snapshot) return text;
    const vars = state.snapshot.variables || {};
    return text.replace(/\{([a-zA-Z0-9_.]+)\}/g, (match, key) => {
      return vars[key] !== undefined ? vars[key] : match;
    });
  }

  // ── ИНСПЕКТОР СВОЙСТВ (SIDEBAR) ───────────────────────────────────────────
  function onObjectSelected(e) {
    if (e.target) {
      e.target._prevLeft = e.target.left;
      e.target._prevTop = e.target.top;
    }
    const selected = e.selected ? e.selected[0] : null;
    if (selected?.isPlotCursor) {
      const plotObj = state.canvas.getObjects().find(o => o.widgetId === selected.targetPlotId);
      if (plotObj) {
        state.selectedObject = plotObj;
        updateInspectorFromSelectedObject(plotObj);
      }
      return;
    }
    state.selectedObject = selected;
    updateInspectorFromSelectedObject(selected);
  }

  function onSelectionCleared() {
    state.selectedObject = null;
    const lockBtn = document.getElementById('btnLockWidget');
    if (lockBtn) {
      lockBtn.textContent = '🔓';
      lockBtn.classList.remove('active');
    }
    showCanvasPropsPanel();
  }

  function showCanvasPropsPanel() {
    document.getElementById('canvasPropsPanel').classList.add('active');
    document.getElementById('widgetPropsPanel').classList.remove('active');
    document.getElementById('sidebarTitle').textContent = 'Свойства холста';
  }

  function updateInspectorFromSelectedObject(obj) {
    if (!obj || !obj.widgetId) {
      showCanvasPropsPanel();
      return;
    }

    state.isUpdatingUI = true;
    document.getElementById('canvasPropsPanel').classList.remove('active');
    document.getElementById('widgetPropsPanel').classList.add('active');
    document.getElementById('sidebarTitle').textContent = `Виджет: ${obj.widgetType.toUpperCase()}`;

    const cfg = obj.widgetConfig || {};
    document.getElementById('propWidgetId').value = obj.widgetId;
    document.getElementById('propWidgetTitle').value = cfg.title || '';

    document.getElementById('propWidgetX').value = Math.round(obj.left);
    document.getElementById('propWidgetY').value = Math.round(obj.top);
    document.getElementById('propWidgetW').value = Math.round(obj.width * (obj.scaleX || 1));
    document.getElementById('propWidgetH').value = Math.round(obj.height * (obj.scaleY || 1));

    const isLocked = !!cfg.locked;
    const lockChk = document.getElementById('propWidgetLocked');
    if (lockChk) lockChk.checked = isLocked;
    const lockBtn = document.getElementById('btnLockWidget');
    if (lockBtn) {
      lockBtn.textContent = isLocked ? '🔒' : '🔓';
      lockBtn.classList.toggle('active', isLocked);
    }

    document.querySelectorAll('.widget-subprops').forEach(p => p.style.display = 'none');

    if (obj.widgetType === 'text') {
      document.getElementById('textSpecificProps').style.display = 'block';
      document.getElementById('propTextContent').value = cfg.binding?.template_string ?? cfg.style?.text ?? obj.text ?? '';
      document.getElementById('propTextFontSize').value = cfg.style?.font_size || obj.fontSize || 18;
      document.getElementById('propTextColor').value = cfg.style?.text_color || obj.fill || '#FFFFFF';
      document.getElementById('propTextFontFamily').value = cfg.style?.font_family || obj.fontFamily || 'Segoe UI';

      const isBold = (cfg.style?.font_weight === 'bold' || obj.fontWeight === 'bold');
      const isItalic = (cfg.style?.font_style === 'italic' || obj.fontStyle === 'italic');
      document.getElementById('btnTextBold').classList.toggle('active', !!isBold);
      document.getElementById('btnTextItalic').classList.toggle('active', !!isItalic);

      const align = cfg.style?.alignment || obj.textAlign || 'left';
      document.querySelectorAll('#textFormattingGroup .btn-text-align').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-align') === align);
      });
      updatePlaceholderSelectOptions();
    } else if (obj.widgetType === 'math') {
      document.getElementById('mathSpecificProps').style.display = 'block';
      document.getElementById('propMathFormula').value = cfg.style?.formula || '';
      document.getElementById('propMathFontSize').value = cfg.style?.font_size || 24;
      document.getElementById('propMathColor').value = cfg.style?.color || '#00E5FF';
      updateMathPreview(cfg.style?.formula || '');
    } else if (obj.widgetType === 'plot') {
      document.getElementById('plotSpecificProps').style.display = 'block';
      document.getElementById('propPlotAxisFontSize').value = cfg.style?.axis_font_size || 14;
      document.getElementById('propPlotTitleFontSize').value = cfg.style?.title_font_size || 18;
      document.getElementById('propPlotFontFamily').value = cfg.style?.font_family || 'Segoe UI';
      document.getElementById('propPlotAxisBold').checked = cfg.style?.axis_bold !== false;
      const titleAlign = cfg.style?.title_align || 'center';
      document.querySelectorAll('#plotTitleAlignGroup .btn-seg').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-align') === titleAlign);
      });
      updatePlotTracesUI(cfg);
      updatePlotCursorsUI(cfg);
      updatePlotLimitsUI(obj, cfg);
    } else if (obj.widgetType === 'metrics_table') {
      document.getElementById('metricsTableSpecificProps').style.display = 'block';
      document.getElementById('propMetricsFontSize').value = cfg.style?.font_size || 14;
      document.getElementById('propMetricsTitleFontSize').value = cfg.style?.title_font_size || 15;
      updateMetricsTableUI(cfg);
    } else if (obj.widgetType === 'cursor_info') {
      document.getElementById('cursorInfoSpecificProps').style.display = 'block';
      document.getElementById('propCursorInfoFontSize').value = cfg.style?.font_size || 16;
      document.getElementById('propCursorInfoTitleFontSize').value = cfg.style?.title_font_size || 15;
      document.getElementById('propCursorInfoFontFamily').value = cfg.style?.font_family || 'Consolas';
      updateCursorInfoTargetSelect(cfg);
    }

    state.isUpdatingUI = false;
  }

  function updatePlaceholderSelectOptions() {
    const sel = document.getElementById('selectPlaceholder');
    if (!sel) return;
    const vars = state.snapshot?.variables || {};
    sel.innerHTML = '<option value="">-- Выберите переменную --</option>';
    for (const [k, v] of Object.entries(vars)) {
      const opt = document.createElement('option');
      opt.value = `{${k}}`;
      const preview = String(v).length > 26 ? `${String(v).slice(0, 26)}…` : String(v);
      opt.textContent = `{${k}} — ${preview}`;
      sel.appendChild(opt);
    }
  }

  function updateMetricsTableUI(cfg) {
    const listEl = document.getElementById('metricsTableFieldsList');
    if (!listEl) return;
    listEl.innerHTML = '';

    cfg.binding = cfg.binding || {};
    const metrics = state.snapshot?.metrics || {};
    const vars = state.snapshot?.variables || {};
    // Если fields не задан или пуст, по умолчанию считаем выбранными все метрики (как при рендеринге)
    if (!Array.isArray(cfg.binding.fields)) {
      cfg.binding.fields = Object.keys(metrics);
    }
    const selectedFields = cfg.binding.fields;
    const filterText = (document.getElementById('metricsFilterInput')?.value || '').trim().toLowerCase();

    const appendGroup = (groupTitle, entries) => {
      const filtered = entries.filter(([key, label, val]) => {
        if (!filterText) return true;
        return (
          key.toLowerCase().includes(filterText) ||
          label.toLowerCase().includes(filterText) ||
          String(val).toLowerCase().includes(filterText)
        );
      });
      if (filtered.length === 0) return;

      const hdr = document.createElement('div');
      hdr.className = 'metrics-field-group-title';
      hdr.textContent = groupTitle;
      listEl.appendChild(hdr);

      for (const [key, label, val] of filtered) {
        const row = document.createElement('label');
        row.className = 'metrics-field-item';
        const isChecked = selectedFields.includes(key);

        row.innerHTML = `
          <span class="metrics-field-left">
            <input type="checkbox" value="${key}" ${isChecked ? 'checked' : ''}>
            <span class="metrics-field-name" title="${key}">${label}</span>
          </span>
          <span class="metrics-field-val" title="${String(val)}">${String(val)}</span>
        `;

        row.querySelector('input[type="checkbox"]').addEventListener('change', (e) => {
          const idx = cfg.binding.fields.indexOf(key);
          if (e.target.checked) {
            if (idx < 0) cfg.binding.fields.push(key);
          } else {
            if (idx >= 0) cfg.binding.fields.splice(idx, 1);
          }
          refreshWidget(cfg.widget_id, true);
          saveUndoState();
        });

        listEl.appendChild(row);
      }
    };

    const metricEntries = Object.entries(metrics).map(([k, m]) => [
      k,
      m.channel_or_source ? `${m.title} (${m.channel_or_source})` : m.title,
      m.formatted_value,
    ]);
    const varEntries = Object.entries(vars).map(([k, v]) => [
      k,
      VARIABLE_LABELS_RU[k] ? `${VARIABLE_LABELS_RU[k]} (${k})` : k,
      v,
    ]);

    appendGroup('Результаты измерений (Метрики)', metricEntries);
    appendGroup('Метаданные и переменные', varEntries);

    if (listEl.children.length === 0) {
      listEl.innerHTML = '<div style="font-size:12px;color:#94A3B8;padding:8px;">Ничего не найдено</div>';
    }
  }

  function updateMathPreview(formula) {
    const box = document.getElementById('mathPreviewBox');
    try {
      box.innerHTML = katex.renderToString(formula || 'E = mc^2', { displayMode: true, throwOnError: false });
    } catch (e) {
      box.innerHTML = `<span style="color:red">${e.message}</span>`;
    }
  }

  function updatePlotTracesUI(cfg) {
    const listEl = document.getElementById('plotTracesCheckboxes');
    listEl.innerHTML = '';
    const currentTraceIds = cfg.binding?.trace_ids || [];

    if (state.snapshot?.traces) {
      for (const [tid, trace] of Object.entries(state.snapshot.traces)) {
        const row = document.createElement('div');
        row.className = 'trace-row-edit';
        const isChecked = currentTraceIds.includes(tid);

        row.innerHTML = `
          <input type="checkbox" value="${tid}" ${isChecked ? 'checked' : ''} style="cursor:pointer;">
          <span class="color-dot" style="background:${trace.color || '#00E5FF'};flex-shrink:0;"></span>
          <input type="text" class="trace-name-input" value="${trace.name || tid}" title="Отредактируйте название кривой">
        `;

        row.querySelector('input[type="checkbox"]').addEventListener('change', (e) => {
          if (e.target.checked) {
            if (!currentTraceIds.includes(tid)) currentTraceIds.push(tid);
          } else {
            const idx = currentTraceIds.indexOf(tid);
            if (idx >= 0) currentTraceIds.splice(idx, 1);
          }
          cfg.binding = cfg.binding || {};
          cfg.binding.trace_ids = currentTraceIds;
          refreshWidget(cfg.widget_id, true);
          saveUndoState();
        });

        row.querySelector('.trace-name-input').addEventListener('input', (e) => {
          trace.name = e.target.value;
          refreshWidget(cfg.widget_id, true);
        });

        listEl.appendChild(row);
      }
    }
  }

  function updatePlotCursorsUI(cfg) {
    const cCfg = cfg.binding?.cursors || {};
    const mode = cCfg.mode || 'OFF';

    document.querySelectorAll('#cursorModeGroup .btn-seg').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });

    const srcSel = document.getElementById('selectCursorSource');
    srcSel.innerHTML = '';
    const currentSrc = (cCfg.source || cfg.binding?.trace_ids?.[0] || 'ch1').toLowerCase();
    if (state.snapshot?.traces) {
      for (const [tid, trace] of Object.entries(state.snapshot.traces)) {
        const opt = document.createElement('option');
        opt.value = tid;
        opt.textContent = trace.name ? `${tid.toUpperCase()} (${trace.name})` : tid.toUpperCase();
        if (tid.toLowerCase() === currentSrc) opt.selected = true;
        srcSel.appendChild(opt);
      }
    }

    updateCursorReadouts(cCfg, cfg);
    updateCursorInputFields(cCfg, cfg);
  }

  function updateCursorReadouts(cCfg, plotCfg) {
    const x1yEl = document.getElementById('readoutX1Y');
    const x2yEl = document.getElementById('readoutX2Y');
    const dxEl = document.getElementById('readoutDx');
    const invDxEl = document.getElementById('readoutInvDx');
    const dyEl = document.getElementById('readoutDy');

    const mode = cCfg?.mode || 'OFF';
    if (mode === 'OFF') {
      if (x1yEl) x1yEl.textContent = '-';
      if (x2yEl) x2yEl.textContent = '-';
      if (dxEl) dxEl.textContent = '-';
      if (invDxEl) invDxEl.textContent = '-';
      if (dyEl) dyEl.textContent = '-';
      return;
    }

    let boundTrace = null;
    const tid = cCfg?.source || plotCfg?.binding?.trace_ids?.[0];
    if (tid && state.snapshot?.traces) {
      boundTrace = findTrace(state.snapshot, tid);
    }

    const xUnit = boundTrace?.x_unit || 'с';
    const yUnit = boundTrace?.y_unit || 'В';

    if ((mode === 'X' || mode === 'XY') && cCfg.x1 !== undefined && cCfg.x2 !== undefined) {
      const dx = Math.abs(cCfg.x2 - cCfg.x1);
      if (dxEl) dxEl.textContent = formatSi(dx, xUnit);
      if (invDxEl) {
        if (xUnit === 'с' || xUnit === 's') {
          invDxEl.textContent = dx > 0 ? formatFreq(1 / dx) : '-';
        } else {
          invDxEl.textContent = '-';
        }
      }

      if (boundTrace) {
        const yAtX1 = getTraceYAtX(boundTrace, cCfg.x1);
        const yAtX2 = getTraceYAtX(boundTrace, cCfg.x2);
        if (x1yEl) x1yEl.textContent = `${formatSi(cCfg.x1, xUnit)} → ${yAtX1 !== null ? formatSi(yAtX1, yUnit) : '-'}`;
        if (x2yEl) x2yEl.textContent = `${formatSi(cCfg.x2, xUnit)} → ${yAtX2 !== null ? formatSi(yAtX2, yUnit) : '-'}`;
        if (mode === 'X' && yAtX1 !== null && yAtX2 !== null && dyEl) {
          dyEl.textContent = formatSi(Math.abs(yAtX2 - yAtX1), yUnit);
        }
      } else {
        if (x1yEl) x1yEl.textContent = formatSi(cCfg.x1, xUnit);
        if (x2yEl) x2yEl.textContent = formatSi(cCfg.x2, xUnit);
      }
    } else {
      if (x1yEl) x1yEl.textContent = '-';
      if (x2yEl) x2yEl.textContent = '-';
      if (dxEl) dxEl.textContent = '-';
      if (invDxEl) invDxEl.textContent = '-';
    }

    if (mode === 'Y' || mode === 'XY') {
      if (cCfg.y1 !== undefined && cCfg.y2 !== undefined) {
        const dy = Math.abs(cCfg.y2 - cCfg.y1);
        if (dyEl) dyEl.textContent = formatSi(dy, yUnit);
      } else if (dyEl) {
        dyEl.textContent = '-';
      }
    }
  }

  function updateCursorInputFields(cCfg, plotCfg) {
    const x1In = document.getElementById('cursorX1Input');
    const x2In = document.getElementById('cursorX2Input');
    const y1In = document.getElementById('cursorY1Input');
    const y2In = document.getElementById('cursorY2Input');

    let boundTrace = null;
    const tid = cCfg?.source || plotCfg?.binding?.trace_ids?.[0];
    if (tid && state.snapshot?.traces) {
      boundTrace = findTrace(state.snapshot, tid);
    }
    const xUnit = boundTrace?.x_unit || 'с';
    const yUnit = boundTrace?.y_unit || 'В';

    if (x1In) x1In.value = cCfg.x1 !== undefined ? formatSi(cCfg.x1, xUnit) : '';
    if (x2In) x2In.value = cCfg.x2 !== undefined ? formatSi(cCfg.x2, xUnit) : '';
    if (y1In) y1In.value = cCfg.y1 !== undefined ? formatSi(cCfg.y1, yUnit) : '';
    if (y2In) y2In.value = cCfg.y2 !== undefined ? formatSi(cCfg.y2, yUnit) : '';
  }

  function updatePlotLimitsUI(plotObj, cfg) {
    const autoChk = document.getElementById('plotAutoLimits');
    const manSec = document.getElementById('manualLimitsSection');
    const xminIn = document.getElementById('plotXmin');
    const xmaxIn = document.getElementById('plotXmax');
    const yminIn = document.getElementById('plotYmin');
    const ymaxIn = document.getElementById('plotYmax');
    const logXChk = document.getElementById('plotLogX');
    const logYChk = document.getElementById('plotLogY');

    if (logXChk) logXChk.checked = !!cfg.binding?.log_x;
    if (logYChk) logYChk.checked = !!cfg.binding?.log_y;

    const isAuto = cfg.binding?.auto_x !== false && cfg.binding?.auto_y !== false;
    autoChk.checked = isAuto;
    manSec.classList.toggle('disabled', isAuto);

    const lim = plotObj._currentLimits;
    if (lim) {
      xminIn.value = formatSi(lim.xmin, lim.xUnit);
      xmaxIn.value = formatSi(lim.xmax, lim.xUnit);
      const isIntY = Math.abs(lim.ymin - Math.round(lim.ymin)) < 1e-5 && Math.abs(lim.ymax - Math.round(lim.ymax)) < 1e-5;
      const decY = isIntY ? 0 : 2;
      yminIn.value = formatSi(lim.ymin, lim.yUnit, decY);
      ymaxIn.value = formatSi(lim.ymax, lim.yUnit, decY);
    }
  }

  function updateCursorInfoTargetSelect(cfg) {
    const sel = document.getElementById('selectCursorTargetPlot');
    sel.innerHTML = '';
    const plots = (state.template?.widgets || []).filter(w => w.widget_type === 'plot');
    for (const p of plots) {
      const opt = document.createElement('option');
      opt.value = p.widget_id;
      opt.textContent = p.title || p.widget_id;
      if (p.widget_id === cfg.binding?.plot_id) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.onchange = () => {
      cfg.binding = cfg.binding || {};
      cfg.binding.plot_id = sel.value;
      refreshWidget(cfg.widget_id, true);
      saveUndoState();
    };
  }

  function refreshWidget(widgetId, keepSelection = true) {
    const existing = state.canvas.getObjects().find(o => o.widgetId === widgetId);
    if (existing) {
      state.canvas.remove(existing);
    }
    const cfg = state.template.widgets.find(w => w.widget_id === widgetId);
    if (cfg) {
      createFabricWidget(cfg);
      if (keepSelection) {
        const newObj = state.canvas.getObjects().find(o => o.widgetId === widgetId);
        if (newObj) {
          state.canvas.setActiveObject(newObj);
          updateInspectorFromSelectedObject(newObj);
        }
      }
      state.canvas.requestRenderAll();
    }
  }

  // ── ИСТОРИЯ ДЕЙСТВИЙ (UNDO / REDO) ────────────────────────────────────────
  function saveUndoState() {
    if (!state.template) return;
    const jsonStr = JSON.stringify(state.template);
    if (state.undoStack.length > 0 && state.undoStack[state.undoStack.length - 1] === jsonStr) {
      return;
    }
    state.undoStack.push(jsonStr);
    if (state.undoStack.length > state.maxHistory) state.undoStack.shift();
    state.redoStack = [];
  }

  function undo() {
    if (state.undoStack.length <= 1) return;
    const current = state.undoStack.pop();
    state.redoStack.push(current);
    const prev = state.undoStack[state.undoStack.length - 1];
    state.template = JSON.parse(prev);
    applyTemplateToCanvas(state.template);
    fitCanvasToViewport();
    showStatus('Действие отменено');
  }

  function redo() {
    if (state.redoStack.length === 0) return;
    const next = state.redoStack.pop();
    state.undoStack.push(next);
    state.template = JSON.parse(next);
    applyTemplateToCanvas(state.template);
    fitCanvasToViewport();
    showStatus('Действие повторено');
  }

  // ── ДОБАВЛЕНИЕ И УДАЛЕНИЕ ВИДЖЕТОВ ─────────────────────────────────────────
  function addWidget(type) {
    if (!state.template) return;
    const wId = `${type}_${Date.now().toString(36)}`;
    let newWidget = null;

    if (type === 'text') {
      newWidget = {
        widget_id: wId, widget_type: 'text',
        rect: [100, 100, 400, 40], z_order: state.template.widgets.length + 1,
        style: { text: 'Новая текстовая надпись', font_size: 18, text_color: '#F8FAFC' }
      };
    } else if (type === 'math') {
      newWidget = {
        widget_id: wId, widget_type: 'math',
        title: 'ФОРМУЛА',
        rect: [120, 120, 360, 120], z_order: state.template.widgets.length + 1,
        style: { formula: '\\Delta U = U_{\\max} - U_{\\min}', font_size: 22, color: '#00E5FF' }
      };
    } else if (type === 'plot') {
      const allTraces = state.snapshot?.traces ? Object.keys(state.snapshot.traces) : [];
      newWidget = {
        widget_id: wId, widget_type: 'plot',
        title: 'ОСЦИЛЛОГРАММА СИГНАЛА',
        rect: [80, 80, 840, 520], z_order: state.template.widgets.length + 1,
        style: { title_align: 'center', title_font_size: 18 },
        binding: {
          trace_ids: allTraces.slice(0, 2),
          auto_x: true, auto_y: true,
          cursors: { mode: 'XY', source: allTraces[0] || 'ch1' }
        }
      };
    } else if (type === 'metrics_table') {
      const defaultFields = state.snapshot?.metrics ? Object.keys(state.snapshot.metrics) : [];
      newWidget = {
        widget_id: wId, widget_type: 'metrics_table',
        title: 'ПАРАМЕТРЫ И МЕТАДАННЫЕ',
        rect: [140, 140, 480, 360], z_order: state.template.widgets.length + 1,
        style: { show_card: true, font_size: 14, title_font_size: 15 },
        binding: { fields: defaultFields }
      };
    } else if (type === 'cursor_info') {
      const firstPlot = state.template.widgets.find(w => w.widget_type === 'plot');
      newWidget = {
        widget_id: wId, widget_type: 'cursor_info',
        title: 'КУРСОРНЫЕ ИЗМЕРЕНИЯ',
        rect: [140, 140, 360, 140], z_order: state.template.widgets.length + 1,
        binding: { plot_id: firstPlot ? firstPlot.widget_id : '' }
      };
    }

    if (newWidget) {
      state.template.widgets.push(newWidget);
      createFabricWidget(newWidget);
      saveUndoState();

      const fObj = state.canvas.getObjects().find(o => o.widgetId === wId);
      if (fObj) {
        state.canvas.setActiveObject(fObj);
        state.canvas.requestRenderAll();
      }
      showStatus(`Добавлен виджет ${type}`);
    }
  }

  function deleteSelectedWidget() {
    const active = state.canvas.getActiveObject();
    if (!active) return;

    if (active.type === 'activeSelection') {
      active.forEachObject(obj => {
        if (obj.widgetId) {
          if (obj.widgetType === 'plot') removePlotCursors(obj.widgetId);
          state.template.widgets = state.template.widgets.filter(w => w.widget_id !== obj.widgetId);
        }
        state.canvas.remove(obj);
      });
      state.canvas.discardActiveObject();
    } else if (active.widgetId) {
      if (active.widgetType === 'plot') removePlotCursors(active.widgetId);
      state.template.widgets = state.template.widgets.filter(w => w.widget_id !== active.widgetId);
      state.canvas.remove(active);
    }

    state.canvas.requestRenderAll();
    showCanvasPropsPanel();
    saveUndoState();
    showStatus('Виджет удален');
  }

  function recalcZOrders() {
    const objects = state.canvas.getObjects().filter(o => o.widgetId);
    objects.forEach((obj, idx) => {
      const w = state.template.widgets.find(item => item.widget_id === obj.widgetId);
      if (w) w.z_order = idx + 1;
    });
  }

  // ── ГОРЯЧИЕ КЛАВИШИ (С ПОДДЕРЖКОЙ ЛЮБОЙ РАСКЛАДКИ ЧЕРЕЗ e.code) ───────────
  function setupKeyboardShortcuts() {
    window.addEventListener('keydown', (e) => {
      const targetTag = e.target.tagName.toLowerCase();
      const isInput = targetTag === 'input' || targetTag === 'textarea' || targetTag === 'select';

      // 1. Панорамирование по удержанию Пробела (Space + Drag)
      if (e.code === 'Space' && !isInput && !state.isSpacePressed) {
        state.isSpacePressed = true;
        document.getElementById('canvasViewport')?.classList.add('pan-ready');
        return;
      }

      // 2. Закрытие контекстного меню по Escape
      if (e.key === 'Escape') {
        hideContextMenu();
        return;
      }

      // 3. Комбинации с Ctrl / Cmd
      if (e.ctrlKey || e.metaKey) {
        // Отмена (Ctrl+Z) и Повтор (Ctrl+Y / Ctrl+Shift+Z)
        if (e.code === 'KeyZ' || e.key === 'z' || e.key === 'Z' || e.key === 'я' || e.key === 'Я') {
          e.preventDefault();
          if (e.shiftKey) redo(); else undo();
          return;
        }
        if (e.code === 'KeyY' || e.key === 'y' || e.key === 'Y' || e.key === 'н' || e.key === 'Н') {
          e.preventDefault();
          redo();
          return;
        }

        if (!isInput) {
          // Копировать (Ctrl+C)
          if (e.code === 'KeyC' || e.key === 'c' || e.key === 'C' || e.key === 'с' || e.key === 'С') {
            e.preventDefault();
            copySelected();
            return;
          }
          // Вставить (Ctrl+V)
          if (e.code === 'KeyV' || e.key === 'v' || e.key === 'V' || e.key === 'м' || e.key === 'М') {
            e.preventDefault();
            paste();
            return;
          }
          // Дублировать (Ctrl+D)
          if (e.code === 'KeyD' || e.key === 'd' || e.key === 'D' || e.key === 'в' || e.key === 'В') {
            e.preventDefault();
            duplicateSelected();
            return;
          }
          // Переключить сетку (Ctrl+')
          if (e.code === 'Quote' || e.key === '\'' || e.key === 'э' || e.key === 'Э') {
            e.preventDefault();
            toggleGridDisplay();
            return;
          }
        }
      }

      if (isInput) return;

      // 4. Удаление выбранного виджета (Delete / Backspace)
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedWidget();
        return;
      }

      // 5. Точное перемещение стрелками клавиатуры
      const active = state.canvas.getActiveObject();
      if (active && !active.isPlotCursor) {
        if (active.widgetConfig?.locked) return;
        const step = e.shiftKey ? (state.gridSnap ? state.gridSize : 10) : 1;
        if (e.key === 'ArrowLeft') { active.left -= step; e.preventDefault(); }
        else if (e.key === 'ArrowRight') { active.left += step; e.preventDefault(); }
        else if (e.key === 'ArrowUp') { active.top -= step; e.preventDefault(); }
        else if (e.key === 'ArrowDown') { active.top += step; e.preventDefault(); }
        else { return; }

        active.setCoords();
        state.canvas.requestRenderAll();
        if (active.type !== 'activeSelection') {
          syncObjectToTemplate(active);
          updateInspectorFromSelectedObject(active);
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        state.isSpacePressed = false;
        document.getElementById('canvasViewport')?.classList.remove('pan-ready');
        if (state.isPanning) {
          stopPanning();
        }
      }
    });
  }

  // ── НАСТРОЙКА ОБРАБОТЧИКОВ ИНТЕРФЕЙСА (UI EVENTS) ──────────────────────────
  function setupEventListeners() {
    // Зум-кнопки в футере
    document.getElementById('btnZoomOut')?.addEventListener('click', () => setZoomLevel(state.zoomLevel - 0.1));
    document.getElementById('btnZoomIn')?.addEventListener('click', () => setZoomLevel(state.zoomLevel + 0.1));
    document.getElementById('canvasZoomLabel')?.addEventListener('click', () => setZoomLevel(1.0));
    document.getElementById('btnZoomFit')?.addEventListener('click', fitCanvasToViewport);

    // Выбор пресета
    document.getElementById('selectPreset').addEventListener('change', async (e) => {
      const pid = e.target.value;
      if (window.pywebview?.api) {
        const presets = await window.pywebview.api.get_presets();
        const found = presets.find(p => p.preset_id === pid);
        if (found) {
          state.template = found.template;
          applyTemplateToCanvas(state.template);
          saveUndoState();
          fitCanvasToViewport();
        }
      } else {
        showStatus(`Выбран пресет ${pid}`);
      }
    });

    // Выбор темы
    document.getElementById('selectTheme').addEventListener('change', (e) => {
      const theme = e.target.value;
      state.currentTheme = theme;
      if (state.template?.canvas) {
        state.template.canvas.theme = theme;
      }
      applyTemplateToCanvas(state.template);
      saveUndoState();
    });

    // Кнопки добавления виджетов
    document.getElementById('btnAddPlot').addEventListener('click', () => addWidget('plot'));
    document.getElementById('btnAddText').addEventListener('click', () => addWidget('text'));
    document.getElementById('btnAddMath').addEventListener('click', () => addWidget('math'));
    document.getElementById('btnAddMetricsTable')?.addEventListener('click', () => addWidget('metrics_table'));
    document.getElementById('btnAddCursorInfo').addEventListener('click', () => addWidget('cursor_info'));

    // Undo / Redo / Delete
    document.getElementById('btnUndo')?.addEventListener('click', undo);
    document.getElementById('btnRedo')?.addEventListener('click', redo);
    document.getElementById('btnDeleteWidget')?.addEventListener('click', deleteSelectedWidget);
    document.getElementById('btnDeleteSelectedWidget')?.addEventListener('click', deleteSelectedWidget);

    // Буфер обмена (Копировать / Вставить / Дублировать)
    document.getElementById('btnCopyWidget')?.addEventListener('click', copySelected);
    document.getElementById('btnPasteWidget')?.addEventListener('click', paste);
    document.getElementById('btnDuplicateWidget')?.addEventListener('click', duplicateSelected);

    // Блокировка виджета (Lock)
    document.getElementById('btnLockWidget')?.addEventListener('click', () => toggleLockSelectedWidget());
    document.getElementById('propWidgetLocked')?.addEventListener('change', (e) => toggleLockSelectedWidget(e.target.checked));

    // Сетка и привязка к сетке
    document.getElementById('btnToggleGrid')?.addEventListener('click', () => toggleGridDisplay());
    document.getElementById('btnToggleSnap')?.addEventListener('click', () => toggleGridSnap());
    document.getElementById('canvasGridSnap')?.addEventListener('change', (e) => {
      state.gridSnap = e.target.checked;
      document.getElementById('btnToggleSnap')?.classList.toggle('active', state.gridSnap);
      showStatus(`Привязка к сетке: ${state.gridSnap ? 'ВКЛ' : 'ВЫКЛ'}`);
    });
    document.getElementById('canvasGridSize')?.addEventListener('change', (e) => {
      const sz = parseInt(e.target.value) || 20;
      state.gridSize = Math.max(5, Math.min(100, sz));
      updateGridDisplay();
      showStatus(`Шаг сетки: ${state.gridSize} px`);
    });

    // Инструменты выравнивания (Тулбар и Инспектор свойств)
    const alignBindings = [
      { id: 'btnAlignLeft', type: 'left' },
      { id: 'btnAlignCenterH', type: 'centerH' },
      { id: 'btnAlignRight', type: 'right' },
      { id: 'btnAlignTop', type: 'top' },
      { id: 'btnAlignCenterV', type: 'centerV' },
      { id: 'btnAlignBottom', type: 'bottom' },
      { id: 'btnInspAlignLeft', type: 'left' },
      { id: 'btnInspAlignCenterH', type: 'centerH' },
      { id: 'btnInspAlignRight', type: 'right' },
      { id: 'btnInspAlignTop', type: 'top' },
      { id: 'btnInspAlignCenterV', type: 'centerV' },
      { id: 'btnInspAlignBottom', type: 'bottom' },
    ];
    alignBindings.forEach(({ id, type }) => {
      document.getElementById(id)?.addEventListener('click', () => alignSelectedWidget(type));
    });

    // Контекстное меню по правому клику
    document.getElementById('ctxCopy')?.addEventListener('click', () => { hideContextMenu(); copySelected(); });
    document.getElementById('ctxPaste')?.addEventListener('click', () => { hideContextMenu(); paste(); });
    document.getElementById('ctxDuplicate')?.addEventListener('click', () => { hideContextMenu(); duplicateSelected(); });
    document.getElementById('ctxLock')?.addEventListener('click', () => { hideContextMenu(); toggleLockSelectedWidget(); });
    document.getElementById('ctxBringForward')?.addEventListener('click', () => {
      hideContextMenu();
      const active = state.canvas.getActiveObject();
      if (active && active.widgetId) {
        active.bringToFront();
        recalcZOrders();
        state.canvas.requestRenderAll();
        saveUndoState();
        showStatus('Виджет перемещен на передний план');
      }
    });
    document.getElementById('ctxSendBackward')?.addEventListener('click', () => {
      hideContextMenu();
      const active = state.canvas.getActiveObject();
      if (active && active.widgetId) {
        active.sendToBack();
        recalcZOrders();
        state.canvas.requestRenderAll();
        saveUndoState();
        showStatus('Виджет перемещен на задний план');
      }
    });
    document.getElementById('ctxAlignLeft')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('left'); });
    document.getElementById('ctxAlignCenterH')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('centerH'); });
    document.getElementById('ctxAlignRight')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('right'); });
    document.getElementById('ctxAlignTop')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('top'); });
    document.getElementById('ctxAlignCenterV')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('centerV'); });
    document.getElementById('ctxAlignBottom')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('bottom'); });
    document.getElementById('ctxCenter')?.addEventListener('click', () => {
      hideContextMenu();
      alignSelectedWidget('centerH');
      alignSelectedWidget('centerV');
    });
    document.getElementById('ctxDelete')?.addEventListener('click', () => { hideContextMenu(); deleteSelectedWidget(); });

    // Закрытие контекстного меню при клике на любой пункт или в любой области окна
    document.getElementById('contextMenu')?.addEventListener('click', hideContextMenu);
    document.addEventListener('pointerdown', (e) => {
      const menu = document.getElementById('contextMenu');
      if (menu && menu.style.display !== 'none' && !e.target.closest('#contextMenu')) {
        hideContextMenu();
      }
    }, { capture: true });
    window.addEventListener('blur', hideContextMenu);

    // Кнопки Z-индекса (На передний / На задний план)
    document.getElementById('btnBringForward').addEventListener('click', () => {
      const active = state.canvas.getActiveObject();
      if (active && active.widgetId) {
        active.bringToFront();
        recalcZOrders();
        state.canvas.requestRenderAll();
        saveUndoState();
        showStatus('Виджет перемещен на передний план');
      }
    });

    document.getElementById('btnSendBackward').addEventListener('click', () => {
      const active = state.canvas.getActiveObject();
      if (active && active.widgetId) {
        active.sendToBack();
        recalcZOrders();
        state.canvas.requestRenderAll();
        saveUndoState();
        showStatus('Виджет перемещен на задний план');
      }
    });

    // Заголовок виджета (Title)
    document.getElementById('propWidgetTitle').addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (active?.widgetConfig) {
        active.widgetConfig.title = e.target.value;
        refreshWidget(active.widgetId, true);
      }
    });

    // Геометрия выбранного виджета (X, Y, W, H)
    const onWidgetGeometryInput = () => {
      const active = state.canvas.getActiveObject();
      if (!active || !active.widgetConfig) return;
      const xVal = parseFloat(document.getElementById('propWidgetX').value);
      const yVal = parseFloat(document.getElementById('propWidgetY').value);
      const wVal = parseFloat(document.getElementById('propWidgetW').value);
      const hVal = parseFloat(document.getElementById('propWidgetH').value);

      if (!isNaN(xVal)) active.set('left', xVal);
      if (!isNaN(yVal)) active.set('top', yVal);
      if (!isNaN(wVal) && wVal > 10) {
        active.set('width', wVal);
        active.set('scaleX', 1);
      }
      if (!isNaN(hVal) && hVal > 10) {
        active.set('height', hVal);
        active.set('scaleY', 1);
      }
      active.setCoords();
      syncObjectToTemplate(active);

      if (active.widgetType === 'plot') {
        refreshWidget(active.widgetId, true);
      } else {
        state.canvas.requestRenderAll();
      }
      saveUndoState();
    };

    ['propWidgetX', 'propWidgetY', 'propWidgetW', 'propWidgetH'].forEach(id => {
      document.getElementById(id).addEventListener('change', onWidgetGeometryInput);
    });

    // Положение заголовка графика (Left, Center, Right)
    document.querySelectorAll('#plotTitleAlignGroup .btn-seg').forEach(btn => {
      btn.addEventListener('click', () => {
        const align = btn.getAttribute('data-align');
        const active = state.canvas.getActiveObject();
        if (!active || active.widgetType !== 'plot') return;
        active.widgetConfig.style = active.widgetConfig.style || {};
        active.widgetConfig.style.title_align = align;
        document.querySelectorAll('#plotTitleAlignGroup .btn-seg').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        refreshWidget(active.widgetId, true);
        saveUndoState();
      });
    });

    // Режим курсоров (OFF, X, Y, XY)
    document.querySelectorAll('#cursorModeGroup .btn-seg').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        const active = state.canvas.getActiveObject();
        if (!active || active.widgetType !== 'plot') return;
        const cfg = active.widgetConfig;
        cfg.binding = cfg.binding || {};
        cfg.binding.cursors = cfg.binding.cursors || {};
        cfg.binding.cursors.mode = mode;

        document.querySelectorAll('#cursorModeGroup .btn-seg').forEach(b => {
          b.classList.toggle('active', b.getAttribute('data-mode') === mode);
        });

        refreshWidget(cfg.widget_id, true);
        updateCursorReadouts(cfg.binding.cursors, cfg);
        updateCursorInputFields(cfg.binding.cursors, cfg);
        updateAllCursorInfoWidgets(cfg.widget_id);
        saveUndoState();
      });
    });

    // Выбор канала привязки курсоров (CH1, CH2, ...)
    document.getElementById('selectCursorSource')?.addEventListener('change', (e) => {
      let active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'plot') {
        active = state.canvas.getObjects().find(o => o.widgetType === 'plot');
      }
      if (!active || active.widgetType !== 'plot') return;
      const cfg = active.widgetConfig;
      cfg.binding = cfg.binding || {};
      cfg.binding.cursors = cfg.binding.cursors || {};
      cfg.binding.cursors.source = e.target.value;

      updateCursorReadouts(cfg.binding.cursors, cfg);
      updateCursorInputFields(cfg.binding.cursors, cfg);
      updateAllCursorInfoWidgets(cfg.widget_id);
      saveUndoState();
      showStatus(`Канал привязки курсоров: ${e.target.value.toUpperCase()}`);
    });

    // Центрировать курсоры
    document.getElementById('btnCenterCursors').addEventListener('click', () => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'plot') return;
      const cfg = active.widgetConfig;
      const lim = active._currentLimits;
      if (!lim) return;

      cfg.binding = cfg.binding || {};
      cfg.binding.cursors = cfg.binding.cursors || {};
      cfg.binding.cursors.x1 = lim.xmin + 0.3 * lim.xSpan;
      cfg.binding.cursors.x2 = lim.xmin + 0.7 * lim.xSpan;
      cfg.binding.cursors.y1 = lim.ymin + 0.35 * lim.ySpan;
      cfg.binding.cursors.y2 = lim.ymin + 0.65 * lim.ySpan;

      refreshWidget(cfg.widget_id, true);
      updateCursorReadouts(cfg.binding.cursors, cfg);
      updateCursorInputFields(cfg.binding.cursors, cfg);
      updateAllCursorInfoWidgets(cfg.widget_id);
      saveUndoState();
      showStatus('Курсоры центрированы');
    });

    // Ручной ввод координат курсоров с поддержкой инженерного парсера!
    const onCursorCoordInput = () => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'plot') return;
      const cfg = active.widgetConfig;
      cfg.binding = cfg.binding || {};
      cfg.binding.cursors = cfg.binding.cursors || {};
      const cursors = cfg.binding.cursors;

      const x1 = parseEngineeringNumber(document.getElementById('cursorX1Input').value);
      const x2 = parseEngineeringNumber(document.getElementById('cursorX2Input').value);
      const y1 = parseEngineeringNumber(document.getElementById('cursorY1Input').value);
      const y2 = parseEngineeringNumber(document.getElementById('cursorY2Input').value);

      if (x1 !== null) cursors.x1 = x1;
      if (x2 !== null) cursors.x2 = x2;
      if (y1 !== null) cursors.y1 = y1;
      if (y2 !== null) cursors.y2 = y2;

      refreshWidget(cfg.widget_id, true);
      updateCursorReadouts(cursors, cfg);
      updateAllCursorInfoWidgets(cfg.widget_id);
      saveUndoState();
    };

    ['cursorX1Input', 'cursorX2Input', 'cursorY1Input', 'cursorY2Input'].forEach(id => {
      document.getElementById(id).addEventListener('change', onCursorCoordInput);
    });

    // Настройка пределов осей с поддержкой инженерного парсера!
    const autoChk = document.getElementById('plotAutoLimits');
    autoChk.addEventListener('change', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'plot') return;
      const cfg = active.widgetConfig;
      cfg.binding = cfg.binding || {};

      if (e.target.checked) {
        cfg.binding.auto_x = true;
        cfg.binding.auto_y = true;
        delete cfg.binding.xmin;
        delete cfg.binding.xmax;
        delete cfg.binding.ymin;
        delete cfg.binding.ymax;
      } else {
        cfg.binding.auto_x = false;
        cfg.binding.auto_y = false;
        const xmin = parseEngineeringNumber(document.getElementById('plotXmin').value);
        const xmax = parseEngineeringNumber(document.getElementById('plotXmax').value);
        const ymin = parseEngineeringNumber(document.getElementById('plotYmin').value);
        const ymax = parseEngineeringNumber(document.getElementById('plotYmax').value);
        if (xmin !== null) cfg.binding.xmin = xmin;
        if (xmax !== null) cfg.binding.xmax = xmax;
        if (ymin !== null) cfg.binding.ymin = ymin;
        if (ymax !== null) cfg.binding.ymax = ymax;
      }
      refreshWidget(cfg.widget_id, true);
      saveUndoState();
    });

    const onLimitInput = () => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'plot') return;
      const cfg = active.widgetConfig;
      cfg.binding = cfg.binding || {};
      cfg.binding.auto_x = false;
      cfg.binding.auto_y = false;
      autoChk.checked = false;
      document.getElementById('manualLimitsSection').classList.remove('disabled');

      const xmin = parseEngineeringNumber(document.getElementById('plotXmin').value);
      const xmax = parseEngineeringNumber(document.getElementById('plotXmax').value);
      const ymin = parseEngineeringNumber(document.getElementById('plotYmin').value);
      const ymax = parseEngineeringNumber(document.getElementById('plotYmax').value);

      if (xmin !== null) cfg.binding.xmin = xmin;
      if (xmax !== null) cfg.binding.xmax = xmax;
      if (ymin !== null) cfg.binding.ymin = ymin;
      if (ymax !== null) cfg.binding.ymax = ymax;

      refreshWidget(cfg.widget_id, true);
      saveUndoState();
    };

    ['plotXmin', 'plotXmax', 'plotYmin', 'plotYmax'].forEach(id => {
      document.getElementById(id).addEventListener('change', onLimitInput);
    });

    const plotLogX = document.getElementById('plotLogX');
    if (plotLogX) {
      plotLogX.addEventListener('change', (e) => {
        const active = state.canvas.getActiveObject();
        if (!active || active.widgetType !== 'plot') return;
        active.widgetConfig.binding = active.widgetConfig.binding || {};
        active.widgetConfig.binding.log_x = e.target.checked;
        refreshWidget(active.widgetId, true);
        saveUndoState();
      });
    }

    const plotLogY = document.getElementById('plotLogY');
    if (plotLogY) {
      plotLogY.addEventListener('change', (e) => {
        const active = state.canvas.getActiveObject();
        if (!active || active.widgetType !== 'plot') return;
        active.widgetConfig.binding = active.widgetConfig.binding || {};
        active.widgetConfig.binding.log_y = e.target.checked;
        refreshWidget(active.widgetId, true);
        saveUndoState();
      });
    }

    // Ввод формулы KaTeX
    document.getElementById('propMathFormula').addEventListener('input', (e) => {
      const formula = e.target.value;
      updateMathPreview(formula);
      const active = state.canvas.getActiveObject();
      if (active && active.widgetType === 'math') {
        active.widgetConfig.style = active.widgetConfig.style || {};
        active.widgetConfig.style.formula = formula;
        refreshWidget(active.widgetId, true);
      }
    });

    // Настройки формулы: размер шрифта и цвет
    document.getElementById('propMathFontSize').addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'math') return;
      const sz = parseInt(e.target.value) || 24;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.font_size = sz;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    document.getElementById('propMathColor').addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'math') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.color = e.target.value;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    // Настройки обычного текста: ввод, размер, цвет, шрифт, стили
    document.getElementById('propTextContent').addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'text') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.text = e.target.value;
      active.widgetConfig.binding = active.widgetConfig.binding || {};
      active.widgetConfig.binding.template_string = e.target.value;
      active.text = replacePlaceholders(e.target.value);
      state.canvas.requestRenderAll();
      saveUndoState();
    });

    // Настройки таблицы метрик и метаданных
    document.getElementById('metricsFilterInput')?.addEventListener('input', () => {
      const active = state.canvas.getActiveObject();
      if (active && active.widgetType === 'metrics_table') {
        updateMetricsTableUI(active.widgetConfig);
      }
    });

    document.getElementById('btnMetricsSelectAll')?.addEventListener('click', () => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'metrics_table') return;
      const cfg = active.widgetConfig;
      cfg.binding = cfg.binding || {};
      const mKeys = Object.keys(state.snapshot?.metrics || {});
      const vKeys = Object.keys(state.snapshot?.variables || {});
      cfg.binding.fields = [...mKeys, ...vKeys];
      updateMetricsTableUI(cfg);
      refreshWidget(cfg.widget_id, true);
      saveUndoState();
    });

    document.getElementById('btnMetricsOnlyMetrics')?.addEventListener('click', () => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'metrics_table') return;
      const cfg = active.widgetConfig;
      cfg.binding = cfg.binding || {};
      cfg.binding.fields = Object.keys(state.snapshot?.metrics || {});
      updateMetricsTableUI(cfg);
      refreshWidget(cfg.widget_id, true);
      saveUndoState();
    });

    document.getElementById('btnMetricsClearAll')?.addEventListener('click', () => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'metrics_table') return;
      const cfg = active.widgetConfig;
      cfg.binding = cfg.binding || {};
      cfg.binding.fields = [];
      updateMetricsTableUI(cfg);
      refreshWidget(cfg.widget_id, true);
      saveUndoState();
    });

    document.getElementById('propMetricsFontSize')?.addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'metrics_table') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.font_size = parseInt(e.target.value) || 14;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    document.getElementById('propMetricsTitleFontSize')?.addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'metrics_table') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.title_font_size = parseInt(e.target.value) || 15;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    document.getElementById('propTextFontSize').addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'text') return;
      const sz = parseInt(e.target.value) || 18;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.font_size = sz;
      active.set('fontSize', sz);
      state.canvas.requestRenderAll();
      saveUndoState();
    });

    document.getElementById('propTextColor').addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'text') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.text_color = e.target.value;
      active.set('fill', e.target.value);
      state.canvas.requestRenderAll();
      saveUndoState();
    });

    document.getElementById('propTextFontFamily').addEventListener('change', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'text') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.font_family = e.target.value;
      active.set('fontFamily', e.target.value);
      state.canvas.requestRenderAll();
      saveUndoState();
    });

    document.getElementById('btnTextBold').addEventListener('click', () => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'text') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      const cur = active.widgetConfig.style.font_weight === 'bold';
      const newVal = cur ? 'normal' : 'bold';
      active.widgetConfig.style.font_weight = newVal;
      active.set('fontWeight', newVal);
      document.getElementById('btnTextBold').classList.toggle('active', newVal === 'bold');
      state.canvas.requestRenderAll();
      saveUndoState();
    });

    document.getElementById('btnTextItalic').addEventListener('click', () => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'text') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      const cur = active.widgetConfig.style.font_style === 'italic';
      const newVal = cur ? 'normal' : 'italic';
      active.widgetConfig.style.font_style = newVal;
      active.set('fontStyle', newVal);
      document.getElementById('btnTextItalic').classList.toggle('active', newVal === 'italic');
      state.canvas.requestRenderAll();
      saveUndoState();
    });

    document.querySelectorAll('#textFormattingGroup .btn-text-align').forEach(btn => {
      btn.addEventListener('click', () => {
        const align = btn.getAttribute('data-align');
        const active = state.canvas.getActiveObject();
        if (!active || active.widgetType !== 'text') return;
        active.widgetConfig.style = active.widgetConfig.style || {};
        active.widgetConfig.style.alignment = align;
        active.set('textAlign', align);
        document.querySelectorAll('#textFormattingGroup .btn-text-align').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.canvas.requestRenderAll();
        saveUndoState();
      });
    });

    // Настройки шрифтов графика (деления, заголовок, семейство, жирность)
    document.getElementById('propPlotAxisFontSize').addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'plot') return;
      const sz = parseInt(e.target.value) || 14;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.axis_font_size = sz;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    document.getElementById('propPlotTitleFontSize').addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'plot') return;
      const sz = parseInt(e.target.value) || 18;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.title_font_size = sz;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    document.getElementById('propPlotFontFamily').addEventListener('change', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'plot') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.font_family = e.target.value;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    document.getElementById('propPlotAxisBold').addEventListener('change', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'plot') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.axis_bold = e.target.checked;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    // Настройки CURSOR_INFO (шрифт дельт, заголовок, семейство)
    document.getElementById('propCursorInfoFontSize').addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'cursor_info') return;
      const sz = parseInt(e.target.value) || 16;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.font_size = sz;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    document.getElementById('propCursorInfoTitleFontSize').addEventListener('input', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'cursor_info') return;
      const sz = parseInt(e.target.value) || 15;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.title_font_size = sz;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    document.getElementById('propCursorInfoFontFamily').addEventListener('change', (e) => {
      const active = state.canvas.getActiveObject();
      if (!active || active.widgetType !== 'cursor_info') return;
      active.widgetConfig.style = active.widgetConfig.style || {};
      active.widgetConfig.style.font_family = e.target.value;
      refreshWidget(active.widgetId, true);
      saveUndoState();
    });

    // Вставка плейсхолдера
    document.getElementById('selectPlaceholder').addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val) return;
      const txtArea = document.getElementById('propTextContent');
      txtArea.value += ` ${val}`;
      txtArea.dispatchEvent(new Event('input'));
      e.target.value = '';
    });

    // Экспорт и сохранение
    document.getElementById('btnExportPng').addEventListener('click', () => exportFile('png'));
    document.getElementById('btnExportPdf').addEventListener('click', () => exportFile('pdf'));
    document.getElementById('btnCopyClipboard').addEventListener('click', copyClipboard);

    document.getElementById('btnSaveTemplate').addEventListener('click', saveTemplateFile);
    document.getElementById('btnLoadTemplate').addEventListener('click', loadTemplateFile);
  }

  // ── ЭКСПОРТ И БУФЕР ОБМЕНА ────────────────────────────────────────────────
  async function exportFile(fmt) {
    showStatus(`Экспорт в ${fmt.toUpperCase()}...`);
    if (window.pywebview?.api) {
      try {
        const res = await window.pywebview.api.export_file(fmt, state.template);
        if (res.success) {
          showStatus(`Файл сохранен: ${res.path}`);
        } else if (res.canceled) {
          showStatus('Экспорт отменен');
        } else {
          showStatus(`Ошибка: ${res.error}`);
        }
      } catch (e) {
        showStatus(`Ошибка экспорта: ${e.message}`);
      }
    } else {
      const dataUrl = state.canvas.toDataURL({ format: fmt === 'pdf' ? 'png' : fmt });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `report.${fmt === 'pdf' ? 'png' : fmt}`;
      a.click();
      showStatus('Экспорт выполнен через браузер');
    }
  }

  async function copyClipboard() {
    showStatus('Копирование в буфер обмена...');
    if (window.pywebview?.api) {
      try {
        const res = await window.pywebview.api.copy_to_clipboard(state.template);
        if (res.success) {
          showStatus('Скопировано в буфер обмена Windows!');
        } else {
          showStatus(`Ошибка: ${res.error || res.message}`);
        }
      } catch (e) {
        showStatus(`Ошибка: ${e.message}`);
      }
    } else {
      showStatus('Копирование доступно в приложении Export Studio');
    }
  }

  async function saveTemplateFile() {
    if (window.pywebview?.api) {
      const res = await window.pywebview.api.save_template_file(state.template);
      if (res.success) showStatus(`Шаблон сохранен: ${res.path}`);
    } else {
      const blob = new Blob([JSON.stringify(state.template, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'template.json';
      a.click();
    }
  }

  async function loadTemplateFile() {
    if (window.pywebview?.api) {
      const res = await window.pywebview.api.load_template_file();
      if (res.success && res.template) {
        state.template = res.template;
        applyTemplateToCanvas(state.template);
        saveUndoState();
        fitCanvasToViewport();
        showStatus('Шаблон успешно загружен');
      }
    }
  }

  function updateCanvasDimensions(w, h) {
    const origLbl = document.getElementById('canvasSizeLabel');
    if (origLbl) origLbl.textContent = `${w} × ${h} px`;
    const wIn = document.getElementById('canvasWidthInput');
    const hIn = document.getElementById('canvasHeightInput');
    if (wIn) wIn.value = w;
    if (hIn) hIn.value = h;
  }

  function updateThemeSelectorUI() {
    const sel = document.getElementById('selectTheme');
    if (sel) sel.value = state.currentTheme;
    document.body.className = `theme-${state.currentTheme}`;
  }

  function updateSnapshotInfoUI() {
    if (!state.snapshot) return;
    document.getElementById('snapDevice').textContent = `${state.snapshot.device?.vendor || ''} ${state.snapshot.device?.model || ''}`;
    document.getElementById('snapTitle').textContent = state.snapshot.session?.title || '-';
    document.getElementById('snapTracesCount').textContent = Object.keys(state.snapshot.traces || {}).length;
    document.getElementById('snapMetricsCount').textContent = Object.keys(state.snapshot.metrics || {}).length;
  }

  function showStatus(msg) {
    const el = document.getElementById('statusMessage');
    if (el) el.textContent = msg;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();
