/**
 * Export Studio — Панель слоёв и дерева виджетов (Layers / Outline)
 * Поддерживает логические группы: клик по заголовку группы выделяет всю группу,
 * клик по дочернему виджету выделяет конкретный объект внутри группы.
 */
(function (root) {
  'use strict';

  const ES = (root.ExportStudio = root.ExportStudio || {});
  const { state } = ES;

  const TYPE_ICONS = {
    plot: '📈',
    text: '📝',
    math: '∑',
    metrics_table: '📋',
    cursor_info: '⌖',
  };

  let listContainer = null;

  function createWidgetRow(obj, activeObj, isGroupedChild) {
    const row = document.createElement('div');
    const isSelected =
      activeObj === obj ||
      (activeObj?.type === 'activeSelection' &&
        !activeObj.logicalGroupId &&
        activeObj.getObjects?.().includes(obj));
    const isLocked = Boolean(obj.widgetConfig?.locked);
    row.className = `layer-item ${isSelected ? 'selected' : ''} ${isLocked ? 'locked' : ''} ${isGroupedChild ? 'grouped-child' : ''}`;

    const info = document.createElement('div');
    info.className = 'layer-item-info';

    const icon = document.createElement('span');
    icon.className = 'layer-item-icon';
    icon.textContent = TYPE_ICONS[obj.widgetType] || '◻';

    const name = document.createElement('span');
    name.className = 'layer-item-name';
    name.textContent = obj.widgetConfig?.title || obj.widgetId;
    name.title = `${obj.widgetType} (${obj.widgetId})`;

    info.appendChild(icon);
    info.appendChild(name);
    info.addEventListener('click', () => {
      state.canvas.setActiveObject(obj);
      state.canvas.requestRenderAll();
      ES.updateInspectorFromSelectedObject?.(obj);
      ES.commands?.refreshStates?.();
      renderLayersList();
    });

    const actions = document.createElement('div');
    actions.className = 'layer-item-actions';

    const btnLock = document.createElement('button');
    btnLock.type = 'button';
    btnLock.className = 'layer-action-btn';
    btnLock.textContent = isLocked ? '🔒' : '🔓';
    btnLock.title = isLocked ? 'Разблокировать' : 'Заблокировать';
    btnLock.addEventListener('click', (e) => {
      e.stopPropagation();
      state.canvas.setActiveObject(obj);
      ES.interactions?.toggleLockSelectedWidget?.();
      renderLayersList();
    });

    const btnUp = document.createElement('button');
    btnUp.type = 'button';
    btnUp.className = 'layer-action-btn';
    btnUp.textContent = '▲';
    btnUp.title = 'Выше по слою';
    btnUp.addEventListener('click', (e) => {
      e.stopPropagation();
      obj.bringForward();
      ES.widgets?.recalcZOrders?.();
      state.canvas.requestRenderAll();
      ES.saveUndoState?.();
      renderLayersList();
    });

    const btnDown = document.createElement('button');
    btnDown.type = 'button';
    btnDown.className = 'layer-action-btn';
    btnDown.textContent = '▼';
    btnDown.title = 'Ниже по слою';
    btnDown.addEventListener('click', (e) => {
      e.stopPropagation();
      obj.sendBackwards();
      ES.widgets?.recalcZOrders?.();
      state.canvas.requestRenderAll();
      ES.saveUndoState?.();
      renderLayersList();
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'layer-action-btn danger';
    btnDel.textContent = '✕';
    btnDel.title = 'Удалить';
    btnDel.addEventListener('click', (e) => {
      e.stopPropagation();
      state.canvas.setActiveObject(obj);
      ES.deleteSelectedWidget?.();
      renderLayersList();
    });

    actions.appendChild(btnLock);
    actions.appendChild(btnUp);
    actions.appendChild(btnDown);
    actions.appendChild(btnDel);

    row.appendChild(info);
    row.appendChild(actions);
    return row;
  }

  function renderLayersList() {
    if (!listContainer || !state.canvas) return;

    const objs = state.canvas
      .getObjects()
      .filter((o) => o.widgetId && !o.isPlotCursor)
      .slice()
      .reverse(); // Верхние слои сначала

    const activeObj = state.canvas.getActiveObject();
    listContainer.innerHTML = '';

    if (objs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'panel-empty-hint';
      empty.textContent = 'На холсте пока нет виджетов. Добавьте график, текст или формулу.';
      listContainer.appendChild(empty);
      return;
    }

    const renderedGroups = new Set();
    let groupCounter = 0;

    objs.forEach((obj) => {
      const gid = obj.widgetConfig?.group_id;
      if (!gid) {
        listContainer.appendChild(createWidgetRow(obj, activeObj, false));
        return;
      }

      if (renderedGroups.has(gid)) return;
      renderedGroups.add(gid);
      groupCounter += 1;

      const members = objs.filter((m) => m.widgetConfig?.group_id === gid);
      const groupWrap = document.createElement('div');
      groupWrap.className = 'layer-group-box';

      const isGroupSelected = activeObj?.type === 'activeSelection' && activeObj.logicalGroupId === gid;
      const hdr = document.createElement('div');
      hdr.className = `layer-group-header ${isGroupSelected ? 'selected' : ''}`;

      const info = document.createElement('div');
      info.className = 'layer-item-info';
      info.innerHTML = `<span class="layer-item-icon">📦</span><span class="layer-item-name">Группа ${groupCounter} (${members.length})</span>`;
      info.addEventListener('click', () => {
        ES.interactions?.selectLogicalGroup?.(gid);
        renderLayersList();
      });

      const actions = document.createElement('div');
      actions.className = 'layer-item-actions';
      const btnUngroup = document.createElement('button');
      btnUngroup.type = 'button';
      btnUngroup.className = 'layer-action-btn';
      btnUngroup.textContent = '📭';
      btnUngroup.title = 'Разгруппировать';
      btnUngroup.addEventListener('click', (e) => {
        e.stopPropagation();
        ES.interactions?.selectLogicalGroup?.(gid);
        ES.interactions?.ungroupSelected?.();
        renderLayersList();
      });
      actions.appendChild(btnUngroup);

      hdr.appendChild(info);
      hdr.appendChild(actions);
      groupWrap.appendChild(hdr);

      members.forEach((m) => {
        groupWrap.appendChild(createWidgetRow(m, activeObj, true));
      });

      listContainer.appendChild(groupWrap);
    });
  }

  function bindCanvasSync() {
    if (!state.canvas || state.canvas._layersBound) return;
    state.canvas._layersBound = true;
    ['object:added', 'object:removed', 'selection:created', 'selection:updated', 'selection:cleared', 'object:modified'].forEach((ev) => {
      state.canvas.on(ev, () => renderLayersList());
    });
  }

  function register() {
    if (!ES.panels) return;
    ES.panels.register({
      id: 'layers',
      title: 'Слои',
      icon: '🗂',
      defaultDock: 'left',
      render(container) {
        const header = document.createElement('div');
        header.className = 'panel-section';
        const h4 = document.createElement('h4');
        h4.textContent = 'Виджеты и группы';
        header.appendChild(h4);

        listContainer = document.createElement('div');
        listContainer.className = 'layers-list';
        header.appendChild(listContainer);

        container.appendChild(header);
        bindCanvasSync();
        renderLayersList();
      },
      onActivate() {
        bindCanvasSync();
        renderLayersList();
      },
    });
  }

  ES.layersPanel = {
    register,
    refresh: renderLayersList,
  };
})(typeof window !== 'undefined' ? window : globalThis);
