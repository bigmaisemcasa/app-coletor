// SUBSTITUA PELA URL DO SEU WEB APP DO GOOGLE APPS SCRIPT (/exec)
const API_URL = 'https://script.google.com/macros/s/AKfycbx01TRCKiHJlcreixvjp0ToNmI-M8RTNeSitaC9-hSZmkBNcdllIPdvMJeXtr3UBcOL/exec';

const STORAGE_KEYS = {
  OPERATOR: 'coletor_operator_v2',
  CATALOG: 'coletor_catalog_v2',
  ITEMS_PREFIX: 'coletor_items_v2_',
  OUTBOX_QUEUE: 'coletor_outbox_queue_v2'
};

const state = {
  operator: localStorage.getItem(STORAGE_KEYS.OPERATOR) || 'Operador 01',
  catalog: { lojas: [], departamentos: [], combos: [] },
  selectedLoja: '',
  selectedRota: '',
  selectedDept: '',
  rawItems: [],
  groupedProducts: [],
  filter: 'PENDENTES',
  highlightedSku: null,
  modalSku: null,
  isSyncing: false
};

const el = {
  headerTitle: document.getElementById('headerTitle'),
  netPill: document.getElementById('netPill'),
  queuePill: document.getElementById('queuePill'),
  opPill: document.getElementById('opPill'),
  btnSyncNow: document.getElementById('btnSyncNow'),
  btnChangeRoute: document.getElementById('btnChangeRoute'),
  routesView: document.getElementById('routesView'),
  pickingView: document.getElementById('pickingView'),
  operatorInput: document.getElementById('operatorInput'),
  lojaSelect: document.getElementById('lojaSelect'),
  rotaSelect: document.getElementById('rotaSelect'),
  deptSelect: document.getElementById('deptSelect'),
  comboSummary: document.getElementById('comboSummary'),
  btnStartPicking: document.getElementById('btnStartPicking'),
  btnReloadRoutes: document.getElementById('btnReloadRoutes'),
  scanInput: document.getElementById('scanInput'),
  btnFocusScan: document.getElementById('btnFocusScan'),
  chkSoftKeyboard: document.getElementById('chkSoftKeyboard'),
  routeProgressText: document.getElementById('routeProgressText'),
  feedbackBanner: document.getElementById('feedbackBanner'),
  productsList: document.getElementById('productsList'),
  pickModal: document.getElementById('pickModal'),
  modalTitle: document.getElementById('modalTitle'),
  modalProductInfo: document.getElementById('modalProductInfo'),
  modalOrderSelect: document.getElementById('modalOrderSelect'),
  modalQtyLabel: document.getElementById('modalQtyLabel'),
  modalQtyInput: document.getElementById('modalQtyInput'),
  modalStatusSelect: document.getElementById('modalStatusSelect'),
  modalReasonRow: document.getElementById('modalReasonRow'),
  modalReasonInput: document.getElementById('modalReasonInput'),
  btnModalCancel: document.getElementById('btnModalCancel'),
  btnModalCut: document.getElementById('btnModalCut'),
  btnModalConfirm: document.getElementById('btnModalConfirm')
};

function init() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  el.operatorInput.value = state.operator;
  el.operatorInput.addEventListener('change', () => {
    state.operator = el.operatorInput.value.trim() || 'Operador 01';
    localStorage.setItem(STORAGE_KEYS.OPERATOR, state.operator);
    updateStatusBar();
  });

  window.addEventListener('online', () => {
    updateStatusBar();
    flushQueue();
  });
  window.addEventListener('offline', updateStatusBar);

  el.btnSyncNow.addEventListener('click', () => flushQueue(true));
  el.btnChangeRoute.addEventListener('click', showSelectionView);
  el.btnReloadRoutes.addEventListener('click', loadCatalog);

  el.lojaSelect.addEventListener('change', () => {
    state.selectedLoja = el.lojaSelect.value;
    populateRotasAndDepts();
  });

  el.rotaSelect.addEventListener('change', () => {
    state.selectedRota = el.rotaSelect.value;
    populateDepts();
  });

  el.deptSelect.addEventListener('change', () => {
    state.selectedDept = el.deptSelect.value;
    updateComboSummary();
  });

  el.btnStartPicking.addEventListener('click', startPicking);

  document.querySelectorAll('.filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.filter = btn.dataset.filter;
      renderProducts();
    });
  });

  el.scanInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const code = el.scanInput.value.trim();
      el.scanInput.value = '';
      if (code) handleScan(code);
      focusScanner();
    }
  });

  el.btnFocusScan.addEventListener('click', focusScanner);
  el.chkSoftKeyboard.addEventListener('change', () => {
    el.scanInput.setAttribute('inputmode', el.chkSoftKeyboard.checked ? 'decimal' : 'none');
    focusScanner();
  });

  el.modalOrderSelect.addEventListener('change', syncModalWithSelectedOrder);
  el.modalStatusSelect.addEventListener('change', toggleReasonVisibility);
  el.btnModalCancel.addEventListener('click', closeModal);
  el.btnModalCut.addEventListener('click', () => submitModal('FALTA_CORTE'));
  el.btnModalConfirm.addEventListener('click', () => submitModal());

  updateStatusBar();
  loadCatalog();
  flushQueue();
}

function updateStatusBar() {
  const online = navigator.onLine;
  el.netPill.textContent = online ? 'Online' : 'Offline';
  el.netPill.className = 'pill ' + (online ? 'online' : 'offline');

  const queue = getQueue();
  el.queuePill.textContent = 'Fila: ' + queue.length;
  el.queuePill.className = 'pill ' + (queue.length > 0 ? 'queue' : '');

  el.opPill.textContent = 'Operador: ' + state.operator;
}

function focusScanner() {
  if (el.pickingView.classList.contains('hidden')) return;
  if (el.pickModal.classList.contains('open')) return;
  setTimeout(() => el.scanInput.focus(), 40);
}

function showFeedback(message, type = 'ok') {
  el.feedbackBanner.textContent = message;
  el.feedbackBanner.className = 'feedback-banner show feedback-' + type;
  if (type === 'err' && navigator.vibrate) navigator.vibrate([120, 60, 120]);
  else if (navigator.vibrate) navigator.vibrate(40);
}

async function loadCatalog() {
  state.operator = el.operatorInput.value.trim() || 'Operador 01';
  localStorage.setItem(STORAGE_KEYS.OPERATOR, state.operator);
  updateStatusBar();

  const cached = localStorage.getItem(STORAGE_KEYS.CATALOG);
  if (cached) {
    state.catalog = JSON.parse(cached);
    populateLojas();
  }

  try {
    const res = await fetch(API_URL + '?action=catalog');
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Falha ao carregar catálogo.');

    state.catalog = {
      lojas: data.lojas || [],
      departamentos: data.departamentos || [],
      combos: data.combos || []
    };
    localStorage.setItem(STORAGE_KEYS.CATALOG, JSON.stringify(state.catalog));
    populateLojas();
  } catch (err) {
    if (!cached) {
      el.comboSummary.textContent = 'Erro ao carregar lojas/rotas: ' + err.message;
    }
  }
}

function populateLojas() {
  const lojas = state.catalog.lojas || [];
  el.lojaSelect.innerHTML = lojas.length
    ? lojas.map((l) => `<option value="${escapeAttr(l)}">Loja ${escapeHtml(l)}</option>`).join('')
    : '<option value="">Sem lojas</option>';

  state.selectedLoja = el.lojaSelect.value;
  populateRotasAndDepts();
}

function populateRotasAndDepts() {
  const rotas = [
    ...new Set(
      (state.catalog.combos || [])
        .filter((c) => c.loja === state.selectedLoja)
        .map((c) => c.rota_id)
    )
  ].sort();

  el.rotaSelect.innerHTML = rotas.length
    ? rotas.map((r) => `<option value="${escapeAttr(r)}">${escapeHtml(r)}</option>`).join('')
    : '<option value="">Sem rotas</option>';

  state.selectedRota = el.rotaSelect.value;
  populateDepts();
}

function populateDepts() {
  const depts = [
    ...new Set(
      (state.catalog.combos || [])
        .filter((c) => c.loja === state.selectedLoja && c.rota_id === state.selectedRota)
        .map((c) => c.departamento)
    )
  ].sort();

  el.deptSelect.innerHTML = depts.length
    ? depts.map((d) => `<option value="${escapeAttr(d)}">${escapeHtml(d)}</option>`).join('')
    : '<option value="">Sem departamentos</option>';

  state.selectedDept = el.deptSelect.value;
  updateComboSummary();
}

function updateComboSummary() {
  const match = (state.catalog.combos || []).find(
    (c) =>
      c.loja === state.selectedLoja &&
      c.rota_id === state.selectedRota &&
      c.departamento === state.selectedDept
  );

  if (!match) {
    el.comboSummary.textContent = 'Selecione Loja, Rota e Departamento.';
    el.btnStartPicking.disabled = true;
    return;
  }

  el.comboSummary.textContent = `Loja ${match.loja} • ${match.rota_id} • ${match.departamento} — ${match.total_pedidos} pedido(s), ${match.total_itens} linha(s).`;
  el.btnStartPicking.disabled = false;
}

function showSelectionView() {
  el.headerTitle.textContent = 'Coletor • Seleção';
  el.btnChangeRoute.classList.add('hidden');
  el.pickingView.classList.add('hidden');
  el.routesView.classList.remove('hidden');
  el.feedbackBanner.className = 'feedback-banner';
  loadCatalog();
}

async function startPicking() {
  state.operator = el.operatorInput.value.trim() || 'Operador 01';
  localStorage.setItem(STORAGE_KEYS.OPERATOR, state.operator);

  const loja = el.lojaSelect.value;
  const rotaId = el.rotaSelect.value;
  const dept = el.deptSelect.value;
  if (!loja || !rotaId || !dept) return;

  state.selectedLoja = loja;
  state.selectedRota = rotaId;
  state.selectedDept = dept;
  state.highlightedSku = null;

  el.headerTitle.textContent = `L${loja} • ${rotaId} • ${dept}`;
  el.btnChangeRoute.classList.remove('hidden');
  el.routesView.classList.add('hidden');
  el.pickingView.classList.remove('hidden');
  updateStatusBar();

  const cacheKey = `${STORAGE_KEYS.ITEMS_PREFIX}${loja}_${rotaId}_${dept}`;
  const cached = localStorage.getItem(cacheKey);
  if (cached) {
    state.rawItems = JSON.parse(cached);
    groupItems();
    renderProducts();
  } else {
    el.productsList.innerHTML = '<div class="card">Carregando itens do departamento...</div>';
  }

  try {
    const url =
      API_URL +
      `?action=pickItems&loja=${encodeURIComponent(loja)}&rota_id=${encodeURIComponent(rotaId)}&departamento=${encodeURIComponent(dept)}`;
    const res = await fetch(url);
    const data = await res.json();
    if (data.ok && Array.isArray(data.items)) {
      state.rawItems = data.items;
      localStorage.setItem(cacheKey, JSON.stringify(state.rawItems));
      groupItems();
      renderProducts();
    }
  } catch (_) {
    showFeedback('Sem rede: exibindo dados salvos no coletor.', 'warn');
  }

  focusScanner();
}

function groupItems() {
  const map = {};

  state.rawItems.forEach((item) => {
    const skuKey = String(item.sku || '').trim() || ('EAN-' + String(item.ean || '').trim());
    if (!map[skuKey]) {
      map[skuKey] = {
        sku: String(item.sku || '').trim(),
        ean: String(item.ean || '').trim(),
        eans: Array.isArray(item.eans)
          ? item.eans.map((c) => String(c).trim())
          : String(item.ean || '')
              .split(',')
              .map((c) => c.trim())
              .filter(Boolean),
        descricao: String(item.descricao || '').trim(),
        tipo_medida: String(item.tipo_medida || 'UN').trim().toUpperCase(),
        departamento: String(item.departamento || state.selectedDept || '').trim(),
        total_solicitada: 0,
        total_separada: 0,
        linhas: []
      };
    }

    const g = map[skuKey];
    g.total_solicitada += Number(item.qtd_solicitada || 0);
    g.total_separada += Number(item.qtd_separada || 0);
    g.linhas.push(item);
  });

  state.groupedProducts = Object.values(map).map((g) => {
    const allFinal = g.linhas.every((l) =>
      ['CONCLUIDO', 'PARCIAL', 'FALTA_CORTE'].includes(String(l.status_item || '').toUpperCase())
    );
    const anyCut = g.linhas.some((l) =>
      ['PARCIAL', 'FALTA_CORTE'].includes(String(l.status_item || '').toUpperCase())
    );

    let grupoStatus = 'PENDENTE';
    if (allFinal && anyCut) grupoStatus = 'PARCIAL';
    else if (allFinal) grupoStatus = 'CONCLUIDO';

    return { ...g, grupoStatus };
  });
}

function renderProducts() {
  const totalGrupos = state.groupedProducts.length;
  const concluidosGrupos = state.groupedProducts.filter((g) => g.grupoStatus !== 'PENDENTE').length;
  el.routeProgressText.textContent = `Progresso: ${concluidosGrupos}/${totalGrupos} produtos`;

  const filtered = state.groupedProducts.filter((g) => {
    if (state.filter === 'PENDENTES') return g.grupoStatus === 'PENDENTE';
    if (state.filter === 'CONCLUIDOS') return g.grupoStatus !== 'PENDENTE';
    return true;
  });

  if (!filtered.length) {
    el.productsList.innerHTML =
      '<div class="card" style="text-align:center; color:var(--muted);">Nenhum produto neste filtro.</div>';
    return;
  }

  el.productsList.innerHTML = filtered
    .map((g) => {
      const cardClass = [
        'product-card',
        g.grupoStatus === 'CONCLUIDO' ? 'status-done' : '',
        g.grupoStatus === 'PARCIAL' ? 'status-partial' : '',
        state.highlightedSku === g.sku ? 'highlighted' : ''
      ]
        .filter(Boolean)
        .join(' ');

      const totalLabel =
        g.tipo_medida === 'KG'
          ? `${formatQty(g.total_solicitada, 'KG')} KG`
          : `${formatQty(g.total_solicitada, 'UN')} UN`;

      const linesHtml = g.linhas
        .map((l) => {
          const st = String(l.status_item || 'PENDENTE').toUpperCase();
          const unit = g.tipo_medida === 'KG' ? 'KG' : 'UN';
          return `
            <div class="order-line">
              <div class="order-line-info">
                <strong>${escapeHtml(l.pedido_id)} ${l.cliente ? '• ' + escapeHtml(l.cliente) : ''}</strong>
                <span class="order-line-meta">
                  Ped.: ${formatQty(l.qtd_solicitada, unit)} ${unit} |
                  Sep.: ${formatQty(l.qtd_separada, unit)} ${unit}
                  ${l.motivo_corte ? ' | ' + escapeHtml(l.motivo_corte) : ''}
                </span>
              </div>
              <span class="tag tag-${escapeAttr(st)}">${escapeHtml(st)}</span>
            </div>
          `;
        })
        .join('');

      return `
        <div class="${cardClass}" id="prod-${escapeAttr(g.sku)}">
          <div class="prod-top">
            <div>
              <div class="prod-sku">SKU ${escapeHtml(g.sku)} • ${escapeHtml(g.departamento)}</div>
              <div class="prod-ean">EAN: ${escapeHtml(g.ean || '-')}</div>
            </div>
            <div class="prod-total-badge">Total: ${escapeHtml(totalLabel)}</div>
          </div>

          <div class="prod-desc">${escapeHtml(g.descricao)}</div>

          <div class="order-lines">${linesHtml}</div>

          <div class="prod-actions">
            <button class="btn btn-success" type="button" onclick="openPickModal('${escapeAttr(g.sku)}', 'CONCLUIDO')">
              Separar / Baixar
            </button>
            <button class="btn btn-warning" type="button" onclick="openPickModal('${escapeAttr(g.sku)}', 'FALTA_CORTE')">
              Falta / Corte
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  if (state.highlightedSku) {
    const target = document.getElementById('prod-' + CSS.escape(state.highlightedSku));
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function handleScan(rawCode) {
  const code = String(rawCode).trim();
  const match = state.groupedProducts.find(
    (g) =>
      g.sku.toLowerCase() === code.toLowerCase() ||
      g.eans.some((ean) => ean === code)
  );

  if (!match) {
    showFeedback(`Código "${code}" não encontrado nesta seleção.`, 'err');
    return;
  }

  state.highlightedSku = match.sku;
  if (state.filter !== 'TODOS') {
    state.filter = 'TODOS';
    document.querySelectorAll('.filter-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.filter === 'TODOS');
    });
  }

  renderProducts();
  showFeedback(`Bipado: ${match.sku} — ${match.descricao}`, 'ok');
  openPickModal(match.sku, 'CONCLUIDO');
}

function openPickModal(sku, defaultStatus = 'CONCLUIDO') {
  const prod = state.groupedProducts.find((g) => g.sku === sku);
  if (!prod) return;

  state.modalSku = sku;
  el.modalTitle.textContent = `${prod.sku} • ${prod.descricao}`;
  el.modalProductInfo.textContent = `Total: ${formatQty(prod.total_solicitada, prod.tipo_medida)} ${prod.tipo_medida} | EAN: ${prod.ean || '-'}`;
  el.modalQtyLabel.textContent =
    prod.tipo_medida === 'KG' ? 'Peso Separado (KG)' : 'Quantidade Separada (UN)';

  const sortedLines = [...prod.linhas].sort(
    (a, b) => (a.status_item === 'PENDENTE' ? 0 : 1) - (b.status_item === 'PENDENTE' ? 0 : 1)
  );

  el.modalOrderSelect.innerHTML = sortedLines
    .map(
      (l) => `
      <option value="${escapeAttr(l.item_linha_id)}">
        ${escapeHtml(l.pedido_id)} (${escapeHtml(l.cliente || 'Cliente')}) — Ped.: ${formatQty(l.qtd_solicitada, prod.tipo_medida)} ${prod.tipo_medida} [${escapeHtml(l.status_item)}]
      </option>
    `
    )
    .join('');

  el.modalStatusSelect.value = defaultStatus;
  el.modalReasonInput.value = '';
  syncModalWithSelectedOrder();
  toggleReasonVisibility();

  el.pickModal.classList.add('open');
  if (prod.tipo_medida === 'KG') {
    setTimeout(() => el.modalQtyInput.focus(), 60);
  }
}

function syncModalWithSelectedOrder() {
  const prod = state.groupedProducts.find((g) => g.sku === state.modalSku);
  if (!prod) return;
  const linha = prod.linhas.find((l) => l.item_linha_id === el.modalOrderSelect.value);
  if (!linha) return;

  if (el.modalStatusSelect.value === 'FALTA_CORTE') {
    el.modalQtyInput.value = 0;
  } else {
    el.modalQtyInput.value = linha.qtd_separada > 0 ? linha.qtd_separada : linha.qtd_solicitada;
  }
  el.modalReasonInput.value = linha.motivo_corte || '';
}

function toggleReasonVisibility() {
  const st = el.modalStatusSelect.value;
  el.modalReasonRow.style.display = (st === 'PARCIAL' || st === 'FALTA_CORTE') ? 'block' : 'none';
  if (st === 'FALTA_CORTE') el.modalQtyInput.value = 0;
}

function closeModal() {
  el.pickModal.classList.remove('open');
  state.modalSku = null;
  focusScanner();
}

function submitModal(forcedStatus = null) {
  const prod = state.groupedProducts.find((g) => g.sku === state.modalSku);
  if (!prod) return;

  const linha = state.rawItems.find((l) => l.item_linha_id === el.modalOrderSelect.value);
  if (!linha) return;

  let statusItem = forcedStatus || el.modalStatusSelect.value;
  const qtdSeparada = Math.max(0, parseFloat(String(el.modalQtyInput.value || '0').replace(',', '.')) || 0);
  const motivoCorte = el.modalReasonInput.value.trim();

  if (statusItem === 'CONCLUIDO' && qtdSeparada < Number(linha.qtd_solicitada || 0)) {
    statusItem = qtdSeparada === 0 ? 'FALTA_CORTE' : 'PARCIAL';
  }

  linha.qtd_separada = qtdSeparada;
  linha.status_item = statusItem;
  linha.motivo_corte = motivoCorte;

  const cacheKey = `${STORAGE_KEYS.ITEMS_PREFIX}${state.selectedLoja}_${state.selectedRota}_${state.selectedDept}`;
  localStorage.setItem(cacheKey, JSON.stringify(state.rawItems));

  enqueueEvent(state.selectedLoja, state.selectedRota, state.selectedDept, {
    evento_id: 'EVT-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
    loja: state.selectedLoja,
    rota_id: state.selectedRota,
    departamento: state.selectedDept,
    item_linha_id: linha.item_linha_id,
    sku: linha.sku,
    pedido_id: linha.pedido_id,
    qtd_separada: qtdSeparada,
    status_item: statusItem,
    motivo_corte: motivoCorte,
    separador: state.operator
  });

  groupItems();
  renderProducts();
  closeModal();
  showFeedback(`Salvo ${linha.pedido_id} (${linha.sku}): ${statusItem}`, 'ok');
  flushQueue();
}

function getQueue() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.OUTBOX_QUEUE) || '[]');
  } catch (_) {
    return [];
  }
}

function saveQueue(q) {
  localStorage.setItem(STORAGE_KEYS.OUTBOX_QUEUE, JSON.stringify(q));
  updateStatusBar();
}

function enqueueEvent(loja, rotaId, departamento, evento) {
  const queue = getQueue();
  const key = `${loja}||${rotaId}||${departamento}`;
  let batch = queue.find((b) => b._key === key);
  if (!batch) {
    batch = {
      _key: key,
      action: 'savePick',
      loja: loja,
      rota_id: rotaId,
      departamento: departamento,
      separador: state.operator,
      eventos: []
    };
    queue.push(batch);
  }
  batch.separador = state.operator;
  batch.eventos.push(evento);
  saveQueue(queue);
}

async function flushQueue(manual = false) {
  if (state.isSyncing) return;
  const queue = getQueue();
  if (!queue.length) {
    if (manual) showFeedback('Nenhuma pendência na fila.', 'ok');
    return;
  }
  if (!navigator.onLine) {
    if (manual) showFeedback('Sem rede. Itens mantidos na fila.', 'warn');
    return;
  }

  state.isSyncing = true;
  const remaining = [];

  for (const batch of queue) {
    try {
      const cleanBatch = { ...batch };
      delete cleanBatch._key;
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(cleanBatch)
      });
      const data = await res.json();
      if (!data || !data.ok) remaining.push(batch);
    } catch (_) {
      remaining.push(batch);
    }
  }

  saveQueue(remaining);
  state.isSyncing = false;
  if (manual && remaining.length === 0) {
    showFeedback('Fila sincronizada com sucesso.', 'ok');
  }
}

function formatQty(val, unit) {
  const num = Number(val || 0);
  if (unit === 'KG') return num.toFixed(3).replace('.', ',');
  return String(num).replace('.', ',');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"');
}

function escapeAttr(str) {
  return String(str || '').replace(/'/g, '\\x27').replace(/"/g, '\\x22');
}

window.openPickModal = openPickModal;

init();