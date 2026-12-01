/**
 * Export Studio — Палитра команд (Command Palette, Ctrl+Shift+P)
 */
(function (root) {
  'use strict';

  const ES = (root.ExportStudio = root.ExportStudio || {});

  let overlayEl = null;
  let inputEl = null;
  let listEl = null;
  let filteredCommands = [];
  let selectedIndex = 0;

  function ensureDOM() {
    if (overlayEl) return;

    overlayEl = document.createElement('div');
    overlayEl.id = 'commandPaletteOverlay';
    overlayEl.className = 'command-palette-overlay';
    overlayEl.style.display = 'none';

    const box = document.createElement('div');
    box.className = 'command-palette-box';

    inputEl = document.createElement('input');
    inputEl.type = 'text';
    inputEl.className = 'command-palette-input';
    inputEl.placeholder = 'Введите команду (например: график, сетка, экспорт, сбросить)...';

    listEl = document.createElement('div');
    listEl.className = 'command-palette-list';

    box.appendChild(inputEl);
    box.appendChild(listEl);
    overlayEl.appendChild(box);
    document.body.appendChild(overlayEl);

    overlayEl.addEventListener('pointerdown', (e) => {
      if (e.target === overlayEl) close();
    });

    inputEl.addEventListener('input', () => {
      selectedIndex = 0;
      renderList(inputEl.value);
    });

    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (filteredCommands.length > 0) {
          selectedIndex = (selectedIndex + 1) % filteredCommands.length;
          highlightSelected();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (filteredCommands.length > 0) {
          selectedIndex = (selectedIndex - 1 + filteredCommands.length) % filteredCommands.length;
          highlightSelected();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const cmd = filteredCommands[selectedIndex];
        if (cmd) {
          close();
          ES.commands.execute(cmd.id);
        }
      }
    });
  }

  function highlightSelected() {
    if (!listEl) return;
    const items = listEl.querySelectorAll('.command-palette-item');
    items.forEach((el, idx) => {
      el.classList.toggle('selected', idx === selectedIndex);
      if (idx === selectedIndex) {
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function renderList(query) {
    if (!listEl) return;
    const q = (query || '').trim().toLowerCase();
    const all = ES.commands.getAll();

    filteredCommands = all.filter((cmd) => {
      if (!q) return true;
      const hay = `${cmd.label} ${cmd.title || ''} ${cmd.id} ${cmd.group} ${cmd.shortcut || ''}`.toLowerCase();
      return hay.includes(q);
    });

    listEl.innerHTML = '';
    if (filteredCommands.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'command-palette-empty';
      empty.textContent = 'Команды не найдены';
      listEl.appendChild(empty);
      return;
    }

    filteredCommands.forEach((cmd, idx) => {
      const item = document.createElement('div');
      const enabled = typeof cmd.isEnabled === 'function' ? cmd.isEnabled() : true;
      item.className = `command-palette-item ${idx === selectedIndex ? 'selected' : ''} ${enabled ? '' : 'disabled'}`;

      const left = document.createElement('div');
      left.className = 'cp-item-left';
      const icon = document.createElement('span');
      icon.className = 'cp-item-icon';
      icon.textContent = cmd.icon || '▸';
      const lbl = document.createElement('span');
      lbl.className = 'cp-item-label';
      lbl.textContent = cmd.title || cmd.label;
      left.appendChild(icon);
      left.appendChild(lbl);

      item.appendChild(left);

      if (cmd.shortcut) {
        const sc = document.createElement('kbd');
        sc.className = 'cp-item-shortcut';
        sc.textContent = cmd.shortcut;
        item.appendChild(sc);
      }

      item.addEventListener('click', () => {
        if (!enabled) return;
        close();
        ES.commands.execute(cmd.id);
      });

      listEl.appendChild(item);
    });
  }

  function open() {
    ensureDOM();
    selectedIndex = 0;
    inputEl.value = '';
    renderList('');
    overlayEl.style.display = 'flex';
    setTimeout(() => inputEl.focus(), 10);
  }

  function close() {
    if (overlayEl) {
      overlayEl.style.display = 'none';
    }
  }

  function isOpen() {
    return Boolean(overlayEl && overlayEl.style.display !== 'none');
  }

  ES.commandPalette = {
    open,
    close,
    isOpen,
  };
})(typeof window !== 'undefined' ? window : globalThis);
