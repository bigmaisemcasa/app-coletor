// SUBSTITUA PELA URL DO SEU WEB APP DO GOOGLE APPS SCRIPT (/exec)
const API_URL = 'https://script.google.com/macros/s/AKfycbx01TRCKiHJlcreixvjp0ToNmI-M8RTNeSitaC9-hSZmkBNcdllIPdvMJeXtr3UBcOL/exec';

const STORAGE_KEYS = {
  OPERATOR: 'coletor_operator_v6',
  CATALOG_META: 'coletor_catalog_meta_v6',
  ITEMS_PREFIX: 'coletor_items_v6_',
  OUTBOX_QUEUE: 'coletor_outbox_queue_v6'
};

const IDB_CONFIG = {
  NAME: 'coletor_bigmais_db',
  VERSION: 1,
  STORE: 'kv'
};

const state = {
  operator: localStorage.getItem(STORAGE_KEYS.OPERATOR) || 'Operador 01',
  catalog: { lojas: [], departamentos: [], combos: [], produtos: [] },
  selectedLoja: '',
  selectedRota: '',
  selectedDept: '',
  rawItems: [],
  groupedProducts: [],
  filter: 'PENDENTES',
  highlightedSku: null,
  modalSku: null,
  modalSuggestion: null,
  isSyncing: false
};

let suggestionLookupTimer = null;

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
  modalCutSection: document.getElementById('modalCutSection'),
  modalSuggestionInput: document.getElementById('modalSuggestionInput'),
  btnClearSuggestion: document.getElementById('btnClearSuggestion'),
  modalSuggestionPreview: document.getElementById('modalSuggestionPreview'),
  modalReasonInput: document.getElementById('modalReasonInput'),
  btnModalCancel: document.getElementById('btnModalCancel'),
  btnModalCut: document.getElementById('btnModalCut'),
  btnModalConfirm: document.getElementById('btnModalConfirm')
};

function cleanupLegacyStorage() {
  try {
    ['coletor_catalog_v4', 'coletor_catalog_v5'].forEach((k) => localStorage.removeItem(k));
  } catch (_) {}
}

function safeSetLocalStorage(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (_) {
    return false;
  }
}

function idbPut(key, value) {
  return new Promise((resolve) => {
    if (!('indexedDB' in window)) return resolve(false);
    try {
      const req = indexedDB.open(IDB_CONFIG.NAME, IDB_CONFIG.VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_CONFIG.STORE)) {
          db.createObjectStore(IDB_CONFIG.STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(IDB_CONFIG.STORE, 'readwrite');
        tx.objectStore(IDB_CONFIG.STORE).put(value, key);
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          resolve(false);
        };
      };
      req.onerror = () => resolve(false);
    } catch (_) {
      resolve(false);
    }
  });
}

function idbGet(key) {
  return new Promise((resolve) => {
    if (!('indexedDB' in window)) return resolve(null);
    try {
      const req = indexedDB.open(IDB_CONFIG.NAME, IDB_CONFIG.VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_CONFIG.STORE)) {
          db.createObjectStore(IDB_CONFIG.STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(IDB_CONFIG.STORE, 'readonly');
        const getReq = tx.objectStore(IDB_CONFIG.STORE).get(key);
        getReq.onsuccess = () => {
          db.close();
          resolve(getReq.result || null);
        };
        getReq.onerror = () => {
          db.close();
          resolve(null);
        };
      };
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
}

function init() {
  cleanupLegacyStorage();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  el.operatorInput.value = state.operator;
  el.operatorInput.addEventListener('change', () => {
    state.operator = el.operatorInput.value.trim() || 'Operador 01';
    safeSetLocalStorage(STORAGE_KEYS.OPERATOR, state.operator);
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

  el.chkSoftKeyboard.addEventListener('change', () => {
    el.scanInput.setAttribute('inputmode', el.chkSoftKeyboard.checked ? 'decimal' : 'none');
    focusScanner();
  });

  el.modalOrderSelect.addEventListener('change', syncModalWithSelectedOrder);
  el.modalStatusSelect.addEventListener('change', toggleCutVisibility);

  el.modalSuggestionInput.addEventListener('input', () => {
    resolveSuggestionInput(el.modalSuggestionInput.value);
  });
  el.modalSuggestionInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      resolveSuggestionInput(el.modalSuggestionInput.value);
    }
  });
  el.btnClearSuggestion.addEventListener('click', () => {
    el.modalSuggestionInput.value = '';
    state.modalSuggestion = null;
    updateSuggestionPreview();
    el.modalSuggestionInput.focus();
  });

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

function parseEanList(rawEan) {
  if (Array.isArray(rawEan)) {
    return [...new Set(rawEan.map((c) => String(c || '').trim()).filter(Boolean))];
  }
  return [
    ...new Set(
      String(rawEan || '')
        .split(/[,;|]+/)
        .map((c) => c.trim())
        .filter(Boolean)
    )
  ];
}

function parseScaleBarcode(rawCode) {
  const digits = String(rawCode || '').replace(/\D/g, '');
  if (digits.length !== 13 || !digits.startsWith('2')) {
    return null;
  }

  const raw5 = digits.slice(1, 6);
  const raw5NoZero = String(parseInt(raw5, 10));
  const raw6 = digits.slice(1, 7);
  const raw6NoZero = String(parseInt(raw6, 10));

  const weightGrams = parseInt(digits.slice(7, 12), 10);
  const weightKg = isNaN(weightGrams) ? null : weightGrams / 1000;

  return {
    candidates: [...new Set([raw5, raw5NoZero, raw6, raw6NoZero].filter(Boolean))],
    weightKg
  };
}

function matchesProductCode(product, rawCode, scaleInfo) {
  const code = String(rawCode || '').trim();
  if (!code) return false;

  const skuStr = String(product.sku || '').trim();
  const skuClean = String(parseInt(skuStr, 10)) || skuStr.toLowerCase();
  const eans = parseEanList(product.eans && product.eans.length ? product.eans : product.ean);

  if (skuStr.toLowerCase() === code.toLowerCase() || eans.some((ean) => ean === code)) {
    return true;
  }

  if (scaleInfo) {
    return scaleInfo.candidates.some((cand) => {
      if (skuStr.toLowerCase() === cand.toLowerCase() || skuClean === cand) {
        return true;
      }
      return eans.some((ean) => {
        const eanClean = String(parseInt(ean, 10));
        return (
          ean === cand ||
          eanClean === cand ||
          (eanClean.length > 1 && eanClean.slice(0, -1) === cand)
        );
      });
    });
  }

  return false;
}

async function loadCatalog() {
  state.operator = el.operatorInput.value.trim() || 'Operador 01';
  safeSetLocalStorage(STORAGE_KEYS.OPERATOR, state.operator);
  updateStatusBar();

  const cachedMetaRaw = localStorage.getItem(STORAGE_KEYS.CATALOG_META);
  if (cachedMetaRaw) {
    try {
      const meta = JSON.parse(cachedMetaRaw);
      state.catalog.lojas = meta.lojas || [];
      state.catalog.departamentos = meta.departamentos || [];
      state.catalog.combos = meta.combos || [];
      populateLojas();
    } catch (_) {}
  }

  if (!state.catalog.produtos.length) {
    const cachedProds = await idbGet('catalog_produtos');
    if (Array.isArray(cachedProds) && cachedProds.length) {
      state.catalog.produtos = cachedProds;
    }
  }

  try {
    const res = await fetch(API_URL + '?action=catalog');
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Falha ao carregar catálogo.');

    const meta = {
      lojas: data.lojas || [],
      departamentos: data.departamentos || [],
      combos: data.combos || []
    };
    const produtos = data.produtos || [];

    state.catalog = {
      ...meta,
      produtos
    };

    // Salva apenas metadados leves no localStorage (evita QuotaExceededError)
    safeSetLocalStorage(STORAGE_KEYS.CATALOG_META, JSON.stringify(meta));
    // Salva base completa de produtos no IndexedDB em segundo plano
    idbPut('catalog_produtos', produtos);

    populateLojas();
  } catch (err) {
    if (!cachedMetaRaw) {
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
  safeSetLocalStorage(STORAGE_KEYS.OPERATOR, state.operator);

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
      safeSetLocalStorage(cacheKey, JSON.stringify(state.rawItems));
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
    const itemEans = parseEanList(item.eans && item.eans.length ? item.eans : item.ean);

    if (!map[skuKey]) {
      map[skuKey] = {
        sku: String(item.sku || '').trim(),
        eans: [...itemEans],
        descricao: String(item.descricao || '').trim(),
        tipo_medida: String(item.tipo_medida || 'UN').trim().toUpperCase(),
        departamento: String(item.departamento || state.selectedDept || '').trim(),
        total_solicitada: 0,
        total_separada: 0,
        linhas: []
      };
    } else {
      map[skuKey].eans = [...new Set([...map[skuKey].eans, ...itemEans])];
    }

    const g = map[skuKey];
    g.ean = g.eans.join(', ');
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
          const sugText = l.sugestao_sku
            ? ` | Troca: SKU ${escapeHtml(l.sugestao_sku)}${l.sugestao_descricao ? ' (' + escapeHtml(l.sugestao_descricao) + ')' : ''}`
            : '';

          return `
            <div class="order-line">
              <div class="order-line-info">
                <strong>${escapeHtml(l.pedido_id)} ${l.cliente ? '• ' + escapeHtml(l.cliente) : ''}</strong>
                <span class="order-line-meta">
                  Ped.: ${formatQty(l.qtd_solicitada, unit)} ${unit} |
                  Sep.: ${formatQty(l.qtd_separada, unit)} ${unit}
                  ${sugText}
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
              <div class="prod-ean">EAN(s): ${escapeHtml(g.ean || '-')}</div>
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
  const scaleInfo = parseScaleBarcode(code);

  const match = state.groupedProducts.find((g) => matchesProductCode(g, code, scaleInfo));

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
  const pesoMsg =
    scaleInfo && scaleInfo.weightKg !== null
      ? ` (${formatQty(scaleInfo.weightKg, 'KG')} KG)`
      : '';
  showFeedback(`Bipado: ${match.sku} — ${match.descricao}${pesoMsg}`, 'ok');
  openPickModal(match.sku, 'CONCLUIDO', scaleInfo ? scaleInfo.weightKg : null);
}

function resolveSuggestionInput(rawCode) {
  const code = String(rawCode || '').trim();
  if (!code) {
    state.modalSuggestion = null;
    updateSuggestionPreview();
    return;
  }

  const scaleInfo = parseScaleBarcode(code);

  let found = state.groupedProducts.find((g) => matchesProductCode(g, code, scaleInfo));

  if (!found && Array.isArray(state.catalog.produtos)) {
    found = state.catalog.produtos.find((p) => matchesProductCode(p, code, scaleInfo));
  }

  if (found) {
    const eanList = parseEanList(found.eans && found.eans.length ? found.eans : found.ean);
    state.modalSuggestion = {
      sku: String(found.sku || '').trim(),
      ean: eanList.join(', '),
      descricao: String(found.descricao || '').trim(),
      departamento: String(found.departamento || '').trim(),
      vender_em: String(found.vender_em || found.tipo_medida || '').trim(),
      peso_lido: scaleInfo && scaleInfo.weightKg !== null ? scaleInfo.weightKg : null,
      codigo_digitado: code,
      encontrado: true
    };
    updateSuggestionPreview();
    return;
  }

  const fallbackSku = scaleInfo ? scaleInfo.candidates[1] || code : code;
  state.modalSuggestion = {
    sku: fallbackSku,
    ean: code !== fallbackSku ? code : '',
    descricao: '',
    departamento: '',
    vender_em: scaleInfo ? 'KG' : '',
    peso_lido: scaleInfo && scaleInfo.weightKg !== null ? scaleInfo.weightKg : null,
    codigo_digitado: code,
    encontrado: false
  };
  updateSuggestionPreview();

  clearTimeout(suggestionLookupTimer);
  suggestionLookupTimer = setTimeout(async () => {
    if (!navigator.onLine) return;
    try {
      const res = await fetch(API_URL + `?action=findProduct&code=${encodeURIComponent(code)}`);
      const data = await res.json();
      if (data && data.ok && data.product && el.modalSuggestionInput.value.trim() === code) {
        const p = data.product;
        const eanList = parseEanList(p.ean);
        state.modalSuggestion = {
          sku: String(p.sku || '').trim(),
          ean: eanList.join(', '),
          descricao: String(p.descricao || '').trim(),
          departamento: String(p.departamento || '').trim(),
          vender_em: String(p.vender_em || '').trim(),
          peso_lido: scaleInfo && scaleInfo.weightKg !== null ? scaleInfo.weightKg : null,
          codigo_digitado: code,
          encontrado: true
        };
        updateSuggestionPreview();
      }
    } catch (_) {}
  }, 250);
}

function updateSuggestionPreview() {
  if (!state.modalSuggestion) {
    el.modalSuggestionPreview.innerHTML = 'Nenhuma sugestão informada.';
    return;
  }

  const s = state.modalSuggestion;

  if (s.encontrado && s.descricao) {
    const pesoHtml =
      s.peso_lido !== null
        ? `<span><strong>Peso etiqueta:</strong> ${escapeHtml(formatQty(s.peso_lido, 'KG'))} KG</span>`
        : '';

    el.modalSuggestionPreview.innerHTML = `
      <div class="suggestion-card-title">${escapeHtml(s.descricao)}</div>
      <div class="suggestion-card-grid">
        <span><strong>SKU:</strong> ${escapeHtml(s.sku || '-')}</span>
        <span><strong>Venda:</strong> ${escapeHtml(s.vender_em || '-')}</span>
        <span><strong>Depto:</strong> ${escapeHtml(s.departamento || '-')}</span>
        ${pesoHtml}
        <span class="suggestion-card-full"><strong>EAN(s):</strong> ${escapeHtml(s.ean || '-')}</span>
      </div>
    `;
  } else {
    el.modalSuggestionPreview.innerHTML = `
      <div style="color:#fde68a; font-weight:700;">
        Código registrado: ${escapeHtml(s.sku)}
      </div>
      <div style="font-size:12px; color:#94a3b8; margin-top:2px;">
        Produto não localizado no cache da base (clique em "Atualizar" na tela inicial se cadastrou recentemente).
      </div>
    `;
  }
}

function openPickModal(sku, defaultStatus = 'CONCLUIDO', scannedWeight = null) {
  const prod = state.groupedProducts.find((g) => g.sku === sku);
  if (!prod) return;

  state.modalSku = sku;
  state.modalSuggestion = null;

  el.modalTitle.textContent = `${prod.sku} • ${prod.descricao}`;
  el.modalProductInfo.textContent = `Total: ${formatQty(prod.total_solicitada, prod.tipo_medida)} ${prod.tipo_medida} | EAN(s): ${prod.ean || '-'}`;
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
  syncModalWithSelectedOrder();
  toggleCutVisibility();

  if (scannedWeight !== null && prod.tipo_medida === 'KG' && el.modalStatusSelect.value !== 'FALTA_CORTE') {
    el.modalQtyInput.value = scannedWeight;
  }

  el.pickModal.classList.add('open');

  if (defaultStatus === 'FALTA_CORTE') {
    setTimeout(() => el.modalSuggestionInput.focus(), 60);
  } else if (prod.tipo_medida === 'KG') {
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

  if (linha.sugestao_sku) {
    el.modalSuggestionInput.value = linha.sugestao_sku;
    resolveSuggestionInput(linha.sugestao_sku);
  } else {
    el.modalSuggestionInput.value = '';
    state.modalSuggestion = null;
    updateSuggestionPreview();
  }
}

function toggleCutVisibility() {
  const st = el.modalStatusSelect.value;
  const isCut = st === 'PARCIAL' || st === 'FALTA_CORTE';
  el.modalCutSection.style.display = isCut ? 'block' : 'none';
  if (st === 'FALTA_CORTE') {
    el.modalQtyInput.value = 0;
    setTimeout(() => el.modalSuggestionInput.focus(), 50);
  }
}

function closeModal() {
  el.pickModal.classList.remove('open');
  state.modalSku = null;
  state.modalSuggestion = null;
  focusScanner();
}

function submitModal(forcedStatus = null) {
  const prod = state.groupedProducts.find((g) => g.sku === state.modalSku);
  if (!prod) return;

  const linha = state.rawItems.find((l) => l.item_linha_id === el.modalOrderSelect.value);
  if (!linha) return;

  let statusItem = forcedStatus || el.modalStatusSelect.value;
  const qtdSeparada = Math.max(0, parseFloat(String(el.modalQtyInput.value || '0').replace(',', '.')) || 0);
  let motivoCorte = el.modalReasonInput.value.trim();

  if (statusItem === 'CONCLUIDO' && qtdSeparada < Number(linha.qtd_solicitada || 0)) {
    statusItem = qtdSeparada === 0 ? 'FALTA_CORTE' : 'PARCIAL';
  }

  const isCut = statusItem === 'PARCIAL' || statusItem === 'FALTA_CORTE';
  const sug = isCut ? state.modalSuggestion : null;

  if (sug && sug.sku) {
    const sugLabel = `Sugestão: SKU ${sug.sku}${sug.descricao ? ' - ' + sug.descricao : ''}`;
    if (!motivoCorte.includes(`SKU ${sug.sku}`)) {
      motivoCorte = motivoCorte ? `${sugLabel} | ${motivoCorte}` : sugLabel;
    }
  }

  linha.qtd_separada = qtdSeparada;
  linha.status_item = statusItem;
  linha.motivo_corte = motivoCorte;
  linha.sugestao_sku = sug ? sug.sku : '';
  linha.sugestao_ean = sug ? sug.ean : '';
  linha.sugestao_descricao = sug ? sug.descricao : '';

  const cacheKey = `${STORAGE_KEYS.ITEMS_PREFIX}${state.selectedLoja}_${state.selectedRota}_${state.selectedDept}`;
  safeSetLocalStorage(cacheKey, JSON.stringify(state.rawItems));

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
    sugestao_sku: sug ? sug.sku : '',
    sugestao_ean: sug ? sug.ean : '',
    sugestao_descricao: sug ? sug.descricao : '',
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
  safeSetLocalStorage(STORAGE_KEYS.OUTBOX_QUEUE, JSON.stringify(q));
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
    .replace(/&/g, '&' + 'amp;')
    .replace(/</g, '&' + 'lt;')
    .replace(/>/g, '&' + 'gt;')
    .replace(/"/g, '&' + 'quot;');
}

function escapeAttr(str) {
  return String(str || '')
    .replace(/'/g, '&' + '#39;')
    .replace(/"/g, '&' + 'quot;');
}

window.openPickModal = openPickModal;

init();