/**
 * Export Studio — Панель обозревателя измерительного снимка (Snapshot Explorer)
 */
(function (root) {
  'use strict';

  const ES = (root.ExportStudio = root.ExportStudio || {});
  const { state, showStatus } = ES;

  let rootContainer = null;

  function copyPlaceholder(text) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        showStatus(`Скопировано в буфер: ${text}`);
      }).catch(() => {});
    } else {
      showStatus(`Плейсхолдер: ${text}`);
    }
  }

  function renderContent() {
    if (!rootContainer) return;
    rootContainer.innerHTML = '';

    const snap = state.snapshot;
    if (!snap) {
      const empty = document.createElement('div');
      empty.className = 'panel-empty-hint';
      empty.textContent = 'Снимок данных ещё не загружен.';
      rootContainer.appendChild(empty);
      return;
    }

    // 1. Метаданные прибора и сессии
    const metaSec = document.createElement('div');
    metaSec.className = 'panel-section';
    metaSec.innerHTML = `
      <h4>Прибор и сессия</h4>
      <div class="info-box">
        <div><strong>Прибор:</strong> ${snap.device?.vendor || ''} ${snap.device?.model || '-'}</div>
        <div><strong>S/N:</strong> ${snap.device?.serial || '-'}</div>
        <div><strong>Сессия:</strong> ${snap.session?.title || '-'}</div>
        <div><strong>Оператор:</strong> ${snap.session?.operator || '-'}</div>
      </div>
    `;
    rootContainer.appendChild(metaSec);

    // 2. Кривые (Traces)
    const tracesSec = document.createElement('div');
    tracesSec.className = 'panel-section';
    const th4 = document.createElement('h4');
    const traces = Object.values(snap.traces || {});
    th4.textContent = `Кривые (${traces.length})`;
    tracesSec.appendChild(th4);

    if (traces.length === 0) {
      const hint = document.createElement('div');
      hint.className = 'panel-empty-hint';
      hint.textContent = 'Нет кривых';
      tracesSec.appendChild(hint);
    } else {
      traces.forEach((tr) => {
        const row = document.createElement('div');
        row.className = 'snapshot-item-row';
        const dot = document.createElement('span');
        dot.className = 'snapshot-trace-dot';
        dot.style.backgroundColor = tr.color || '#00E5FF';
        const lbl = document.createElement('span');
        lbl.className = 'snapshot-item-label';
        lbl.textContent = tr.name || tr.trace_id;
        const meta = document.createElement('span');
        meta.className = 'snapshot-item-meta';
        meta.textContent = `${(tr.x_data || []).length} pts`;
        row.appendChild(dot);
        row.appendChild(lbl);
        row.appendChild(meta);
        tracesSec.appendChild(row);
      });
    }
    rootContainer.appendChild(tracesSec);

    // 3. Метрики (клик копирует {{metric.key}})
    const metricsSec = document.createElement('div');
    metricsSec.className = 'panel-section';
    const mh4 = document.createElement('h4');
    const metrics = Object.values(snap.metrics || {});
    mh4.textContent = `Метрики (${metrics.length})`;
    metricsSec.appendChild(mh4);

    metrics.forEach((m) => {
      const row = document.createElement('div');
      row.className = 'snapshot-item-row clickable';
      row.title = `Нажмите, чтобы скопировать {{metric.${m.key}}}`;
      const lbl = document.createElement('span');
      lbl.className = 'snapshot-item-label';
      lbl.textContent = m.title || m.key;
      const val = document.createElement('span');
      val.className = 'snapshot-item-value';
      val.textContent = m.formatted_value || String(m.value ?? '-');
      row.appendChild(lbl);
      row.appendChild(val);
      row.addEventListener('click', () => copyPlaceholder(`{{metric.${m.key}}}`));
      metricsSec.appendChild(row);
    });
    rootContainer.appendChild(metricsSec);
  }

  function register() {
    if (!ES.panels) return;
    ES.panels.register({
      id: 'snapshot',
      title: 'Снимок',
      icon: '📊',
      defaultDock: 'left',
      render(container) {
        rootContainer = container;
        renderContent();
      },
      onActivate() {
        renderContent();
      },
    });
  }

  ES.snapshotPanel = {
    register,
    refresh: renderContent,
  };
})(typeof window !== 'undefined' ? window : globalThis);
