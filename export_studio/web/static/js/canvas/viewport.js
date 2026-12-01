/**
 * Export Studio — Инициализация Fabric.js холста, зум, панорамирование, сетка и привязка
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state, showStatus } = ES;

  function initFabricCanvas() {
    const canvasEl = document.getElementById('fabricCanvas');
    fabric.devicePixelRatio = window.devicePixelRatio || 1;
    state.canvas = new fabric.Canvas(canvasEl, {
      width: 1920,
      height: 1080,
      backgroundColor: '#121214',
      preserveObjectStacking: true,
      enableRetinaScaling: true,
      selection: true,
      fireRightClick: true,
      stopContextMenu: true,
    });

    // Отключаем кэширование объектов в низком разрешении, чтобы векторный текст
    // в группах (графики, таблицы, курсоры) всегда рендерился чётко при любом зуме и DPI.
    fabric.Object.prototype.objectCaching = false;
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

    state.canvas.on('selection:created', (e) => ES.onObjectSelected(e));
    state.canvas.on('selection:updated', (e) => ES.onObjectSelected(e));
    state.canvas.on('selection:cleared', (e) => ES.onSelectionCleared(e));
    state.canvas.on('object:moving', (e) => ES.interactions.onObjectMovingHandler(e));
    state.canvas.on('object:scaling', (e) => ES.interactions.onObjectScalingHandler(e));
    state.canvas.on('object:modified', (e) => ES.interactions.onObjectModified(e));
    state.canvas.on('after:render', () => ES.interactions.renderSmartGuides());

    // Приоритет выделенного объекта при клике/перетаскивании/масштабировании
    // (вместо выбора объекта, который лежит над ним в списке слоёв).
    const origFindTarget = state.canvas.findTarget.bind(state.canvas);
    state.canvas.findTarget = function (e, skipGroup) {
      const active = state.canvas.getActiveObject();
      if (active && !active.isPlotCursor && !e.shiftKey) {
        const pointerViewport = state.canvas.getPointer(e, true);
        if (typeof active._findTargetCorner === 'function' && active._findTargetCorner(pointerViewport)) {
          return active;
        }
        const pointerCanvas = state.canvas.getPointer(e, false);
        if (active.type !== 'activeSelection' && !e.ctrlKey && active.containsPoint(pointerCanvas)) {
          return active;
        }
        if (active.type === 'activeSelection' && active.logicalGroupId && !e.ctrlKey && active.containsPoint(pointerCanvas)) {
          return active;
        }
      }
      return origFindTarget(e, skipGroup);
    };

    state.canvas.on('mouse:down:before', function () {
      state._activeBeforeDown = state.canvas.getActiveObject();
    });

    state.canvas.on('mouse:down', function (opt) {
      state._ctrlDragSingle = Boolean(opt.e.ctrlKey);
      state._groupClickCandidate = null;
      const prevActive = state._activeBeforeDown;

      if (opt.e.button === 1 || (state.isSpacePressed && opt.e.button === 0)) {
        opt.e.preventDefault();
        opt.e.stopPropagation();
        startPanning(opt.e);
        return;
      }
      if (opt.e.button === 2) {
        opt.e.preventDefault();
        opt.e.stopPropagation();
        ES.interactions.showContextMenu(opt.e.clientX, opt.e.clientY, opt.target);
        return;
      }
      ES.interactions.hideContextMenu();

      if (opt.target?.isPlotCursor) {
        state._activePlotCursor = opt.target;
        state._parentPlotOfCursor = opt.target.targetPlotId;
        return;
      }

      const pointerViewport = state.canvas.getPointer(opt.e, true);
      const pointerCanvas = state.canvas.getPointer(opt.e, false);

      // Если нажали по углу/маркеру трансформации уже выделенного объекта — не перехватываем групповую логику
      if (prevActive && typeof prevActive._findTargetCorner === 'function' && prevActive._findTargetCorner(pointerViewport)) {
        return;
      }

      // 1. Уже выделена логическая группа: проверяем клик по участнику внутри неё
      if (opt.target && opt.target.type === 'activeSelection' && opt.target.logicalGroupId) {
        const members = opt.target.getObjects().slice().reverse();
        const hitMember = members.find((m) => {
          const r = ES.interactions.getObjectCanvasBounds(m);
          return (
            pointerCanvas.x >= r.left &&
            pointerCanvas.x <= r.left + r.width &&
            pointerCanvas.y >= r.top &&
            pointerCanvas.y <= r.top + r.height
          );
        });
        if (hitMember) {
          if (opt.e.ctrlKey) {
            // Ctrl + клик/перетаскивание: сразу выделяем и тащим только этот объект
            state.canvas.setActiveObject(hitMember);
            state.canvas.requestRenderAll();
          } else {
            // Запомним кандидата на второе нажатие (если не будет перетаскивания)
            state._groupClickCandidate = {
              member: hitMember,
              startX: opt.e.clientX,
              startY: opt.e.clientY,
            };
          }
        }
        return;
      }

      // 2. Первое нажатие по объекту из группы -> выделяем всю группу (как Shift+клик)
      if (opt.target && opt.target.widgetConfig?.group_id && !opt.e.ctrlKey && !opt.e.shiftKey) {
        if (prevActive !== opt.target) {
          const gid = opt.target.widgetConfig.group_id;
          state._pendingGroupSelectOnUp = gid;
          const sel = ES.interactions.selectLogicalGroup(gid);
          if (sel && sel.type === 'activeSelection' && typeof state.canvas._setupCurrentTransform === 'function') {
            state.canvas._setupCurrentTransform(opt.e, sel, false);
          }
        }
      }
    });

    state.canvas.on('mouse:move', function (opt) {
      if (state.isPanning) {
        doPanning(opt.e);
      }
    });

    state.canvas.on('mouse:up', function (opt) {
      state._ctrlDragSingle = false;

      if (state.isPanning) {
        stopPanning();
        return;
      }

      if (state._pendingGroupSelectOnUp) {
        const gid = state._pendingGroupSelectOnUp;
        state._pendingGroupSelectOnUp = null;
        // После завершения внутреннего __onMouseUp в Fabric.js гарантируем выделение всей группы
        setTimeout(() => {
          const cur = state.canvas.getActiveObject();
          if (!cur || cur.logicalGroupId !== gid) {
            ES.interactions.selectLogicalGroup(gid);
          }
        }, 0);
      }

      if (state._groupClickCandidate && opt?.e) {
        const cand = state._groupClickCandidate;
        state._groupClickCandidate = null;
        const dist = Math.hypot(opt.e.clientX - cand.startX, opt.e.clientY - cand.startY);
        if (dist < 5) {
          // Второе нажатие без перетаскивания -> выделяем конкретный объект внутри группы
          const member = cand.member;
          setTimeout(() => {
            state.canvas.discardActiveObject();
            state.canvas.setActiveObject(member);
            state.canvas.requestRenderAll();
            ES.updateInspectorFromSelectedObject?.(member);
            ES.layersPanel?.refresh?.();
            ES.commands?.refreshStates?.();
          }, 0);
          return;
        }
      }
      if (state._activePlotCursor && state._parentPlotOfCursor) {
        const plotId = state._parentPlotOfCursor;
        const plotObj = state.canvas.getObjects().find(o => o.widgetId === plotId);
        if (plotObj) {
          state.canvas.setActiveObject(plotObj);
          state.selectedObject = plotObj;
          ES.updateInspectorFromSelectedObject(plotObj);
          state.canvas.requestRenderAll();
        }
        state._activePlotCursor = null;
        state._parentPlotOfCursor = null;
        ES.saveUndoState();
      }
    });

    state.canvas.on('mouse:wheel', function (opt) {
      const delta = opt.e.deltaY;
      const zoom = state.zoomLevel * (delta < 0 ? 1.08 : 0.92);
      const vp = document.getElementById('canvasViewport');
      const vpRect = vp ? vp.getBoundingClientRect() : { left: 0, top: 0 };
      const originPoint = {
        x: opt.e.clientX - vpRect.left,
        y: opt.e.clientY - vpRect.top,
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
          return;
        }
        // Нажатие ЛКМ в рабочей области вне самого холста снимает выделение
        if (e.button === 0 && !state.isSpacePressed && !e.target.closest('#canvasWrapper')) {
          ES.interactions.hideContextMenu();
          if (state.canvas?.getActiveObject?.()) {
            state.canvas.discardActiveObject();
            state.canvas.requestRenderAll();
          }
        }
      });
      vp.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        ES.interactions.showContextMenu(e.clientX, e.clientY, null);
      });
      window.addEventListener('mousemove', function (e) {
        if (state.isPanning) doPanning(e);
      });
      window.addEventListener('mouseup', function () {
        if (state.isPanning) stopPanning();
      });

      if (typeof ResizeObserver !== 'undefined') {
        let rafId = null;
        const ro = new ResizeObserver(() => {
          if (rafId) cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(() => {
            rafId = null;
            fitCanvasToViewport();
          });
        });
        ro.observe(vp);
      }
    }
  }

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

    fabric.devicePixelRatio = window.devicePixelRatio || 1;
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

    fabric.devicePixelRatio = window.devicePixelRatio || 1;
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
    ES.commands?.refreshStates?.();
    ES.workbench?.scheduleSaveLayout?.();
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
    ES.commands?.refreshStates?.();
    ES.workbench?.scheduleSaveLayout?.();
    showStatus(state.gridSnap ? `Привязка к сетке: ${state.gridSize} px` : 'Свободное перемещение (без сетки)');
  }

  ES.viewport = {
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
  };
})();
