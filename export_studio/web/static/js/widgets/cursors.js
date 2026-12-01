/**
 * Export Studio — Интерактивные курсоры графика (X1, X2, Y1, Y2) и виджет Cursor Info
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state } = ES;
  const { formatSi, formatFreq, findTrace, getTraceYAtX } = ES.utils;

  function createPlotCursors(plotCfg, plotObj) {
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

    ES.updateCursorReadouts(cCfg, plotCfg);
    ES.updateCursorInputFields(cCfg, plotCfg);
  }

  function createSingleXCursor(plotId, cursorId, left, top, height, color, label) {
    const line = new fabric.Line([0, 0, 0, height], {
      stroke: color, strokeWidth: 1.6, strokeDashArray: [4, 3], selectable: false,
    });

    const flagBox = new fabric.Rect({
      left: -14, top: -18, width: 28, height: 18,
      fill: color, rx: 4, ry: 4, selectable: false,
    });

    const flagTxt = new fabric.Text(label, {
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

  function createSingleYCursor(plotId, cursorId, left, top, width, color, label) {
    const line = new fabric.Line([0, 0, width, 0], {
      stroke: color, strokeWidth: 1.6, strokeDashArray: [4, 3], selectable: false,
    });

    const flagBox = new fabric.Rect({
      left: -28, top: -9, width: 28, height: 18,
      fill: color, rx: 4, ry: 4, selectable: false,
    });

    const flagTxt = new fabric.Text(label, {
      left: -14, top: -8, fontSize: 12, originX: 'center',
      fill: '#000000', fontFamily: 'Segoe UI, sans-serif', fontWeight: 'bold', selectable: false,
    });

    const group = new fabric.Group([line, flagBox, flagTxt], {
      left: left - 28, top,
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

    ES.updateCursorReadouts(cursors, plotCfg);
    ES.updateCursorInputFields(cursors, plotCfg);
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
