/**
 * Export Studio — Многорядная модульная панель инструментов
 * Группы свободно перемещаются по оси X внутри ряда и по оси Y между дискретными рядами.
 * Общая высота панели автоматически подстраивается под количество непустых рядов.
 * Видимость групп регулируется через вкладку «Вид» в Menu Bar.
 */
(function (root) {
  'use strict';

  const ES = (root.ExportStudio = root.ExportStudio || {});
  const ROW_HEIGHT = 38;
  const GROUP_GAP = 8;

  const TOOLBAR_GROUPS = [
    {
      id: 'presets',
      label: 'Шаблон и тема',
      customElementId: 'presetThemeControls',
      defaultPos: { row: 0, x: 8 },
      commands: [],
    },
    {
      id: 'widgets',
      label: 'Виджеты',
      defaultPos: { row: 0, x: 356 },
      commands: ['widget.add.plot', 'widget.add.text', 'widget.add.math', 'widget.add.metrics_table', 'widget.add.cursor_info'],
    },
    {
      id: 'export',
      label: 'Шаблон и экспорт',
      defaultPos: { row: 1, x: 636 },
      commands: ['template.save', 'template.load', 'export.clipboard', 'export.png', 'export.pdf'],
    },
    {
      id: 'history',
      label: 'История',
      defaultPos: { row: 1, x: 8 },
      commands: ['edit.undo', 'edit.redo'],
    },
    {
      id: 'clipboard',
      label: 'Буфер, группы и блокировка',
      defaultPos: { row: 1, x: 96 },
      commands: ['edit.copy', 'edit.paste', 'edit.duplicate', 'edit.group', 'edit.ungroup', 'edit.lock'],
    },
    {
      id: 'grid',
      label: 'Сетка и масштаб',
      defaultPos: { row: 1, x: 248 },
      commands: ['view.grid', 'view.snap', 'view.zoom.fit'],
    },
    {
      id: 'align',
      label: 'Выравнивание',
      defaultPos: { row: 1, x: 368 },
      commands: ['align.left', 'align.centerH', 'align.right', 'align.top', 'align.centerV', 'align.bottom'],
    },
    {
      id: 'danger',
      label: 'Удаление',
      defaultPos: { row: 1, x: 590 },
      commands: ['edit.delete'],
    },
  ];

  function createDefaultPositions() {
    const pos = {};
    TOOLBAR_GROUPS.forEach((g) => {
      pos[g.id] = { row: g.defaultPos.row, x: g.defaultPos.x };
    });
    return pos;
  }

  const toolbarState = {
    hiddenGroups: [],
    groupPositions: createDefaultPositions(),
    buttonElements: new Map(), // cmdId -> HTMLButtonElement
    groupElements: new Map(), // groupId -> HTMLElement
  };

  // ── ЧИСТЫЕ ФУНКЦИИ ДЛЯ РЯДОВ И КОЛЛИЗИЙ ПО X ──────────────────────────────
  function normalizeRows(positions, visibleIds) {
    const usedRows = Array.from(
      new Set(
        visibleIds
          .map((id) => positions[id]?.row ?? 0)
          .sort((a, b) => a - b)
      )
    );
    const rowMap = new Map();
    usedRows.forEach((r, idx) => rowMap.set(r, idx));

    const next = {};
    Object.keys(positions).forEach((id) => {
      const p = positions[id];
      const mappedRow = rowMap.has(p.row) ? rowMap.get(p.row) : p.row;
      next[id] = { row: Math.max(0, mappedRow), x: Math.max(0, Math.round(p.x)) };
    });
    return next;
  }

  /**
   * Разрешает наложения по X внутри одного ряда, сохраняя приоритет anchorId.
   * @param {Array<{id: string, x: number, width: number}>} items
   * @param {string} anchorId
   * @param {number} maxWidth
   */
  function resolveRowCollisions(items, anchorId, maxWidth) {
    const sorted = items
      .map((it) => ({ ...it }))
      .sort((a, b) => {
        if (a.x !== b.x) return a.x - b.x;
        if (a.id === anchorId) return -1;
        if (b.id === anchorId) return 1;
        return 0;
      });

    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      const minX = prev.x + prev.width + GROUP_GAP;
      if (curr.x < minX) {
        curr.x = minX;
      }
    }

    if (maxWidth > 0) {
      // Если правый край вышел за пределы контейнера, сдвигаем справа налево
      const last = sorted[sorted.length - 1];
      if (last && last.x + last.width > maxWidth - 4) {
        last.x = Math.max(4, maxWidth - last.width - 4);
        for (let i = sorted.length - 2; i >= 0; i--) {
          const nextItem = sorted[i + 1];
          const curr = sorted[i];
          const maxAllowed = nextItem.x - curr.width - GROUP_GAP;
          if (curr.x > maxAllowed) {
            curr.x = Math.max(4, maxAllowed);
          }
        }
      }
    }

    const result = {};
    sorted.forEach((it) => {
      result[it.id] = Math.max(4, Math.round(it.x));
    });
    return result;
  }

  // ── API КОНФИГУРАЦИИ И ВИДИМОСТИ ──────────────────────────────────────────
  function getConfig() {
    return {
      hiddenGroups: [...toolbarState.hiddenGroups],
      groupPositions: JSON.parse(JSON.stringify(toolbarState.groupPositions)),
    };
  }

  function applyConfig(cfg) {
    if (!cfg) return;
    if (Array.isArray(cfg.hiddenGroups)) {
      toolbarState.hiddenGroups = cfg.hiddenGroups.filter((id) =>
        TOOLBAR_GROUPS.some((g) => g.id === id)
      );
    }
    if (cfg.groupPositions && typeof cfg.groupPositions === 'object') {
      const defaults = createDefaultPositions();
      const merged = {};
      TOOLBAR_GROUPS.forEach((g) => {
        const p = cfg.groupPositions[g.id];
        merged[g.id] =
          p && typeof p.row === 'number' && typeof p.x === 'number'
            ? { row: Math.max(0, Math.round(p.row)), x: Math.max(0, Math.round(p.x)) }
            : defaults[g.id];
      });
      toolbarState.groupPositions = merged;
    }
    render();
  }

  function resetConfig() {
    toolbarState.hiddenGroups = [];
    toolbarState.groupPositions = createDefaultPositions();
    render();
  }

  function isGroupVisible(groupId) {
    return !toolbarState.hiddenGroups.includes(groupId);
  }

  function toggleGroupVisibility(groupId) {
    const idx = toolbarState.hiddenGroups.indexOf(groupId);
    if (idx >= 0) {
      toolbarState.hiddenGroups.splice(idx, 1);
    } else {
      toolbarState.hiddenGroups.push(groupId);
    }
    render();
    ES.workbench?.scheduleSaveLayout?.();
    return isGroupVisible(groupId);
  }

  // ── СОЗДАНИЕ DOM-ЭЛЕМЕНТОВ ГРУПП И КНОПОК ─────────────────────────────────
  function createCommandButton(cmd) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.commandId = cmd.id;

    const variantClass = cmd.variant ? `btn-${cmd.variant}` : 'btn-icon';
    btn.className = `btn ${variantClass} toolbar-cmd-btn`;

    const shortcutText = cmd.shortcut ? ` (${cmd.shortcut})` : '';
    btn.title = `${cmd.title || cmd.label}${shortcutText}`;

    if (cmd.icon && cmd.variant !== 'icon' && cmd.variant !== 'danger') {
      btn.textContent = `${cmd.icon} ${cmd.label}`;
    } else if (cmd.icon) {
      btn.textContent = cmd.icon;
    } else {
      btn.textContent = cmd.label;
    }

    btn.addEventListener('click', () => {
      ES.commands.execute(cmd.id);
    });

    return btn;
  }

  function updateButtonStates() {
    toolbarState.buttonElements.forEach((btn, cmdId) => {
      const cmd = ES.commands.get(cmdId);
      if (!cmd) return;
      const enabled = typeof cmd.isEnabled === 'function' ? cmd.isEnabled() : true;
      btn.disabled = !enabled;
      if (cmd.type === 'toggle' && typeof cmd.isActive === 'function') {
        btn.classList.toggle('active', Boolean(cmd.isActive()));
      }
      if (cmdId === 'edit.lock') {
        btn.textContent = cmd.isActive() ? '🔒' : '🔓';
      }
    });
  }

  function buildGroupElement(grp) {
    let el = toolbarState.groupElements.get(grp.id);
    if (el) return el;

    el = document.createElement('div');
    el.className = 'toolbar-group-box';
    el.dataset.groupId = grp.id;

    const handle = document.createElement('div');
    handle.className = 'toolbar-group-handle';
    handle.title = `Перетащить «${grp.label}» (по X и по рядам Y)`;
    handle.textContent = '⋮⋮';
    el.appendChild(handle);

    const content = document.createElement('div');
    content.className = 'toolbar-group-content';

    if (grp.customElementId) {
      const customEl = document.getElementById(grp.customElementId);
      if (customEl) {
        customEl.style.display = 'flex';
        content.appendChild(customEl);
      }
    } else {
      grp.commands.forEach((cmdId) => {
        const cmd = ES.commands?.get?.(cmdId);
        if (!cmd) return;
        const btn = createCommandButton(cmd);
        toolbarState.buttonElements.set(cmdId, btn);
        content.appendChild(btn);
      });
    }

    el.appendChild(content);
    attachDragHandlers(el, handle, grp.id);
    toolbarState.groupElements.set(grp.id, el);
    return el;
  }

  // ── DRAG & DROP ГРУПП ПО X И ПО ДИСКРЕТНЫМ РЯДАМ Y ────────────────────────
  function attachDragHandlers(groupEl, handleEl, groupId) {
    handleEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();

      const container = document.getElementById('toolbarRowsContainer');
      if (!container) return;

      const containerRect = container.getBoundingClientRect();
      const groupRect = groupEl.getBoundingClientRect();
      const offsetX = e.clientX - groupRect.left;
      const groupW = groupEl.offsetWidth;

      const existingRowsCount = container.querySelectorAll('.toolbar-row').length;
      const newRowGhost = document.createElement('div');
      newRowGhost.className = 'toolbar-row toolbar-row-new-ghost';
      newRowGhost.textContent = '+ Новый ряд панели инструментов';
      container.appendChild(newRowGhost);

      groupEl.classList.add('dragging');
      // Переносим перетаскиваемый элемент на уровень контейнера для плавного движения по X и Y
      const startLeft = groupRect.left - containerRect.left;
      const startTop = groupRect.top - containerRect.top;
      container.appendChild(groupEl);
      groupEl.style.left = `${startLeft}px`;
      groupEl.style.top = `${startTop}px`;

      let targetRow = toolbarState.groupPositions[groupId]?.row ?? 0;
      let targetX = startLeft;

      const highlightTargetRow = (rowIdx) => {
        container.querySelectorAll('.toolbar-row').forEach((rEl) => {
          rEl.classList.toggle('drop-target', Number(rEl.dataset.rowIdx) === rowIdx);
        });
        newRowGhost.classList.toggle('drop-target', rowIdx >= existingRowsCount);
      };

      highlightTargetRow(targetRow);

      const onMove = (ev) => {
        const cRect = container.getBoundingClientRect();
        const maxW = Math.max(4, cRect.width - groupW - 4);
        targetX = Math.max(4, Math.min(maxW, ev.clientX - cRect.left - offsetX));

        const relY = ev.clientY - cRect.top;
        const rawRow = Math.floor(relY / ROW_HEIGHT);
        targetRow = Math.max(0, Math.min(existingRowsCount, rawRow));

        groupEl.style.left = `${targetX}px`;
        groupEl.style.top = `${targetRow * ROW_HEIGHT + 3}px`;
        highlightTargetRow(targetRow);
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.removeEventListener('blur', onUp);
        groupEl.classList.remove('dragging');
        groupEl.style.top = '';
        newRowGhost.remove();

        toolbarState.groupPositions[groupId] = {
          row: targetRow,
          x: Math.round(targetX),
        };

        // Разрешаем коллизии по X в целевом ряду
        const visibleIds = TOOLBAR_GROUPS.map((g) => g.id).filter(isGroupVisible);
        const sameRowItems = visibleIds
          .filter((id) => toolbarState.groupPositions[id]?.row === targetRow)
          .map((id) => ({
            id,
            x: toolbarState.groupPositions[id].x,
            width: toolbarState.groupElements.get(id)?.offsetWidth || 120,
          }));

        const resolved = resolveRowCollisions(sameRowItems, groupId, container.clientWidth);
        Object.keys(resolved).forEach((id) => {
          toolbarState.groupPositions[id].x = resolved[id];
        });

        // Схлопываем пустые ряды
        toolbarState.groupPositions = normalizeRows(toolbarState.groupPositions, visibleIds);

        render();
        ES.workbench?.scheduleSaveLayout?.();
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      window.addEventListener('blur', onUp);
    });
  }

  // ── ОСНОВНОЙ РЕНДЕР РЯДОВ ─────────────────────────────────────────────────
  function render() {
    const container = document.getElementById('toolbarRowsContainer');
    const storage = document.getElementById('toolbarHiddenStorage');
    if (!container) return;

    const visibleGroups = TOOLBAR_GROUPS.filter((g) => isGroupVisible(g.id));
    const visibleIds = visibleGroups.map((g) => g.id);

    // Скрытые группы убираем в невидимое хранилище, чтобы не потерять customElement
    TOOLBAR_GROUPS.forEach((g) => {
      const el = buildGroupElement(g);
      if (!isGroupVisible(g.id) && storage) {
        storage.appendChild(el);
      }
    });

    if (visibleIds.length === 0) {
      container.innerHTML = '';
      container.style.height = '0px';
      container.classList.add('empty');
      return;
    }

    container.classList.remove('empty');
    toolbarState.groupPositions = normalizeRows(toolbarState.groupPositions, visibleIds);

    const maxRow = Math.max(...visibleIds.map((id) => toolbarState.groupPositions[id].row));
    container.innerHTML = '';

    for (let r = 0; r <= maxRow; r++) {
      const rowEl = document.createElement('div');
      rowEl.className = 'toolbar-row';
      rowEl.dataset.rowIdx = String(r);
      container.appendChild(rowEl);
    }

    container.style.height = `${(maxRow + 1) * ROW_HEIGHT}px`;

    // Размещаем группы по своим рядам и X-координатам
    visibleGroups.forEach((g) => {
      const pos = toolbarState.groupPositions[g.id];
      const rowEl = container.querySelector(`.toolbar-row[data-row-idx="${pos.row}"]`);
      const el = buildGroupElement(g);
      if (rowEl && el) {
        el.style.left = `${pos.x}px`;
        rowEl.appendChild(el);
      }
    });

    // После вставки в DOM проверяем коллизии в каждом ряду (на случай изменения ширины окна)
    requestAnimationFrame(() => {
      const maxW = container.clientWidth;
      if (maxW <= 0) return;
      for (let r = 0; r <= maxRow; r++) {
        const items = visibleIds
          .filter((id) => toolbarState.groupPositions[id]?.row === r)
          .map((id) => ({
            id,
            x: toolbarState.groupPositions[id].x,
            width: toolbarState.groupElements.get(id)?.offsetWidth || 120,
          }));
        if (items.length > 1) {
          const resolved = resolveRowCollisions(items, null, maxW);
          Object.keys(resolved).forEach((id) => {
            toolbarState.groupPositions[id].x = resolved[id];
            const el = toolbarState.groupElements.get(id);
            if (el) el.style.left = `${resolved[id]}px`;
          });
        }
      }
    });

    updateButtonStates();
  }

  function init() {
    if (ES.commands?.subscribe) {
      ES.commands.subscribe(updateButtonStates);
    }
    window.addEventListener('resize', () => render());
    render();
  }

  ES.toolbar = {
    init,
    render,
    getConfig,
    applyConfig,
    resetConfig,
    isGroupVisible,
    toggleGroupVisibility,
    updateButtonStates,
    normalizeRows,
    resolveRowCollisions,
    TOOLBAR_GROUPS,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ES.toolbar;
  }
})(typeof window !== 'undefined' ? window : globalThis);
