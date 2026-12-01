/**
 * Export Studio — Interactive Fabric.js Web Editor Engine
 * Обеспечивает автономное интерактивное редактирование холста с 60+ FPS,
 * осями координат, интерактивными курсорами (X1, X2, Y1, Y2), зуммированием (Fit to Screen / Wheel Zoom),
 * масштабированием курсоров при изменении размера графика, редактированием названий кривых,
 * и универсальным парсером чисел с приставками СИ, запятыми и исправлением опечаток раскладки (ь -> m, r -> к).
 */

(function () {
  'use strict';

  const ES = window.ExportStudio;
  const {
    state,
    DEFAULT_PALETTES,
    createDemoSnapshot,
    getPalette,
    showStatus,
  } = ES;
  const {
    parseSIValue,
    parseEngineeringNumber,
    formatSi,
    calculateAutoYLimits,
    findTrace,
    formatFreq,
    getTraceYAtX,
    replacePlaceholders,
  } = ES.utils;
  const {
    initFabricCanvas,
    setZoomLevel,
    fitCanvasToViewport,
    startPanning,
    doPanning,
    stopPanning,
    applyPanTransform,
    resetPan,
    updateGridDisplay,
    toggleGridDisplay,
    toggleGridSnap,
  } = ES.viewport;
  const {
    toggleLockSelectedWidget,
    copySelected,
    paste,
    duplicateSelected,
    alignSelectedWidget,
    showContextMenu,
    hideContextMenu,
    onObjectScalingHandler,
    updatePlotCursorsDuringScaling,
    onObjectMovingHandler,
    shiftPlotCursors,
    handleSmartGuides,
    renderSmartGuides,
    onObjectModified,
  } = ES.interactions;
  const {
    VARIABLE_LABELS_RU,
    applyTemplateToCanvas,
    createFabricWidget,
    createTextWidget,
    resolveMetricsTableRows,
    createMetricsTableWidget,
    createMathWidget,
    syncObjectToTemplate,
    recalcZOrders,
  } = ES.widgets;
  const { createPlotWidget } = ES.plot;
  const {
    createPlotCursors,
    createSingleXCursor,
    createSingleYCursor,
    removePlotCursors,
    removeAllPlotCursors,
    handlePlotCursorMoving,
    createCursorInfoWidget,
    updateAllCursorInfoWidgets,
  } = ES.cursors;
  const {
    onObjectSelected,
    onSelectionCleared,
    showCanvasPropsPanel,
    updateInspectorFromSelectedObject,
    updateCursorReadouts,
    updateCursorInputFields,
    refreshWidget,
  } = ES.inspector;
  const {
    setupKeyboardShortcuts,
    setupEventListeners,
  } = ES.events;

  // ── ИНИЦИАЛИЗАЦИЯ И СВЯЗЬ С PYWEBVIEW ───────────────────────────────────────
  async function initApp() {
    state.palettes = DEFAULT_PALETTES;
    initFabricCanvas();
    ES.commands?.registerDefaultCommands?.();
    ES.inspector?.register?.();
    ES.layersPanel?.register?.();
    ES.snapshotPanel?.register?.();
    ES.menubar?.init?.();
    ES.toolbar?.init?.();
    setupEventListeners();
    setupKeyboardShortcuts();
    await ES.workbench?.init?.();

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

      await ES.workbench?.loadFromBridge?.();
      applyTemplateToCanvas(state.template);
      saveUndoState();
      updateSnapshotInfoUI();
      ES.snapshotPanel?.refresh?.();
      ES.layersPanel?.refresh?.();
      ES.commands?.refreshStates?.();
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
    ES.snapshotPanel?.refresh?.();
    ES.layersPanel?.refresh?.();
    ES.commands?.refreshStates?.();
    fitCanvasToViewport();
    showStatus('Режим автономной отладки');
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
    ES.commands?.refreshStates?.();
  }

  function undo() {
    if (state.undoStack.length <= 1) return;
    const current = state.undoStack.pop();
    state.redoStack.push(current);
    const prev = state.undoStack[state.undoStack.length - 1];
    state.template = JSON.parse(prev);
    applyTemplateToCanvas(state.template);
    fitCanvasToViewport();
    ES.layersPanel?.refresh?.();
    ES.commands?.refreshStates?.();
    showStatus('Действие отменено');
  }

  function redo() {
    if (state.redoStack.length === 0) return;
    const next = state.redoStack.pop();
    state.undoStack.push(next);
    state.template = JSON.parse(next);
    applyTemplateToCanvas(state.template);
    fitCanvasToViewport();
    ES.layersPanel?.refresh?.();
    ES.commands?.refreshStates?.();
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

  // ── ЭКСПОРТ И БУФЕР ОБМЕНА ────────────────────────────────────────────────
  function captureCanvasDataUrl(multiplier = 1.5) {
    if (!state.canvas) return null;
    const origW = state.template?.canvas?.width || 1920;
    const origH = state.template?.canvas?.height || 1080;
    const prevW = state.canvas.getWidth();
    const prevH = state.canvas.getHeight();
    const prevZoom = state.canvas.getZoom();
    const prevActive = state.canvas.getActiveObject();
    const prevGuides = { x: state.guides?.x ?? null, y: state.guides?.y ?? null };
    const prevActiveIds = prevActive
      ? (prevActive.type === 'activeSelection'
          ? prevActive.getObjects().filter((o) => o.widgetId).map((o) => o.widgetId)
          : (prevActive.widgetId ? [prevActive.widgetId] : []))
      : [];
    const prevGroupId = prevActive?.logicalGroupId || null;

    let dataUrl = null;
    try {
      if (state.guides) {
        state.guides.x = null;
        state.guides.y = null;
      }
      state.canvas.discardActiveObject();
      state.canvas.setDimensions({ width: origW, height: origH });
      state.canvas.setZoom(1);
      state.canvas.renderAll();

      dataUrl = state.canvas.toDataURL({
        format: 'png',
        multiplier,
      });
    } catch (err) {
      console.warn('WYSIWYG toDataURL fallback to Python renderer:', err);
      dataUrl = null;
    } finally {
      state.canvas.setDimensions({ width: prevW, height: prevH });
      state.canvas.setZoom(prevZoom);
      if (state.guides) {
        state.guides.x = prevGuides.x;
        state.guides.y = prevGuides.y;
      }
      if (prevGroupId && ES.interactions?.selectLogicalGroup) {
        ES.interactions.selectLogicalGroup(prevGroupId);
      } else if (prevActiveIds.length > 1) {
        const objs = prevActiveIds
          .map((id) => state.canvas.getObjects().find((o) => o.widgetId === id))
          .filter(Boolean);
        if (objs.length > 1) {
          state.canvas.setActiveObject(new fabric.ActiveSelection(objs, { canvas: state.canvas }));
        }
      } else if (prevActiveIds.length === 1) {
        const obj = state.canvas.getObjects().find((o) => o.widgetId === prevActiveIds[0]);
        if (obj) state.canvas.setActiveObject(obj);
      }
      state.canvas.requestRenderAll();
    }
    return dataUrl;
  }

  async function exportFile(fmt) {
    showStatus(`Экспорт в ${fmt.toUpperCase()}...`);
    const dataUrl = captureCanvasDataUrl(1.5);
    if (window.pywebview?.api) {
      try {
        const res = await window.pywebview.api.export_file(fmt, state.template, null, dataUrl);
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
    } else if (dataUrl) {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `report.${fmt === 'pdf' ? 'png' : fmt}`;
      a.click();
      showStatus('Экспорт выполнен через браузер');
    }
  }

  async function copyClipboard() {
    showStatus('Копирование в буфер обмена...');
    const dataUrl = captureCanvasDataUrl(1.5);
    if (window.pywebview?.api) {
      try {
        const res = await window.pywebview.api.copy_to_clipboard(state.template, dataUrl);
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

  Object.assign(ES, {
    onObjectSelected,
    onSelectionCleared,
    updateInspectorFromSelectedObject,
    saveUndoState,
    undo,
    redo,
    addWidget,
    deleteSelectedWidget,
    createFabricWidget,
    syncObjectToTemplate,
    refreshWidget,
    handlePlotCursorMoving,
    updateCanvasDimensions,
    updateThemeSelectorUI,
    updateCursorReadouts,
    updateCursorInputFields,
    exportFile,
    copyClipboard,
    saveTemplateFile,
    loadTemplateFile,
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();
