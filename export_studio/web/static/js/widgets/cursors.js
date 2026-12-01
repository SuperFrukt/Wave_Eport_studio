/**
 * Export Studio — Интерактивные курсоры графика (неограниченное число X/Y) и виджет Cursor Info
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state } = ES;
  const { formatSi, formatFreq, findTrace, getTraceYAtX } = ES.utils;

  function lineStyleToDashArray(lineStyle) {
    switch (lineStyle) {
      case 'solid':
      case '-':
        return null;
      case 'dotted':
      case ':':
        return [2, 4];
      case 'dashdot':
      case '-.':
        return [10, 4, 2, 4];
      case 'dashed':
      case '--':
      default:
        return [5, 3];
    }
  }

  function ensureCursorItems(plotCfg, lim) {
    if (!plotCfg) return [];
    plotCfg.binding = plotCfg.binding || {};
    plotCfg.binding.cursors = plotCfg.binding.cursors || {};
    const cCfg = plotCfg.binding.cursors;

    if (Array.isArray(cCfg.items)) {
      return cCfg.items;
    }

    const mode = cCfg.mode || 'OFF';
    const items = [];
    const safeLim = lim || {
      xmin: 0, xmax: 0.003, xSpan: 0.003,
      ymin: -2.5, ymax: 2.5, ySpan: 5.0,
      isLogX: false, isLogY: false,
    };

    if (mode === 'X' || mode === 'XY') {
      const x1Val = cCfg.x1 !== undefined
        ? cCfg.x1
        : (safeLim.isLogX ? Math.pow(10, safeLim.logXmin + 0.25 * safeLim.logXSpan) : safeLim.xmin + 0.25 * safeLim.xSpan);
      const x2Val = cCfg.x2 !== undefined
        ? cCfg.x2
        : (safeLim.isLogX ? Math.pow(10, safeLim.logXmin + 0.75 * safeLim.logXSpan) : safeLim.xmin + 0.75 * safeLim.xSpan);
      items.push(
        { id: 'x1', axis: 'X', label: 'X1', value: x1Val, color: cCfg.color || '#00FFFF', line_style: 'dashed', visible: true },
        { id: 'x2', axis: 'X', label: 'X2', value: x2Val, color: cCfg.color || '#00FFFF', line_style: 'dashed', visible: true }
      );
    }

    if (mode === 'Y' || mode === 'XY') {
      const y1Val = cCfg.y1 !== undefined
        ? cCfg.y1
        : (safeLim.isLogY ? Math.pow(10, safeLim.logYmin + 0.35 * safeLim.logYSpan) : safeLim.ymin + 0.35 * safeLim.ySpan);
      const y2Val = cCfg.y2 !== undefined
        ? cCfg.y2
        : (safeLim.isLogY ? Math.pow(10, safeLim.logYmin + 0.65 * safeLim.logYSpan) : safeLim.ymin + 0.65 * safeLim.ySpan);
      items.push(
        { id: 'y1', axis: 'Y', label: 'Y1', value: y1Val, color: '#FF00FF', line_style: 'dashed', visible: true },
        { id: 'y2', axis: 'Y', label: 'Y2', value: y2Val, color: '#FF00FF', line_style: 'dashed', visible: true }
      );
    }

    cCfg.items = items;
    return items;
  }

  function createPlotCursors(plotCfg, plotObj) {
    const plotId = plotCfg.widget_id;
    removePlotCursors(plotId);

    const lim = plotObj?._currentLimits;
    if (!lim) return;

    const items = ensureCursorItems(plotCfg, lim);
    const visibleItems = items.filter((it) => it && it.visible !== false);
    if (visibleItems.length === 0) return;

    const plotAbsLeft = plotObj.left + lim.padLeft;
    const plotAbsTop = plotObj.top + lim.padTop;

    state.plotCursors[plotId] = {};

    visibleItems.forEach((item) => {
      const axis = (item.axis || 'X').toUpperCase();
      const dashArr = lineStyleToDashArray(item.line_style);
      if (axis === 'X') {
        const val = Number.isFinite(item.value) ? item.value : (lim.xmin + 0.5 * lim.xSpan);
        const frac = lim.isLogX
          ? ((Math.log10(Math.max(1e-12, val)) - lim.logXmin) / lim.logXSpan)
          : ((val - lim.xmin) / lim.xSpan);
        const clamped = Math.max(0, Math.min(1, frac));
        const xPx = Math.round(plotAbsLeft + clamped * lim.plotW);
        state.plotCursors[plotId][item.id] = createSingleXCursor(
          plotId, item.id, xPx, plotAbsTop, lim.plotH, item.color || '#00FFFF', item.label || item.id, dashArr
        );
      } else {
        const val = Number.isFinite(item.value) ? item.value : (lim.ymin + 0.5 * lim.ySpan);
        const frac = lim.isLogY
          ? ((Math.log10(Math.max(1e-12, val)) - lim.logYmin) / lim.logYSpan)
          : ((val - lim.ymin) / lim.ySpan);
        const clamped = Math.max(0, Math.min(1, frac));
        const yPx = Math.round(plotAbsTop + lim.plotH - clamped * lim.plotH);
        state.plotCursors[plotId][item.id] = createSingleYCursor(
          plotId, item.id, plotAbsLeft, yPx, lim.plotW, item.color || '#FF00FF', item.label || item.id, dashArr
        );
      }
    });
  }

  function createSingleXCursor(plotId, cursorId, left, top, height, color, label, dashArray) {
    const line = new fabric.Line([0, 0, 0, height], {
      stroke: color,
      strokeWidth: 1.6,
      strokeDashArray: dashArray === undefined ? [5, 3] : dashArray,
      selectable: false,
    });

    const boxW = Math.max(28, String(label).length * 8 + 12);
    const flagBox = new fabric.Rect({
      left: -boxW / 2, top: -18, width: boxW, height: 18,
      fill: color, rx: 4, ry: 4, selectable: false,
    });

    const flagTxt = new fabric.Text(String(label), {
      left: 0, top: -17, fontSize: 12, originX: 'center',
      fill: '#000000', fontFamily: 'Segoe UI, sans-serif', fontWeight: 'bold', selectable: false,
    });

    const group = new fabric.Group([line, flagBox, flagTxt], {
      left, top: top - 18,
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

  function createSingleYCursor(plotId, cursorId, left, top, width, color, label, dashArray) {
    const line = new fabric.Line([0, 0, width, 0], {
      stroke: color,
      strokeWidth: 1.6,
      strokeDashArray: dashArray === undefined ? [5, 3] : dashArray,
      selectable: false,
    });

    const boxW = Math.max(28, String(label).length * 8 + 12);
    const flagBox = new fabric.Rect({
      left: -boxW, top: -9, width: boxW, height: 18,
      fill: color, rx: 4, ry: 4, selectable: false,
    });

    const flagTxt = new fabric.Text(String(label), {
      left: -boxW / 2, top: -8, fontSize: 12, originX: 'center',
      fill: '#000000', fontFamily: 'Segoe UI, sans-serif', fontWeight: 'bold', selectable: false,
    });

    const group = new fabric.Group([line, flagBox, flagTxt], {
      left: left - boxW, top,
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

  function handlePlotCursorMoving(cursorObj) {
    const plotId = cursorObj.targetPlotId;
    const plotW = state.canvas.getObjects().find(o => o.widgetId === plotId);
    if (!plotW || !plotW._currentLimits || !plotW.widgetConfig) return;

    const lim = plotW._currentLimits;
    const plotCfg = plotW.widgetConfig;
    const items = ensureCursorItems(plotCfg, lim);
    const item = items.find((it) => it.id === cursorObj.cursorId);
    if (!item) return;

    const plotAbsLeft = plotW.left + lim.padLeft;
    const plotAbsRight = plotAbsLeft + lim.plotW;
    const plotAbsTop = plotW.top + lim.padTop;
    const plotAbsBottom = plotAbsTop + lim.plotH;

    let newVal = item.value;
    if (cursorObj.cursorType === 'X') {
      if (cursorObj.left < plotAbsLeft) cursorObj.left = plotAbsLeft;
      if (cursorObj.left > plotAbsRight) cursorObj.left = plotAbsRight;
      cursorObj.top = plotAbsTop - 18;

      const ratio = (cursorObj.left - plotAbsLeft) / lim.plotW;
      newVal = lim.isLogX
        ? Math.pow(10, lim.logXmin + ratio * lim.logXSpan)
        : lim.xmin + ratio * (lim.xmax - lim.xmin);
      item.value = newVal;
      if (item.id === 'x1') plotCfg.binding.cursors.x1 = newVal;
      if (item.id === 'x2') plotCfg.binding.cursors.x2 = newVal;
    } else if (cursorObj.cursorType === 'Y') {
      if (cursorObj.top < plotAbsTop) cursorObj.top = plotAbsTop;
      if (cursorObj.top > plotAbsBottom) cursorObj.top = plotAbsBottom;
      const boxW = Math.max(28, String(item.label || item.id).length * 8 + 12);
      cursorObj.left = plotAbsLeft - boxW;

      const ratio = (plotAbsBottom - cursorObj.top) / lim.plotH;
      newVal = lim.isLogY
        ? Math.pow(10, lim.logYmin + ratio * lim.logYSpan)
        : lim.ymin + ratio * (lim.ymax - lim.ymin);
      item.value = newVal;
      if (item.id === 'y1') plotCfg.binding.cursors.y1 = newVal;
      if (item.id === 'y2') plotCfg.binding.cursors.y2 = newVal;
    }

    // Обновляем поле значения в инспекторе без перерисовки DOM списка
    const valInput = document.querySelector(`#plotCursorsList input[data-cursor-val-id="${item.id}"]`);
    if (valInput) {
      const unit = cursorObj.cursorType === 'X' ? (lim.xUnit || 'с') : (lim.yUnit || 'В');
      valInput.value = formatSi(newVal, unit);
    }

    updateAllCursorInfoWidgets(plotId);
    state.canvas.requestRenderAll();
  }

  function createCursorInfoWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const style = cfg.style || {};
    const infoFontSize = style.font_size || 16;
    const titleFontSize = style.title_font_size || 15;
    const fontFamily = style.font_family || 'Consolas, monospace';

    const bg = new fabric.Rect({
      left: 0, top: 0, width: w, height: h,
      fill: pal.bg_card, stroke: pal.border_card, strokeWidth: 1, rx: 6, ry: 6,
    });

    const titleStr = cfg.title || 'КУРСОРНЫЕ ИЗМЕРЕНИЯ';
    const title = new fabric.Text(titleStr, {
      left: 14, top: 12, fontSize: titleFontSize, fill: pal.text_primary,
      fontWeight: 'bold', fontFamily: 'Segoe UI, sans-serif',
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

    if (targetPlot) {
      const plotSnapId = targetPlot.binding?.snapshot_id || cfg.binding?.snapshot_id;
      const tid = targetPlot.binding?.cursors?.source || targetPlot.binding?.trace_ids?.[0];
      let trace = null;
      if (tid) {
        trace = ES.resolveTraceRef
          ? ES.resolveTraceRef(tid, plotSnapId)?.trace
          : findTrace(state.snapshot, tid);
      }
      if (!trace && tid) {
        const targetSnap = (plotSnapId && state.snapshots?.[plotSnapId]?.data) || state.snapshot;
        trace = findTrace(targetSnap, tid);
      }
      const xUnit = trace?.x_unit || 'с';
      const yUnit = trace?.y_unit || 'В';

      const plotObj = state.canvas?.getObjects?.().find((o) => o.widgetId === targetPlot.widget_id);
      const allItems = ensureCursorItems(targetPlot, plotObj?._currentLimits);
      const hasFilter = Array.isArray(cfg.binding?.cursor_ids);
      const enabledIds = hasFilter ? new Set(cfg.binding.cursor_ids) : null;

      const shownCursors = allItems.filter((it) => {
        if (it.visible === false) return false;
        if (enabledIds) return enabledIds.has(it.id);
        return true;
      });

      if (shownCursors.length > 0 || (Array.isArray(cfg.binding?.deltas) && cfg.binding.deltas.length > 0)) {
        const traceLabel = trace?.name || (tid ? String(tid).toUpperCase() : 'CH1');
        lines.push({ text: `Канал: ${traceLabel}`, color: trace?.color || pal.text_secondary });

        const resolveCursorTrace = (it) => {
          const src = it.source;
          if (!src) return { trace, custom: false, label: '' };
          let tr = ES.resolveTraceRef ? ES.resolveTraceRef(src, plotSnapId)?.trace : null;
          if (!tr) {
            const targetSnap = (plotSnapId && state.snapshots?.[plotSnapId]?.data) || state.snapshot;
            tr = findTrace(targetSnap, src);
          }
          const lbl = tr?.name || String(src).toUpperCase();
          return { trace: tr || trace, custom: true, label: lbl };
        };

        shownCursors.forEach((it) => {
          const axis = (it.axis || 'X').toUpperCase();
          const cTr = resolveCursorTrace(it);
          const itemTrace = cTr.trace;
          const itemXUnit = itemTrace?.x_unit || xUnit;
          const itemYUnit = itemTrace?.y_unit || yUnit;
          const srcTag = cTr.custom ? ` [${cTr.label}]` : '';

          if (axis === 'X') {
            const yAt = itemTrace ? getTraceYAtX(itemTrace, it.value) : null;
            const yStr = yAt !== null ? ` (Y: ${formatSi(yAt, itemYUnit)})` : '';
            lines.push({
              text: `${it.label || it.id}${srcTag}: ${formatSi(it.value, itemXUnit)}${yStr}`,
              color: it.color || '#00FFFF',
            });
          } else {
            lines.push({
              text: `${it.label || it.id}${srcTag}: ${formatSi(it.value, itemYUnit)}`,
              color: it.color || '#FF00FF',
            });
          }
        });

        // Дельты между выбранными курсорами
        let deltas = Array.isArray(cfg.binding?.deltas) ? cfg.binding.deltas : null;
        if (!deltas && !hasFilter) {
          // Совместимость со старым режимом: автоматическая дельта между первыми двумя X и Y курсорами
          deltas = [];
          const xCurs = shownCursors.filter((c) => (c.axis || 'X').toUpperCase() === 'X');
          const yCurs = shownCursors.filter((c) => (c.axis || 'X').toUpperCase() === 'Y');
          if (xCurs.length >= 2) deltas.push({ cursor_a: xCurs[0].id, cursor_b: xCurs[1].id, auto: true });
          if (yCurs.length >= 2) deltas.push({ cursor_a: yCurs[0].id, cursor_b: yCurs[1].id, auto: true });
        }

        (deltas || []).forEach((d) => {
          const ca = allItems.find((c) => c.id === d.cursor_a);
          const cb = allItems.find((c) => c.id === d.cursor_b);
          if (!ca || !cb) return;
          const axA = (ca.axis || 'X').toUpperCase();
          const axB = (cb.axis || 'X').toUpperCase();

          const trA = resolveCursorTrace(ca).trace;
          const trB = resolveCursorTrace(cb).trace;
          const pairTag = d.auto ? '' : `(${cb.label || cb.id}-${ca.label || ca.id})`;
          if (axA === 'X' && axB === 'X') {
            const dx = Math.abs(cb.value - ca.value);
            lines.push({ text: `ΔX${pairTag}: ${formatSi(dx, xUnit)}`, color: '#38BDF8' });
            if (xUnit === 'с' || xUnit === 's') {
              lines.push({ text: `1/ΔX${pairTag}: ${dx > 0 ? formatFreq(1 / dx) : '-'}`, color: '#38BDF8' });
            }
            if (trA && trB) {
              const yA = getTraceYAtX(trA, ca.value);
              const yB = getTraceYAtX(trB, cb.value);
              if (yA !== null && yB !== null) {
                lines.push({ text: `ΔY${pairTag}: ${formatSi(Math.abs(yB - yA), yUnit)}`, color: '#F43F5E' });
              }
            }
          } else if (axA === 'Y' && axB === 'Y') {
            const dy = Math.abs(cb.value - ca.value);
            lines.push({ text: `ΔY${pairTag}: ${formatSi(dy, yUnit)}`, color: '#F43F5E' });
          } else {
            // Перекрёстная дельта X ↔ Y: расчёт по координате Y
            const yA = axA === 'Y' ? ca.value : (trA ? getTraceYAtX(trA, ca.value) : null);
            const yB = axB === 'Y' ? cb.value : (trB ? getTraceYAtX(trB, cb.value) : null);
            if (yA !== null && yB !== null) {
              const dy = Math.abs(yB - yA);
              lines.push({ text: `ΔY${pairTag}: ${formatSi(dy, yUnit)}`, color: '#F43F5E' });
            }
          }
        });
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
        fontFamily, fontWeight: 'bold',
      }));
      currTop += lineSpacing;
    }

    return new fabric.Group(elements, {
      left: x, top: y, width: w, height: Math.max(h, currTop + 14),
    });
  }

  function updateAllCursorInfoWidgets(plotId) {
    const infos = (state.template?.widgets || []).filter(w => {
      if (w.widget_type !== 'cursor_info') return false;
      return !w.binding?.plot_id || w.binding.plot_id === plotId;
    });
    infos.forEach(infoCfg => {
      ES.refreshWidget(infoCfg.widget_id, false);
    });
  }

  ES.cursors = {
    lineStyleToDashArray,
    ensureCursorItems,
    createPlotCursors,
    createSingleXCursor,
    createSingleYCursor,
    removePlotCursors,
    removeAllPlotCursors,
    handlePlotCursorMoving,
    createCursorInfoWidget,
    updateAllCursorInfoWidgets,
  };
})();
