/**
 * Export Studio — IDE Workbench (док-зоны, вкладки, сплиттеры, плавающие панели)
 */
(function (root) {
  'use strict';

  const ES = (root.ExportStudio = root.ExportStudio || {});
  const STORAGE_KEY = 'export_studio_workbench_layout_v1';

  const panelsRegistry = new Map(); // id -> panelDef

  const DEFAULT_LAYOUT = {
    docks: {
      left: { open: false, activePanel: 'layers', size: 270 },
      right: { open: true, activePanel: 'inspector', size: 340 },
      bottom: { open: false, activePanel: 'snapshot', size: 210 },
    },
    panelLocations: {
      inspector: 'right',
      layers: 'left',
      snapshot: 'left',
    },
    floatingPositions: {}, // panelId -> { left, top, width, height }
    toolbar: null,
  };

  let layoutState = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
  let saveTimer = null;
  let highestZ = 320;

  // ── РЕЕСТР ПАНЕЛЕЙ ────────────────────────────────────────────────────────
  function registerPanel(def) {
    if (!def || !def.id) throw new Error('Panel must have an id');
    const panel = {
      icon: '◫',
      title: def.id,
      defaultDock: 'left',
      render: () => {},
      onActivate: null,
      ...def,
      _contentEl: null,
      _rendered: false,
    };
    panelsRegistry.set(panel.id, panel);
    if (!layoutState.panelLocations[panel.id]) {
      layoutState.panelLocations[panel.id] = panel.defaultDock;
    }
    return panel;
  }

  function getPanel(id) {
    return panelsRegistry.get(id) || null;
  }

  function getPanelsInDock(dockName) {
    const result = [];
    panelsRegistry.forEach((panel) => {
      if ((layoutState.panelLocations[panel.id] || panel.defaultDock) === dockName) {
        result.push(panel);
      }
    });
    return result;
  }

  function ensurePanelContent(panel) {
    if (!panel._contentEl) {
      const el = document.createElement('div');
      el.className = 'workbench-panel-body';
      el.dataset.panelId = panel.id;
      panel._contentEl = el;
    }
    if (!panel._rendered && typeof panel.render === 'function') {
      panel._rendered = true;
      panel.render(panel._contentEl);
    }
    return panel._contentEl;
  }

  // ── УПРАВЛЕНИЕ СОХРАНЕНИЕМ ────────────────────────────────────────────────
  function getLayout() {
    const st = ES.state || {};
    return {
      docks: JSON.parse(JSON.stringify(layoutState.docks)),
      panelLocations: { ...layoutState.panelLocations },
      floatingPositions: JSON.parse(JSON.stringify(layoutState.floatingPositions)),
      toolbar: ES.toolbar?.getConfig?.() || layoutState.toolbar,
      uiState: {
        theme: st.currentTheme || 'dark',
        showGrid: Boolean(st.showGrid),
        gridSnap: Boolean(st.gridSnap),
        gridSize: Number(st.gridSize) || 20,
      },
    };
  }

  function scheduleSaveLayout() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const cfg = getLayout();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
      } catch (_) {}
      if (window.pywebview?.api?.save_ui_layout) {
        window.pywebview.api.save_ui_layout(cfg).catch(() => {});
      }
    }, 250);
  }

  function applyLayout(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    if (cfg.docks) {
      ['left', 'right', 'bottom'].forEach((d) => {
        if (cfg.docks[d]) {
          layoutState.docks[d] = { ...DEFAULT_LAYOUT.docks[d], ...cfg.docks[d] };
        }
      });
    }
    if (cfg.panelLocations) {
      layoutState.panelLocations = { ...layoutState.panelLocations, ...cfg.panelLocations };
    }
    if (cfg.floatingPositions) {
      layoutState.floatingPositions = { ...cfg.floatingPositions };
    }
    if (cfg.toolbar && ES.toolbar?.applyConfig) {
      ES.toolbar.applyConfig(cfg.toolbar);
    }
    if (cfg.uiState && typeof cfg.uiState === 'object' && ES.state) {
      const u = cfg.uiState;
      if (typeof u.showGrid === 'boolean') ES.state.showGrid = u.showGrid;
      if (typeof u.gridSnap === 'boolean') ES.state.gridSnap = u.gridSnap;
      if (typeof u.gridSize === 'number' && u.gridSize >= 5 && u.gridSize <= 100) {
        ES.state.gridSize = u.gridSize;
      }
      if (typeof u.theme === 'string' && u.theme) {
        ES.state.currentTheme = u.theme;
        if (ES.state.template?.canvas) {
          ES.state.template.canvas.theme = u.theme;
        }
        ES.updateThemeSelectorUI?.();
      }
      const chkSnap = document.getElementById('canvasGridSnap');
      if (chkSnap) chkSnap.checked = Boolean(ES.state.gridSnap);
      const inpSize = document.getElementById('canvasGridSize');
      if (inpSize) inpSize.value = ES.state.gridSize;
      ES.viewport?.updateGridDisplay?.();
      ES.commands?.refreshStates?.();
    }
    renderAll();
  }

  function resetLayout() {
    layoutState = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
    panelsRegistry.forEach((p) => {
      layoutState.panelLocations[p.id] = p.defaultDock;
    });
    if (ES.toolbar?.resetConfig) {
      ES.toolbar.resetConfig();
    }
    renderAll();
    scheduleSaveLayout();
    ES.showStatus?.('Раскладка интерфейса сброшена по умолчанию');
  }

  function isPanelOpen(panelId) {
    const panel = getPanel(panelId);
    if (!panel) return false;
    const loc = layoutState.panelLocations[panelId] || panel.defaultDock;
    if (loc === 'floating') return true;
    const dock = layoutState.docks[loc];
    return Boolean(dock && dock.open && dock.activePanel === panelId);
  }

  // ── ДЕЙСТВИЯ С ПАНЕЛЯМИ ───────────────────────────────────────────────────
  function activatePanel(panelId) {
    const panel = getPanel(panelId);
    if (!panel) return;
    const loc = layoutState.panelLocations[panelId] || panel.defaultDock;

    if (loc === 'floating') {
      const win = document.querySelector(`.floating-panel[data-panel-id="${panelId}"]`);
      if (win) {
        highestZ += 1;
        win.style.zIndex = String(highestZ);
      }
      return;
    }

    const dock = layoutState.docks[loc];
    if (!dock) return;

    if (dock.open && dock.activePanel === panelId) {
      dock.open = false;
    } else {
      dock.open = true;
      dock.activePanel = panelId;
    }
    renderAll();
    if (dock.open && typeof panel.onActivate === 'function') {
      panel.onActivate();
    }
    scheduleSaveLayout();
  }

  function openPanel(panelId) {
    const panel = getPanel(panelId);
    if (!panel) return;
    const loc = layoutState.panelLocations[panelId] || panel.defaultDock;
    if (loc !== 'floating' && layoutState.docks[loc]) {
      layoutState.docks[loc].open = true;
      layoutState.docks[loc].activePanel = panelId;
      renderAll();
      if (typeof panel.onActivate === 'function') panel.onActivate();
      scheduleSaveLayout();
    }
  }

  function movePanel(panelId, targetDock) {
    const panel = getPanel(panelId);
    if (!panel) return;
    const prevLoc = layoutState.panelLocations[panelId] || panel.defaultDock;
    layoutState.panelLocations[panelId] = targetDock;

    if (prevLoc !== 'floating' && layoutState.docks[prevLoc]) {
      const remaining = getPanelsInDock(prevLoc);
      if (remaining.length === 0) {
        layoutState.docks[prevLoc].open = false;
      } else if (layoutState.docks[prevLoc].activePanel === panelId) {
        layoutState.docks[prevLoc].activePanel = remaining[0].id;
      }
    }

    if (targetDock === 'floating') {
      if (!layoutState.floatingPositions[panelId]) {
        layoutState.floatingPositions[panelId] = {
          left: 140,
          top: 90,
          width: 320,
          height: 440,
        };
      }
    } else if (layoutState.docks[targetDock]) {
      layoutState.docks[targetDock].open = true;
      layoutState.docks[targetDock].activePanel = panelId;
    }

    renderAll();
    if (typeof panel.onActivate === 'function') panel.onActivate();
    scheduleSaveLayout();
  }

  function closeDock(dockName) {
    if (layoutState.docks[dockName]) {
      layoutState.docks[dockName].open = false;
      renderAll();
      scheduleSaveLayout();
    }
  }

  // ── РЕНДЕР ACTIVITY BAR И ДОК-ЗОН ────────────────────────────────────────
  function renderActivityBar() {
    const bar = document.getElementById('activityBar');
    if (!bar) return;
    bar.innerHTML = '';

    panelsRegistry.forEach((panel) => {
      const loc = layoutState.panelLocations[panel.id] || panel.defaultDock;
      const isOpen =
        loc === 'floating' ||
        (layoutState.docks[loc]?.open && layoutState.docks[loc]?.activePanel === panel.id);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `activity-bar-btn ${isOpen ? 'active' : ''}`;
      btn.title = panel.title;
      btn.textContent = panel.icon;
      btn.addEventListener('click', () => activatePanel(panel.id));
      bar.appendChild(btn);
    });
  }

  function renderDockZone(dockName) {
    const dockEl = document.getElementById(`dock-${dockName}`);
    const splitterEl = document.getElementById(`splitter-${dockName}`);
    if (!dockEl) return;

    const panels = getPanelsInDock(dockName);
    const dockCfg = layoutState.docks[dockName];

    if (!dockCfg || !dockCfg.open || panels.length === 0) {
      dockEl.classList.add('collapsed');
      if (splitterEl) splitterEl.classList.add('collapsed');
      return;
    }

    dockEl.classList.remove('collapsed');
    if (splitterEl) splitterEl.classList.remove('collapsed');

    if (dockName === 'bottom') {
      dockEl.style.height = `${dockCfg.size}px`;
      dockEl.style.width = '';
    } else {
      dockEl.style.width = `${dockCfg.size}px`;
      dockEl.style.height = '';
    }

    let activePanel = panels.find((p) => p.id === dockCfg.activePanel) || panels[0];
    dockCfg.activePanel = activePanel.id;

    // Заголовок + вкладки
    const headerEl = dockEl.querySelector('.dock-header');
    const bodyEl = dockEl.querySelector('.dock-body');
    if (!headerEl || !bodyEl) return;

    headerEl.innerHTML = '';
    const tabsWrap = document.createElement('div');
    tabsWrap.className = 'dock-tabs';

    panels.forEach((p) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = `dock-tab ${p.id === activePanel.id ? 'active' : ''}`;
      tab.textContent = `${p.icon} ${p.title}`;
      tab.title = p.title;
      tab.addEventListener('click', () => {
        dockCfg.activePanel = p.id;
        renderDockZone(dockName);
        renderActivityBar();
        if (typeof p.onActivate === 'function') p.onActivate();
        scheduleSaveLayout();
      });
      tabsWrap.appendChild(tab);
    });
    headerEl.appendChild(tabsWrap);

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'dock-actions';

    // Кнопки перемещения активной панели
    const dockTargets = [
      { key: 'left', icon: '◧', title: 'Закрепить слева' },
      { key: 'bottom', icon: '⬓', title: 'Закрепить снизу' },
      { key: 'right', icon: '◨', title: 'Закрепить справа' },
      { key: 'floating', icon: '↗', title: 'Открепить в плавающее окно' },
    ];
    dockTargets.forEach((t) => {
      if (t.key === dockName) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dock-action-btn';
      b.textContent = t.icon;
      b.title = t.title;
      b.addEventListener('click', () => movePanel(activePanel.id, t.key));
      actionsWrap.appendChild(b);
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dock-action-btn';
    closeBtn.textContent = '✕';
    closeBtn.title = 'Свернуть панель';
    closeBtn.addEventListener('click', () => closeDock(dockName));
    actionsWrap.appendChild(closeBtn);

    headerEl.appendChild(actionsWrap);

    // Содержимое активной панели (без пересоздания DOM)
    const contentEl = ensurePanelContent(activePanel);
    if (bodyEl.firstChild !== contentEl) {
      bodyEl.innerHTML = '';
      bodyEl.appendChild(contentEl);
    }
  }

  function renderFloatingPanels() {
    const layer = document.getElementById('floatingLayer');
    if (!layer) return;

    // Удаляем окна панелей, которые больше не floating
    Array.from(layer.querySelectorAll('.floating-panel')).forEach((win) => {
      const pid = win.dataset.panelId;
      if (layoutState.panelLocations[pid] !== 'floating') {
        win.remove();
      }
    });

    panelsRegistry.forEach((panel) => {
      if (layoutState.panelLocations[panel.id] !== 'floating') return;
      let win = layer.querySelector(`.floating-panel[data-panel-id="${panel.id}"]`);
      const pos = layoutState.floatingPositions[panel.id] || { left: 140, top: 90, width: 320, height: 440 };

      if (!win) {
        win = document.createElement('div');
        win.className = 'floating-panel';
        win.dataset.panelId = panel.id;
        highestZ += 1;
        win.style.zIndex = String(highestZ);

        const hdr = document.createElement('div');
        hdr.className = 'floating-panel-header';

        const titleSpan = document.createElement('span');
        titleSpan.className = 'floating-panel-title';
        titleSpan.textContent = `${panel.icon} ${panel.title}`;
        hdr.appendChild(titleSpan);

        const btns = document.createElement('div');
        btns.className = 'dock-actions';
        const dockBtn = document.createElement('button');
        dockBtn.type = 'button';
        dockBtn.className = 'dock-action-btn';
        dockBtn.textContent = '↙';
        dockBtn.title = 'Вернуть в док-панель';
        dockBtn.addEventListener('click', () => movePanel(panel.id, panel.defaultDock));
        btns.appendChild(dockBtn);
        hdr.appendChild(btns);

        const body = document.createElement('div');
        body.className = 'floating-panel-body';
        body.appendChild(ensurePanelContent(panel));

        win.appendChild(hdr);
        win.appendChild(body);
        layer.appendChild(win);

        // Dragging
        hdr.addEventListener('mousedown', (e) => {
          if (e.target.closest('button')) return;
          e.preventDefault();
          highestZ += 1;
          win.style.zIndex = String(highestZ);
          const startX = e.clientX;
          const startY = e.clientY;
          const origLeft = win.offsetLeft;
          const origTop = win.offsetTop;

          const onMove = (ev) => {
            const nx = Math.max(0, Math.min(window.innerWidth - 100, origLeft + (ev.clientX - startX)));
            const ny = Math.max(0, Math.min(window.innerHeight - 60, origTop + (ev.clientY - startY)));
            win.style.left = `${nx}px`;
            win.style.top = `${ny}px`;
          };
          const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            layoutState.floatingPositions[panel.id] = {
              left: win.offsetLeft,
              top: win.offsetTop,
              width: win.offsetWidth,
              height: win.offsetHeight,
            };
            scheduleSaveLayout();
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        });

        // Сохранение размера после resize
        if (typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver(() => {
            if (layoutState.panelLocations[panel.id] === 'floating') {
              layoutState.floatingPositions[panel.id] = {
                left: win.offsetLeft,
                top: win.offsetTop,
                width: win.offsetWidth,
                height: win.offsetHeight,
              };
              scheduleSaveLayout();
            }
          });
          ro.observe(win);
        }
      }

      win.style.left = `${pos.left}px`;
      win.style.top = `${pos.top}px`;
      win.style.width = `${pos.width}px`;
      win.style.height = `${pos.height}px`;
    });
  }

  function initSplitters() {
    const configs = [
      { id: 'splitter-left', dock: 'left', axis: 'x', dir: 1, min: 200, max: 520 },
      { id: 'splitter-right', dock: 'right', axis: 'x', dir: -1, min: 240, max: 560 },
      { id: 'splitter-bottom', dock: 'bottom', axis: 'y', dir: -1, min: 140, max: 450 },
    ];

    configs.forEach((cfg) => {
      const el = document.getElementById(cfg.id);
      if (!el) return;

      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        el.classList.add('dragging');
        const startPos = cfg.axis === 'x' ? e.clientX : e.clientY;
        const startSize = layoutState.docks[cfg.dock].size;

        const onMove = (ev) => {
          const cur = cfg.axis === 'x' ? ev.clientX : ev.clientY;
          const delta = (cur - startPos) * cfg.dir;
          const next = Math.max(cfg.min, Math.min(cfg.max, startSize + delta));
          layoutState.docks[cfg.dock].size = next;
          const dockEl = document.getElementById(`dock-${cfg.dock}`);
          if (dockEl) {
            if (cfg.axis === 'x') dockEl.style.width = `${next}px`;
            else dockEl.style.height = `${next}px`;
          }
        };

        const onUp = () => {
          el.classList.remove('dragging');
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          scheduleSaveLayout();
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });
  }

  function renderAll() {
    renderActivityBar();
    renderDockZone('left');
    renderDockZone('right');
    renderDockZone('bottom');
    renderFloatingPanels();
  }

  async function loadFromBridge() {
    if (!window.pywebview?.api?.get_ui_layout) return false;
    try {
      const res = await window.pywebview.api.get_ui_layout();
      if (res && res.success && res.layout) {
        applyLayout(res.layout);
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function init() {
    initSplitters();

    const loadedFromBridge = await loadFromBridge();
    if (!loadedFromBridge) {
      let saved = null;
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) saved = JSON.parse(raw);
      } catch (_) {}

      if (saved) {
        applyLayout(saved);
      } else {
        renderAll();
      }
    }
  }

  ES.panels = {
    register: registerPanel,
    get: getPanel,
    open: openPanel,
    activate: activatePanel,
    move: movePanel,
  };

  ES.workbench = {
    init,
    loadFromBridge,
    renderAll,
    getLayout,
    applyLayout,
    resetLayout,
    isPanelOpen,
    scheduleSaveLayout,
    DEFAULT_LAYOUT,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { panels: ES.panels, workbench: ES.workbench };
  }
})(typeof window !== 'undefined' ? window : globalThis);
