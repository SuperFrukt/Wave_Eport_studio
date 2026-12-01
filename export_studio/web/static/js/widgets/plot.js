/**
 * Export Studio — Виджет графика (оси координат, сетка, шкалы, кривые и легенда)
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state } = ES;
  const { formatSi, calculateAutoYLimits } = ES.utils;

  function lineStyleToDashArray(lineStyle) {
    switch (lineStyle) {
      case 'dashed':
      case '--':
        return [8, 5];
      case 'dotted':
      case ':':
        return [2, 4];
      case 'dashdot':
      case '-.':
        return [10, 4, 2, 4];
      default:
        return null;
    }
  }

  function computePlotLimits(binding, traceIds) {
    const allX = [];
    const allY = [];
    let firstTrace = null;
    const snapId = binding?.snapshot_id;
    const hiddenSet = new Set(binding?.hidden_trace_ids || []);

    for (const tid of traceIds) {
      if (hiddenSet.has(tid)) continue;
      const resolved = ES.resolveTraceRef ? ES.resolveTraceRef(tid, snapId) : { trace: state.snapshot?.traces?.[tid] };
      const tr = resolved?.trace;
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

    return {
      firstTrace,
      xmin, xmax, ymin, ymax, xSpan, ySpan, stepY,
      isLogX, isLogY,
      logXmin, logXmax, logXSpan,
      logYmin, logYmax, logYSpan,
      xUnit: firstTrace?.x_unit || 'с',
      yUnit: firstTrace?.y_unit || 'В',
      xLabel: firstTrace?.x_label || 'Время',
      yLabel: firstTrace?.y_label || 'Напряжение',
    };
  }

  function drawPlotXAxis(elements, lim, geom, pal, fontCfg) {
    const { padLeft, padTop, plotW, plotH } = geom;
    const { axisFontSize, fontFamily, axisFontWeight } = fontCfg;

    if (lim.isLogX) {
      const startDec = Math.floor(lim.logXmin);
      const endDec = Math.ceil(lim.logXmax);
      for (let d = startDec; d <= endDec; d++) {
        for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
          const valX = m * Math.pow(10, d);
          if (valX < lim.xmin || valX > lim.xmax) continue;
          const frac = (Math.log10(valX) - lim.logXmin) / lim.logXSpan;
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
            elements.push(new fabric.Text(formatSi(valX, lim.xUnit, 1), {
              left: gx, top: Math.round(padTop + plotH + 8),
              fontSize: axisFontSize, originX: 'center', fill: pal.text_secondary,
              fontFamily, fontWeight: axisFontWeight, selectable: false,
            }));
          }
        }
      }
      return;
    }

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

      const valX = lim.xmin + (i / divX) * lim.xSpan;
      const lblXStr = i === 0 ? '0' : formatSi(valX, lim.xUnit, 1);
      elements.push(new fabric.Text(lblXStr, {
        left: gx, top: Math.round(padTop + plotH + 8),
        fontSize: axisFontSize, originX: 'center', fill: pal.text_secondary,
        fontFamily, fontWeight: axisFontWeight, selectable: false,
      }));
    }
  }

  function drawPlotYAxis(elements, lim, geom, pal, fontCfg) {
    const { padLeft, padTop, plotW, plotH } = geom;
    const { axisFontSize, fontFamily, axisFontWeight } = fontCfg;

    if (lim.isLogY) {
      const startDec = Math.floor(lim.logYmin);
      const endDec = Math.ceil(lim.logYmax);
      for (let d = startDec; d <= endDec; d++) {
        for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
          const valY = m * Math.pow(10, d);
          if (valY < lim.ymin || valY > lim.ymax) continue;
          const frac = (Math.log10(valY) - lim.logYmin) / lim.logYSpan;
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
            elements.push(new fabric.Text(formatSi(valY, lim.yUnit, 1), {
              left: Math.round(padLeft - 8), top: gy,
              fontSize: axisFontSize, originX: 'right', originY: 'center', fill: pal.text_secondary,
              fontFamily, fontWeight: axisFontWeight, selectable: false,
            }));
          }
        }
      }
      return;
    }

    const divY = Math.max(1, Math.min(20, Math.round((lim.ymax - lim.ymin) / lim.stepY)));
    for (let j = 0; j <= divY; j++) {
      const gy = Math.round(padTop + (plotH / divY) * j);
      const valY = lim.ymax - (j / divY) * lim.ySpan;
      const isCenter = Math.abs(valY) < 1e-6 || (lim.ymin >= 0 && j === divY) || (lim.ymax <= 0 && j === 0);

      elements.push(new fabric.Line([padLeft, gy, padLeft + plotW, gy], {
        stroke: isCenter ? pal.axis_line : pal.grid_minor,
        strokeWidth: isCenter ? 1.2 : 0.7,
        selectable: false,
      }));

      elements.push(new fabric.Line([padLeft - 5, gy, padLeft, gy], {
        stroke: pal.axis_line, strokeWidth: 1.2, selectable: false,
      }));

      const isIntVal = Math.abs(valY - Math.round(valY)) < 1e-5;
      const decimals = (lim.stepY >= 1 && isIntVal) ? 0 : (lim.stepY >= 0.1 ? 1 : 2);
      elements.push(new fabric.Text(formatSi(valY, lim.yUnit, decimals), {
        left: Math.round(padLeft - 8), top: gy,
        fontSize: axisFontSize, originX: 'right', originY: 'center', fill: pal.text_secondary,
        fontFamily, fontWeight: axisFontWeight, selectable: false,
      }));
    }
  }

  function drawPlotTracesAndLegend(elements, traceIds, lim, geom, pal, fontCfg, binding) {
    const { padLeft, padTop, plotW, plotH } = geom;
    const { axisFontSize, fontFamily } = fontCfg;
    const snapId = binding?.snapshot_id;
    const hiddenSet = new Set(binding?.hidden_trace_ids || []);
    const traceStyles = binding?.trace_styles || {};

    let colorIdx = 0;
    const legendItems = [];

    for (const tid of traceIds) {
      if (hiddenSet.has(tid)) continue;
      const resolved = ES.resolveTraceRef
        ? ES.resolveTraceRef(tid, snapId)
        : { trace: state.snapshot?.traces?.[tid], isExternal: false, snapshotName: '' };
      const trace = resolved?.trace;
      if (!trace || !trace.x_data || trace.x_data.length === 0) continue;

      const customStyle = traceStyles[tid] || {};
      const tColor = customStyle.color || trace.color || pal.trace_colors[colorIdx % pal.trace_colors.length];
      const tDash = lineStyleToDashArray(customStyle.line_style || trace.line_style);
      colorIdx++;
      const baseName = trace.name || resolved.traceId || tid;
      const legendName = resolved.isExternal && resolved.snapshotName
        ? `${baseName} [${resolved.snapshotName}]`
        : baseName;
      legendItems.push({ name: legendName, color: tColor, dash: tDash });

      const pts = [];
      const xArr = trace.x_data;
      const yArr = trace.y_data;
      const step = Math.max(1, Math.floor(xArr.length / 500));

      for (let i = 0; i < xArr.length; i += step) {
        const curX = xArr[i];
        const curY = yArr[i];
        if (lim.isLogX && curX <= 0) continue;
        if (lim.isLogY && curY <= 0) continue;

        const px = lim.isLogX
          ? padLeft + ((Math.log10(curX) - lim.logXmin) / lim.logXSpan) * plotW
          : padLeft + ((curX - lim.xmin) / lim.xSpan) * plotW;
        const py = lim.isLogY
          ? padTop + plotH - ((Math.log10(curY) - lim.logYmin) / lim.logYSpan) * plotH
          : padTop + plotH - ((curY - lim.ymin) / lim.ySpan) * plotH;

        if (px >= padLeft && px <= padLeft + plotW && py >= padTop && py <= padTop + plotH) {
          pts.push({ x: px, y: py });
        }
      }

      if (pts.length > 1) {
        elements.push(new fabric.Polyline(pts, {
          fill: 'transparent',
          stroke: tColor,
          strokeWidth: 2,
          strokeDashArray: tDash,
          strokeLineJoin: 'round',
          selectable: false,
        }));
      }
    }

    // Легенда в правом верхнем углу внутри области графика (как при экспорте)
    if (legendItems.length > 0) {
      const legFontSize = Math.max(11, Math.min(14, axisFontSize));
      const rowH = Math.round(legFontSize * 1.65);
      const swatchW = 24;
      const padX = 10;
      const padY = 8;
      const maxChars = Math.max(...legendItems.map((it) => it.name.length));
      const boxW = Math.min(plotW - 24, Math.max(140, Math.round(padX * 2 + swatchW + 10 + maxChars * legFontSize * 0.62)));
      const boxH = padY * 2 + legendItems.length * rowH;
      const boxX = Math.round(padLeft + plotW - boxW - 12);
      const boxY = Math.round(padTop + 12);

      elements.push(new fabric.Rect({
        left: boxX,
        top: boxY,
        width: boxW,
        height: boxH,
        fill: pal.bg_card || '#18181B',
        stroke: pal.border_card || '#27272A',
        strokeWidth: 1,
        rx: 4,
        ry: 4,
        opacity: 0.92,
        selectable: false,
      }));

      legendItems.forEach((it, idx) => {
        const cy = Math.round(boxY + padY + idx * rowH + rowH / 2);
        elements.push(new fabric.Line([boxX + padX, cy, boxX + padX + swatchW, cy], {
          stroke: it.color,
          strokeWidth: 2.5,
          strokeDashArray: it.dash || null,
          selectable: false,
        }));
        elements.push(new fabric.Text(it.name, {
          left: boxX + padX + swatchW + 8,
          top: cy,
          originY: 'center',
          fontSize: legFontSize,
          fill: pal.text_primary || '#F8FAFC',
          fontFamily,
          selectable: false,
        }));
      });
    }
  }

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
    const axisNameFontSize = Math.max(12, Math.round(axisFontSize * 1.05));
    const fontCfg = { axisFontSize, titleFontSize, fontFamily, axisFontWeight, axisNameFontSize };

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
        fontFamily, fontWeight: 'bold', selectable: false,
      }));
    }

    const padTop = titleText ? Math.max(42, titleFontSize + 22) : 34;
    const padBottom = Math.max(54, axisFontSize * 2 + 24);
    const padLeft = Math.max(78, axisFontSize * 4 + 20);
    const padRight = 24;

    const plotW = Math.max(50, w - padLeft - padRight);
    const plotH = Math.max(50, h - padTop - padBottom);
    const geom = { padLeft, padTop, padRight, padBottom, plotW, plotH };

    elements.push(new fabric.Rect({
      left: padLeft, top: padTop, width: plotW, height: plotH,
      fill: pal.plot_bg || '#0A0A0C', stroke: pal.axis_line, strokeWidth: 1.2,
      selectable: false,
    }));

    const lim = computePlotLimits(binding, traceIds);

    drawPlotXAxis(elements, lim, geom, pal, fontCfg);
    drawPlotYAxis(elements, lim, geom, pal, fontCfg);

    elements.push(new fabric.Text(`${lim.xLabel} [${lim.xUnit}]`, {
      left: Math.round(padLeft + plotW / 2), top: Math.round(padTop + plotH + axisFontSize + 14),
      fontSize: axisNameFontSize, originX: 'center', fill: pal.text_secondary,
      fontFamily, fontWeight: 'bold', selectable: false,
    }));

    elements.push(new fabric.Text(`${lim.yLabel} [${lim.yUnit}]`, {
      left: Math.round(padLeft + 6), top: Math.round(padTop - axisNameFontSize - 8),
      fontSize: axisNameFontSize, fill: pal.text_secondary,
      fontFamily, fontWeight: 'bold', selectable: false,
    }));

    drawPlotTracesAndLegend(elements, traceIds, lim, geom, pal, fontCfg, binding);

    const group = new fabric.Group(elements, {
      left: x, top: y, width: w, height: h,
    });

    group._currentLimits = {
      xmin: lim.xmin, xmax: lim.xmax, ymin: lim.ymin, ymax: lim.ymax,
      xSpan: lim.xSpan, ySpan: lim.ySpan, stepY: lim.stepY,
      isLogX: lim.isLogX, isLogY: lim.isLogY,
      logXmin: lim.logXmin, logXmax: lim.logXmax, logXSpan: lim.logXSpan,
      logYmin: lim.logYmin, logYmax: lim.logYmax, logYSpan: lim.logYSpan,
      padLeft, padTop, plotW, plotH,
      xUnit: lim.xUnit, yUnit: lim.yUnit,
    };

    return group;
  }

  ES.plot = {
    computePlotLimits,
    drawPlotXAxis,
    drawPlotYAxis,
    drawPlotTracesAndLegend,
    createPlotWidget,
  };
})();
