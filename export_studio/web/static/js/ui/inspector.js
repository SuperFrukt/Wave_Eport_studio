/**
 * Export Studio — Инспектор свойств (правая панель Sidebar)
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state } = ES;
  const { formatSi, formatFreq, findTrace, getTraceYAtX } = ES.utils;

  const GS = () => ES.groupSelection;
  const commonValue = (items, getter, eqFn) => GS().commonValue(items, getter, eqFn);
  const commonBool = (items, getter) => GS().commonBool(items, getter);
  const commonArrayMembership = (items, arrayGetter, key) => GS().commonArrayMembership(items, arrayGetter, key);

  function onObjectSelected(e) {
    if (e.target) {
      e.target._prevLeft = e.target.left;
      e.target._prevTop = e.target.top;
    }
    const active = state.canvas.getActiveObject();
    if (active && active.type === 'activeSelection') {
      state.selectedObject = active;
      updateInspectorFromSelectedObject(active);
      ES.commands?.refreshStates?.();
      return;
    }
    const selected = e.selected ? e.selected[0] : active;
    if (selected?.isPlotCursor) {
      const plotObj = state.canvas.getObjects().find(o => o.widgetId === selected.targetPlotId);
      if (plotObj) {
        state.selectedObject = plotObj;
        updateInspectorFromSelectedObject(plotObj);
      }
      ES.commands?.refreshStates?.();
      return;
    }
    state.selectedObject = selected;
    updateInspectorFromSelectedObject(selected);
    ES.commands?.refreshStates?.();
  }

  function onSelectionCleared() {
    if (state.canvas?.getActiveObject?.()) return;
    state.selectedObject = null;
    const lockBtn = document.getElementById('btnLockWidget');
    if (lockBtn) {
      lockBtn.textContent = '🔓';
      lockBtn.classList.remove('active');
    }
    showCanvasPropsPanel();
    ES.layersPanel?.refresh?.();
    ES.commands?.refreshStates?.();
  }

  function showCanvasPropsPanel() {
    document.getElementById('canvasPropsPanel').classList.add('active');
    document.getElementById('widgetPropsPanel').classList.remove('active');
    document.getElementById('sidebarTitle').textContent = 'Свойства холста';
  }

  function updateInspectorFromSelectedObject(obj) {
    const groupSec = document.getElementById('groupBoundsSection');
    const gs = GS();

    if (obj && obj.type === 'activeSelection') {
      const members = obj.getObjects().filter((o) => o.widgetId);
      if (members.length === 0) {
        showCanvasPropsPanel();
        return;
      }

      const summary = gs.getSelectionSummary(members);
      state.isUpdatingUI = true;
      document.getElementById('canvasPropsPanel').classList.remove('active');
      document.getElementById('widgetPropsPanel').classList.add('active');
      document.getElementById('sidebarTitle').textContent = obj.logicalGroupId
        ? `Группа (${members.length} эл.)`
        : `Выделено: ${members.length} эл.`;

      if (groupSec) {
        groupSec.style.display = 'block';
        document.getElementById('propGroupX').value = Math.round(obj.left);
        document.getElementById('propGroupY').value = Math.round(obj.top);
        document.getElementById('propGroupW').value = Math.round(obj.width * (obj.scaleX || 1));
        document.getElementById('propGroupH').value = Math.round(obj.height * (obj.scaleY || 1));
      }

      document.getElementById('propWidgetId').value = summary.isSingleType
        ? `Множество ${summary.commonType.toUpperCase()} (${members.length})`
        : `Множество (${members.length})`;
      document.getElementById('propWidgetTitle').value = commonValue(members, (m) => m.widgetConfig?.title || '');

      const getBounds = (m) => ES.interactions?.getObjectCanvasBounds?.(m) || {
        left: m.left,
        top: m.top,
        width: m.width * (m.scaleX || 1),
        height: m.height * (m.scaleY || 1),
      };

      document.getElementById('propWidgetX').value = commonValue(members, (m) => Math.round(getBounds(m).left));
      document.getElementById('propWidgetY').value = commonValue(members, (m) => Math.round(getBounds(m).top));
      document.getElementById('propWidgetW').value = commonValue(members, (m) => Math.round(getBounds(m).width));
      document.getElementById('propWidgetH').value = commonValue(members, (m) => Math.round(getBounds(m).height));

      const lockedState = commonBool(members, (m) => Boolean(m.widgetConfig?.locked));
      const lockChk = document.getElementById('propWidgetLocked');
        gs.setCheckboxWithMixed(lockChk, lockedState);

        const lockBtn = document.getElementById('btnLockWidget');
        if (lockBtn) {
          const allLocked = lockedState.value && !lockedState.mixed;
          lockBtn.textContent = allLocked ? '🔒' : '🔓';
          lockBtn.classList.toggle('active', allLocked);
        }

          document.querySelectorAll('.widget-subprops').forEach((p) => { p.style.display = 'none'; });

          if (summary.isSingleType) {
            populateTypeSpecificInspector(summary.commonType, members);
          } else {
            updateSharedStylePropsUI(members, summary.sharedCapabilities);
          }

          state.isUpdatingUI = false;
          return;
        }

        if (!obj || !obj.widgetId) {
          showCanvasPropsPanel();
          return;
        }

        if (groupSec) groupSec.style.display = 'none';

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
        if (lockChk) {
          lockChk.checked = isLocked;
          lockChk.indeterminate = false;
        }
        const lockBtn = document.getElementById('btnLockWidget');
        if (lockBtn) {
          lockBtn.textContent = isLocked ? '🔒' : '🔓';
          lockBtn.classList.toggle('active', isLocked);
        }

        document.querySelectorAll('.widget-subprops').forEach(p => { p.style.display = 'none'; });
        populateTypeSpecificInspector(obj.widgetType, [obj]);

          state.isUpdatingUI = false;
        }

        function updateSharedStylePropsUI(members, caps) {
          const sec = document.getElementById('groupSharedStyleProps');
          if (!sec || !caps || caps.length === 0) return;
          const gs = GS();
          sec.style.display = 'block';

          const fontSizeRow = document.getElementById('sharedPropFontSizeRow');
          if (fontSizeRow) {
            const has = caps.includes('font_size');
            fontSizeRow.style.display = has ? '' : 'none';
            if (has) {
              document.getElementById('propSharedFontSize').value = commonValue(members, gs.getSharedFontSize);
            }
          }

          const titleFontSizeRow = document.getElementById('sharedPropTitleFontSizeRow');
          if (titleFontSizeRow) {
            const has = caps.includes('title_font_size');
            titleFontSizeRow.style.display = has ? '' : 'none';
            if (has) {
              document.getElementById('propSharedTitleFontSize').value = commonValue(members, gs.getSharedTitleFontSize);
            }
          }

          const fontFamilyRow = document.getElementById('sharedPropFontFamilyRow');
          if (fontFamilyRow) {
            const has = caps.includes('font_family');
            fontFamilyRow.style.display = has ? '' : 'none';
            if (has) {
              gs.setSelectValueWithMixed(
                document.getElementById('propSharedFontFamily'),
                commonValue(members, gs.getSharedFontFamily)
              );
            }
          }

          const colorRow = document.getElementById('sharedPropColorRow');
          if (colorRow) {
            const has = caps.includes('color');
            colorRow.style.display = has ? '' : 'none';
            if (has) {
              gs.setColorInputWithMixed(
                document.getElementById('propSharedColor'),
                commonValue(members, gs.getSharedColor)
              );
            }
          }
        }

        function populateTypeSpecificInspector(widgetType, members) {
          const gs = GS();
          if (widgetType === 'text') {
            document.getElementById('textSpecificProps').style.display = 'block';
            document.getElementById('propTextContent').value = commonValue(
              members,
              (m) => m.widgetConfig?.binding?.template_string ?? m.widgetConfig?.style?.text ?? m.text ?? ''
            );
            document.getElementById('propTextFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.font_size || m.fontSize || 18
            );
            gs.setColorInputWithMixed(
              document.getElementById('propTextColor'),
              commonValue(members, (m) => m.widgetConfig?.style?.text_color || m.fill || '#FFFFFF')
            );
            gs.setSelectValueWithMixed(
              document.getElementById('propTextFontFamily'),
              commonValue(members, (m) => m.widgetConfig?.style?.font_family || m.fontFamily || 'Segoe UI')
            );

            const boldState = commonBool(members, (m) => m.widgetConfig?.style?.font_weight === 'bold' || m.fontWeight === 'bold');
            const italicState = commonBool(members, (m) => m.widgetConfig?.style?.font_style === 'italic' || m.fontStyle === 'italic');
            gs.setToggleButtonWithMixed(document.getElementById('btnTextBold'), boldState);
            gs.setToggleButtonWithMixed(document.getElementById('btnTextItalic'), italicState);

            const align = commonValue(members, (m) => m.widgetConfig?.style?.alignment || m.textAlign || 'left');
            document.querySelectorAll('#textFormattingGroup .btn-text-align').forEach(btn => {
              btn.classList.toggle('active', align !== gs.MIXED_VALUE && btn.getAttribute('data-align') === align);
            });
            updatePlaceholderSelectOptions();
          } else if (widgetType === 'math') {
            document.getElementById('mathSpecificProps').style.display = 'block';
            const formula = commonValue(members, (m) => m.widgetConfig?.style?.formula || '');
            document.getElementById('propMathFormula').value = formula;
            document.getElementById('propMathFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.font_size || 24
            );
            gs.setColorInputWithMixed(
              document.getElementById('propMathColor'),
              commonValue(members, (m) => m.widgetConfig?.style?.color || '#00E5FF')
            );
            updateMathPreview(formula);
          } else if (widgetType === 'plot') {
            document.getElementById('plotSpecificProps').style.display = 'block';
            document.getElementById('propPlotAxisFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.axis_font_size || 14
            );
            document.getElementById('propPlotTitleFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.title_font_size || 18
            );
            gs.setSelectValueWithMixed(
              document.getElementById('propPlotFontFamily'),
              commonValue(members, (m) => m.widgetConfig?.style?.font_family || 'Segoe UI')
            );
            gs.setCheckboxWithMixed(
              document.getElementById('propPlotAxisBold'),
              commonBool(members, (m) => m.widgetConfig?.style?.axis_bold !== false)
            );
            const titleAlign = commonValue(members, (m) => m.widgetConfig?.style?.title_align || 'center');
            document.querySelectorAll('#plotTitleAlignGroup .btn-seg').forEach(btn => {
              btn.classList.toggle('active', titleAlign !== gs.MIXED_VALUE && btn.getAttribute('data-align') === titleAlign);
            });
            updatePlotTracesUI(members);
            updatePlotCursorsUI(members);
            updatePlotLimitsUI(members);
          } else if (widgetType === 'metrics_table') {
            document.getElementById('metricsTableSpecificProps').style.display = 'block';
            document.getElementById('propMetricsFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.font_size || 14
            );
            document.getElementById('propMetricsTitleFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.title_font_size || 15
            );
            updateMetricsTableUI(members);
          } else if (widgetType === 'cursor_info') {
            document.getElementById('cursorInfoSpecificProps').style.display = 'block';
            document.getElementById('propCursorInfoFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.font_size || 16
            );
            document.getElementById('propCursorInfoTitleFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.title_font_size || 15
            );
            gs.setSelectValueWithMixed(
              document.getElementById('propCursorInfoFontFamily'),
              commonValue(members, (m) => m.widgetConfig?.style?.font_family || 'Consolas')
            );
            updateCursorInfoTargetSelect(members);
          }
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

          function normalizeMembers(cfgOrMembers) {
            if (Array.isArray(cfgOrMembers)) return cfgOrMembers;
            if (cfgOrMembers && cfgOrMembers.widgetId) return [cfgOrMembers];
            if (cfgOrMembers && cfgOrMembers.widget_id) {
              const obj = state.canvas?.getObjects?.().find((o) => o.widgetId === cfgOrMembers.widget_id);
              return obj ? [obj] : [{ widgetId: cfgOrMembers.widget_id, widgetType: cfgOrMembers.widget_type, widgetConfig: cfgOrMembers }];
            }
            return [];
          }

          function updateMetricsTableUI(cfgOrMembers) {
            const listEl = document.getElementById('metricsTableFieldsList');
            if (!listEl) return;
            listEl.innerHTML = '';

            const members = normalizeMembers(cfgOrMembers);
            if (members.length === 0) return;

            const metrics = state.snapshot?.metrics || {};
            const vars = state.snapshot?.variables || {};
            const defaultMetricKeys = Object.keys(metrics);
            members.forEach((m) => {
              m.widgetConfig = m.widgetConfig || {};
              m.widgetConfig.binding = m.widgetConfig.binding || {};
              if (!Array.isArray(m.widgetConfig.binding.fields)) {
                m.widgetConfig.binding.fields = defaultMetricKeys.slice();
              }
            });

            const filterText = (document.getElementById('metricsFilterInput')?.value || '').trim().toLowerCase();
            const varLabelsRu = ES.widgets.VARIABLE_LABELS_RU || {};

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
                const chkState = commonArrayMembership(members, (m) => m.widgetConfig?.binding?.fields || [], key);

                row.innerHTML = `
          <span class="metrics-field-left">
            <input type="checkbox" value="${key}">
            <span class="metrics-field-name" title="${key}">${label}</span>
          </span>
          <span class="metrics-field-val" title="${String(val)}">${String(val)}</span>
        `;

                  const chk = row.querySelector('input[type="checkbox"]');
                  GS().setCheckboxWithMixed(chk, chkState);

                  chk.addEventListener('change', (e) => {
                    const checked = e.target.checked;
                    GS().applyToActive((m) => {
                      m.widgetConfig.binding = m.widgetConfig.binding || {};
                      if (!Array.isArray(m.widgetConfig.binding.fields)) {
                        m.widgetConfig.binding.fields = defaultMetricKeys.slice();
                      }
                      const idx = m.widgetConfig.binding.fields.indexOf(key);
                      if (checked) {
                        if (idx < 0) m.widgetConfig.binding.fields.push(key);
                      } else {
                        if (idx >= 0) m.widgetConfig.binding.fields.splice(idx, 1);
                      }
                      return 'rebuild';
                    }, { expectedType: 'metrics_table', rebuild: true });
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
                varLabelsRu[k] ? `${varLabelsRu[k]} (${k})` : k,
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
              if (formula === GS().MIXED_VALUE) {
                box.innerHTML = '<span style="color:#94A3B8;font-size:12px;">Разные формулы (*)</span>';
                return;
              }
              try {
                box.innerHTML = katex.renderToString(formula || 'E = mc^2', { displayMode: true, throwOnError: false });
              } catch (e) {
                box.innerHTML = `<span style="color:red">${e.message}</span>`;
              }
            }

              function updatePlotTracesUI(cfgOrMembers) {
                const listEl = document.getElementById('plotTracesCheckboxes');
                listEl.innerHTML = '';
                const members = normalizeMembers(cfgOrMembers);
                if (members.length === 0) return;

                if (state.snapshot?.traces) {
                  for (const [tid, trace] of Object.entries(state.snapshot.traces)) {
                    const row = document.createElement('div');
                    row.className = 'trace-row-edit';
                    const chkState = commonArrayMembership(members, (m) => m.widgetConfig?.binding?.trace_ids || [], tid);

                    row.innerHTML = `
          <input type="checkbox" value="${tid}" style="cursor:pointer;">
          <span class="color-dot" style="background:${trace.color || '#00E5FF'};flex-shrink:0;"></span>
          <input type="text" class="trace-name-input" value="${trace.name || tid}" title="Отредактируйте название кривой">
        `;

                      const chk = row.querySelector('input[type="checkbox"]');
                      GS().setCheckboxWithMixed(chk, chkState);

                      chk.addEventListener('change', (e) => {
                        const checked = e.target.checked;
                        GS().applyToActive((m) => {
                          m.widgetConfig.binding = m.widgetConfig.binding || {};
                          const arr = m.widgetConfig.binding.trace_ids || [];
                          if (checked) {
                            if (!arr.includes(tid)) arr.push(tid);
                          } else {
                            const idx = arr.indexOf(tid);
                            if (idx >= 0) arr.splice(idx, 1);
                          }
                          m.widgetConfig.binding.trace_ids = arr;
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true });
                      });

                      row.querySelector('.trace-name-input').addEventListener('input', (e) => {
                        trace.name = e.target.value;
                        GS().applyToActive(() => 'rebuild', { expectedType: 'plot', rebuild: true, saveUndo: false });
                      });

                      listEl.appendChild(row);
                    }
    }
                }

                  function updatePlotCursorsUI(cfgOrMembers) {
                    const members = normalizeMembers(cfgOrMembers);
                    if (members.length === 0) return;
                    const gs = GS();

                    const mode = commonValue(members, (m) => m.widgetConfig?.binding?.cursors?.mode || 'OFF');
                    document.querySelectorAll('#cursorModeGroup .btn-seg').forEach(btn => {
                      btn.classList.toggle('active', mode !== gs.MIXED_VALUE && btn.getAttribute('data-mode') === mode);
                    });

                    const srcSel = document.getElementById('selectCursorSource');
                    srcSel.innerHTML = '';
                    const currentSrc = commonValue(members, (m) => {
                      const c = m.widgetConfig?.binding?.cursors || {};
                      return (c.source || m.widgetConfig?.binding?.trace_ids?.[0] || 'ch1').toLowerCase();
                    });

                    if (state.snapshot?.traces) {
                      for (const [tid, trace] of Object.entries(state.snapshot.traces)) {
                        const opt = document.createElement('option');
                        opt.value = tid;
                        opt.textContent = trace.name ? `${tid.toUpperCase()} (${trace.name})` : tid.toUpperCase();
                        srcSel.appendChild(opt);
                      }
                    }
                    gs.setSelectValueWithMixed(srcSel, currentSrc);

                    if (members.length === 1) {
                      const cfg = members[0].widgetConfig || {};
                      updateCursorReadouts(cfg.binding?.cursors || {}, cfg);
                      updateCursorInputFields(cfg.binding?.cursors || {}, cfg);
                    } else {
                      updateCursorReadoutsMulti(members);
                      updateCursorInputFieldsMulti(members);
                    }
                  }

                  function updateCursorReadoutsMulti(members) {
                    const ids = ['readoutX1Y', 'readoutX2Y', 'readoutDx', 'readoutInvDx', 'readoutDy'];
                    const allOff = members.every((m) => (m.widgetConfig?.binding?.cursors?.mode || 'OFF') === 'OFF');
                    ids.forEach((id) => {
                      const el = document.getElementById(id);
                      if (el) el.textContent = allOff ? '-' : '*';
                    });
                  }

                  function updateCursorInputFieldsMulti(members) {
                    const gs = GS();
                    const getUnit = (m, axis) => {
                      const cfg = m.widgetConfig || {};
                      const tid = cfg.binding?.cursors?.source || cfg.binding?.trace_ids?.[0];
                      const tr = tid && state.snapshot?.traces ? findTrace(state.snapshot, tid) : null;
                      return axis === 'x' ? (tr?.x_unit || 'с') : (tr?.y_unit || 'В');
                    };
                    const fields = [
                      ['cursorX1Input', 'x1', 'x'],
                      ['cursorX2Input', 'x2', 'x'],
                      ['cursorY1Input', 'y1', 'y'],
                      ['cursorY2Input', 'y2', 'y'],
                    ];
                    fields.forEach(([elId, key, axis]) => {
                      const el = document.getElementById(elId);
                      if (!el) return;
                      const val = commonValue(members, (m) => {
                        const v = m.widgetConfig?.binding?.cursors?.[key];
                        return v !== undefined ? formatSi(v, getUnit(m, axis)) : '';
                      });
                      el.value = val === gs.MIXED_VALUE ? '*' : val;
                    });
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

                    function updatePlotLimitsUI(plotObjOrMembers) {
                      const members = normalizeMembers(plotObjOrMembers);
                      if (members.length === 0) return;
                      const gs = GS();

                      const autoChk = document.getElementById('plotAutoLimits');
                      const manSec = document.getElementById('manualLimitsSection');
                      const xminIn = document.getElementById('plotXmin');
                      const xmaxIn = document.getElementById('plotXmax');
                      const yminIn = document.getElementById('plotYmin');
                      const ymaxIn = document.getElementById('plotYmax');
                      const logXChk = document.getElementById('plotLogX');
                      const logYChk = document.getElementById('plotLogY');

                      gs.setCheckboxWithMixed(logXChk, commonBool(members, (m) => Boolean(m.widgetConfig?.binding?.log_x)));
                      gs.setCheckboxWithMixed(logYChk, commonBool(members, (m) => Boolean(m.widgetConfig?.binding?.log_y)));

                      const autoState = commonBool(
                        members,
                        (m) => m.widgetConfig?.binding?.auto_x !== false && m.widgetConfig?.binding?.auto_y !== false
                      );
                      gs.setCheckboxWithMixed(autoChk, autoState);
                      manSec.classList.toggle('disabled', !autoState.mixed && autoState.value);

                      const fmtLim = (m, key, isY) => {
                        const lim = m._currentLimits;
                        if (!lim) return '';
                        if (isY) {
                          const isIntY = Math.abs(lim.ymin - Math.round(lim.ymin)) < 1e-5 && Math.abs(lim.ymax - Math.round(lim.ymax)) < 1e-5;
                          return formatSi(lim[key], lim.yUnit, isIntY ? 0 : 2);
                        }
                        return formatSi(lim[key], lim.xUnit);
                      };

                      xminIn.value = commonValue(members, (m) => fmtLim(m, 'xmin', false));
                      xmaxIn.value = commonValue(members, (m) => fmtLim(m, 'xmax', false));
                      yminIn.value = commonValue(members, (m) => fmtLim(m, 'ymin', true));
                      ymaxIn.value = commonValue(members, (m) => fmtLim(m, 'ymax', true));
                    }

                      function updateCursorInfoTargetSelect(cfgOrMembers) {
                        const members = normalizeMembers(cfgOrMembers);
                        if (members.length === 0) return;
                        const gs = GS();
                        const sel = document.getElementById('selectCursorTargetPlot');
                        sel.innerHTML = '';
                        const plots = (state.template?.widgets || []).filter(w => w.widget_type === 'plot');
                        for (const p of plots) {
                          const opt = document.createElement('option');
                          opt.value = p.widget_id;
                          opt.textContent = p.title || p.widget_id;
                          sel.appendChild(opt);
                        }
                        const commonTarget = commonValue(members, (m) => m.widgetConfig?.binding?.plot_id || '');
                        gs.setSelectValueWithMixed(sel, commonTarget);
                        sel.onchange = () => {
                          const val = sel.value;
                          if (!val || val === gs.MIXED_VALUE) return;
                          gs.applyToActive((m) => {
                            m.widgetConfig.binding = m.widgetConfig.binding || {};
                            m.widgetConfig.binding.plot_id = val;
                            return 'rebuild';
                          }, { expectedType: 'cursor_info', rebuild: true });
                        };
                      }

                      function refreshWidget(widgetId, keepSelection = true) {
                        const existing = state.canvas.getObjects().find(o => o.widgetId === widgetId);
                        if (existing) {
                          state.canvas.remove(existing);
                        }
                        const cfg = state.template.widgets.find(w => w.widget_id === widgetId);
                        if (cfg) {
                          ES.widgets.createFabricWidget(cfg);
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

                      function register() {
                        if (!ES.panels) return;
                        ES.panels.register({
                          id: 'inspector',
                          title: 'Свойства',
                          icon: '🎛',
                          defaultDock: 'right',
                          render(container) {
                            const root = document.getElementById('inspectorPanelRoot');
                            if (root) {
                              container.appendChild(root);
                            }
                          },
                        });
                      }

                      ES.inspector = {
                        register,
                        onObjectSelected,
                        onSelectionCleared,
                        showCanvasPropsPanel,
                        updateInspectorFromSelectedObject,
                        updatePlaceholderSelectOptions,
                        updateMetricsTableUI,
                        updateMathPreview,
                        updatePlotTracesUI,
                        updatePlotCursorsUI,
                        updateCursorReadouts,
                        updateCursorInputFields,
                        updatePlotLimitsUI,
                        updateCursorInfoTargetSelect,
                        refreshWidget,
                      };
                    }) ();
