import {
  addPayment, addRecord, balances, creditTotal, importLedger, maxProducts, money,
  neighborKey, openDatabase, parsePaymentAmount, parsePrice, PaymentError,
  readLedger, readableDate, readableMonth, today, validateRecord
} from './records.js';
import { parseBackup, serializeBackup } from './backups.js';
import { cloudEnabled } from './firebase-config.js';

const get = (id) => document.getElementById(id);
const form = get('credit-form');
const productLines = get('product-lines');
const monthFilter = get('month-filter');
const neighborFilter = get('neighbor-filter');
const paymentNeighbor = get('payment-neighbor');
const paymentDialog = get('payment-dialog');
const paymentAmount = get('payment-amount');
const partialPayment = get('partial-payment');
const fullPayment = get('full-payment');
const creditDialog = get('credit-dialog');
const neighborInput = get('neighbor');
const creditPicker = createNeighborPicker(neighborInput, () => showError(get('form-error'), ''));
const paymentPicker = createNeighborPicker(paymentNeighbor, selectPaymentNeighbor);
const backupDialog = get('backup-dialog');
let ledger;
let administrator = false;
let stopLedger;
let records = [];
let payments = [];
let registeredNeighbors = new Map();
let workerNames = new Map();
let currentBalances = new Map();
let paymentDraft;
let rendered = 0;
let writePending = false;
let installEvent;
let noticeTimer;

function notify(message) {
  get('notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { get('notice').textContent = ''; }, 4500);
}

function showError(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function setBusy(busy) {
  writePending = busy;
  for (const id of ['save-credit', 'import-button', 'export-button', 'migrate-button', 'open-payments']) {
    get(id).disabled = busy || !ledger;
  }
  get('session-signout').disabled = busy;
  get('close-entry').disabled = busy;
  renderPaymentControls();
}

function entryId() {
  return `${Date.now()}-${crypto.randomUUID()}`;
}

function paymentName(kind) {
  return kind === 'full' ? 'Pago total' : 'Abono';
}

function showActor(parent, record) {
  const name = workerNames.get(record.actorUid) ?? record.actorEmail;
  if (!name) return;
  const actor = document.createElement('small');
  actor.className = 'credit-actor';
  actor.textContent = `${record.imported ? 'Importado por' : 'Registrado por'} ${name}`;
  parent.append(actor);
}

function refreshMonthOptions() {
  const current = today().slice(0, 7);
  const selected = monthFilter.value || (monthFilter.options.length === 1 ? current : '');
  const dates = records.concat(payments).map(({ date }) => date.slice(0, 7));
  const months = new Set([current, ...dates]);
  if (selected) months.add(selected);

  monthFilter.replaceChildren(new Option('Todos los meses', ''));
  for (const month of [...months].sort().reverse()) {
    monthFilter.add(new Option(readableMonth(month), month));
  }
  monthFilter.value = selected;
}

function renderHistory() {
  const selectedMonth = monthFilter.value;
  const selectedNeighbor = neighborFilter.value;
  const matches = ({ date, neighbor }) => date.startsWith(selectedMonth)
    && (!selectedNeighbor || neighborKey(neighbor) === selectedNeighbor);
  const visibleCredits = records.filter(matches);
  const visible = visibleCredits.concat(payments.filter(matches));
  visible.sort((first, second) => second.date.localeCompare(first.date) || second.id.localeCompare(first.id));

  const outstanding = selectedNeighbor
    ? currentBalances.get(selectedNeighbor) ?? 0n
    : [...currentBalances.values()].reduce((total, balance) => total + balance, 0n);
  get('total-credit').textContent = money(outstanding);
  get('period-credit').textContent = money(visibleCredits.reduce((total, record) => total + BigInt(creditTotal(record)), 0n));
  get('credit-count').textContent = visibleCredits.length;
  get('neighbor-count').textContent = new Set(visible.map(({ neighbor }) => neighborKey(neighbor))).size;

  const list = get('credit-list');
  const openCredits = new Set([...list.querySelectorAll('details[open]')].map((detail) => detail.dataset.id));
  const fragment = document.createDocumentFragment();

  for (const record of visible) {
    if ('amount' in record) {
      const row = get('payment-template').content.cloneNode(true);
      row.querySelector('.credit-name').textContent = record.neighbor;
      row.querySelector('.credit-meta').textContent = `${readableDate(record.date)} · ${paymentName(record.kind)}`;
      showActor(row.querySelector('.credit-description'), record);
      row.querySelector('.credit-total').textContent = `−${money(BigInt(record.amount))}`;
      fragment.append(row);
      continue;
    }
    const row = get('credit-template').content.cloneNode(true);
    const detail = row.querySelector('details');
    detail.dataset.id = record.id;
    detail.open = openCredits.has(record.id);
    row.querySelector('.avatar').textContent = record.neighbor.split(/\s+/u).slice(0, 2)
      .map((word) => Array.from(word)[0]).join('').toLocaleUpperCase('es-CL');
    row.querySelector('.credit-name').textContent = record.neighbor;
    const itemCount = record.items.length === 1 ? '1 producto' : `${record.items.length} productos`;
    row.querySelector('.credit-meta').textContent = `${readableDate(record.date)} · ${itemCount}`;
    showActor(row.querySelector('.credit-description'), record);
    row.querySelector('.credit-total').textContent = money(creditTotal(record));

    const items = row.querySelector('.credit-products');
    for (const item of record.items) {
      const line = document.createElement('li');
      const name = document.createElement('span');
      const price = document.createElement('strong');
      name.textContent = item.name;
      price.textContent = money(item.price);
      line.append(name, price);
      items.append(line);
    }
    fragment.append(row);
  }
  list.replaceChildren(fragment);

  get('empty-state').hidden = visible.length > 0;
  const filtered = Boolean((selectedMonth || selectedNeighbor) && records.length);
  get('empty-title').textContent = filtered ? 'Sin movimientos para estos filtros' : 'Aún no hay fiados';
  get('empty-description').textContent = filtered ? 'Elige otro mes o vecino para consultar sus movimientos.' : 'Los fiados que anotes aparecerán aquí.';
  get('empty-action').textContent = filtered ? 'Quitar filtros' : 'Anotar un fiado';
  get('empty-action').dataset.action = filtered ? 'all' : 'new';
}

async function refreshRecords() {
  const request = ++rendered;
  const stored = await ledger.readLedger();
  if (request !== rendered) return;
  applyRecords(stored);
}

function applyRecords(stored) {
  ({ records, payments } = stored);
  currentBalances = balances(records, payments);
  refreshMonthOptions();
  const neighbors = new Map(records.map(({ neighbor }) => [neighborKey(neighbor), neighbor]));
  const sorted = [...neighbors].sort((a, b) => a[1].localeCompare(b[1], 'es-CL'));
  registeredNeighbors = new Map(sorted);
  const names = [...registeredNeighbors.values()];
  creditPicker.setNames(names);
  paymentPicker.setNames(names);
  const selected = neighborFilter.value;
  neighborFilter.replaceChildren(new Option('Todos los vecinos', ''), ...sorted.map(([key, name]) => new Option(name, key)));
  neighborFilter.value = registeredNeighbors.has(selected) ? selected : '';
  showError(get('load-error'), '');
  renderPaymentControls();
  renderHistory();
}

function renderPaymentControls() {
  const balance = paymentDraft?.balance ?? 0n;
  const canPay = balance > 0n;
  const partial = paymentDraft?.kind !== 'full';
  get('payment-balance').textContent = paymentDraft ? money(balance) : '—';
  let description = '';
  if (paymentDraft && !canPay) description = 'Este vecino no tiene saldo pendiente.';
  if (!paymentDraft && paymentNeighbor.value.trim()) description = 'Elige un vecino registrado del listado.';
  if (canPay && ledger?.shared && !navigator.onLine) description = 'Conéctate para confirmar el pago con el saldo del negocio.';
  showError(get('payment-description'), description);
  get('payment-options').hidden = !canPay;
  paymentPicker.setDisabled(writePending);
  get('close-payment').disabled = writePending;
  partialPayment.disabled = writePending || balance <= 1n;
  fullPayment.disabled = writePending || !canPay;
  partialPayment.checked = partial;
  fullPayment.checked = !partial;
  get('payment-amount-field').hidden = !partial;
  paymentAmount.required = canPay && partial;
  paymentAmount.disabled = writePending || !canPay || !partial;
  get('payment-total-field').hidden = partial;
  get('payment-total').textContent = money(balance);
  get('confirm-payment').disabled = writePending || !canPay || Boolean(ledger?.shared && !navigator.onLine);
  get('confirm-payment').textContent = !canPay ? 'Confirmar pago' : partial ? 'Confirmar abono' : 'Confirmar pago total';
}

function selectPaymentNeighbor() {
  const key = neighborKey(paymentNeighbor.value);
  const neighbor = registeredNeighbors.get(key);
  const balance = currentBalances.get(key) ?? 0n;
  paymentDraft = neighbor ? {
    key, balance, neighbor,
    kind: balance === 1n ? 'full' : 'partial'
  } : undefined;
  paymentAmount.value = '';
  showError(get('payment-error'), '');
  renderPaymentControls();
}

get('open-payments').addEventListener('click', () => {
  if (neighborFilter.value) paymentNeighbor.value = registeredNeighbors.get(neighborFilter.value);
  paymentPicker.syncNativeSelection();
  selectPaymentNeighbor();
  paymentDialog.showModal();
});
paymentDialog.addEventListener('close', () => paymentPicker.close());
get('payment-form').addEventListener('change', ({ target }) => {
  if (target.name !== 'payment-kind' || !paymentDraft) return;
  paymentDraft.kind = target.value;
  showError(get('payment-error'), '');
  renderPaymentControls();
});
paymentAmount.addEventListener('input', () => showError(get('payment-error'), ''));
paymentDialog.addEventListener('cancel', (event) => {
  if (writePending) event.preventDefault();
});
get('payment-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!ledger || writePending || !paymentDraft || paymentDraft.balance <= 0n || (ledger.shared && !navigator.onLine)) return;

  const activeLedger = ledger;
  const { kind, key, neighbor, balance } = paymentDraft;
  const amount = kind === 'full' ? balance : parsePaymentAmount(paymentAmount.value);
  if (kind === 'partial' && (amount <= 0n || amount >= balance)) {
    showError(get('payment-error'), `Ingresa un monto mayor que $0 y menor que ${money(balance)}.`);
    paymentAmount.focus();
    return;
  }

  showError(get('payment-error'), '');
  setBusy(true);
  try {
    await activeLedger.addPayment({ id: entryId(), neighbor, date: today(), kind, amount: amount.toString() }, balance);
  } catch (error) {
    if (activeLedger !== ledger) return;
    if (error instanceof PaymentError) {
      await refreshRecords().catch(() => {});
      if (activeLedger !== ledger) return;
      paymentDraft.balance = currentBalances.get(key) ?? 0n;
      if (paymentDraft.balance === 1n) paymentDraft.kind = 'full';
      showError(get('payment-error'), error.message);
    } else {
      showError(get('payment-error'), 'No se pudo guardar el pago. Vuelve a intentarlo.');
    }
    setBusy(false);
    return;
  }

  if (activeLedger !== ledger) return;
  notify(kind === 'full' ? 'Pago total guardado.' : 'Abono guardado.');
  try {
    await refreshRecords();
  } catch {
    showError(get('load-error'), 'El pago se guardó. Vuelve a abrir la app para actualizar el historial.');
  } finally {
    if (activeLedger === ledger) {
      setBusy(false);
      paymentDialog.close();
      get('open-payments').focus();
    }
  }
});

function syncProducts() {
  const lines = [...productLines.children];
  const total = lines.reduce((sum, line) => sum + parsePrice(line.querySelector('.item-price').value), 0);
  get('entry-total').textContent = money(total);
  get('add-product').disabled = lines.length >= maxProducts;
  lines.forEach((line, index) => {
    line.querySelector('.remove-product').disabled = lines.length === 1;
    line.querySelector('.product-name span').textContent = `Producto ${index + 1}`;
    line.querySelector('.product-price .sr-only').textContent = `Precio en pesos del producto ${index + 1}`;
  });
}

function addProduct(focus = false) {
  if (productLines.children.length >= maxProducts) return;
  const row = get('product-template').content.cloneNode(true);
  const line = row.firstElementChild;
  line.querySelector('.remove-product').addEventListener('click', () => {
    const nextFocus = line.nextElementSibling ?? line.previousElementSibling;
    line.remove();
    syncProducts();
    nextFocus.querySelector('.item-name').focus();
  });
  productLines.append(row);
  syncProducts();
  if (focus) line.querySelector('.item-name').focus();
}

function resetForm() {
  form.reset();
  get('credit-date').value = today();
  productLines.replaceChildren();
  addProduct();
}

function searchKey(name) {
  return neighborKey(name).normalize('NFD').replace(/\p{M}/gu, '');
}

function createNeighborPicker(input, onValueChange) {
  const toggle = input.parentElement.querySelector('button');
  const nativeSelect = input.parentElement.querySelector('select');
  const list = get(input.getAttribute('aria-controls'));
  let names = [];

  function syncNativeSelection() {
    const key = neighborKey(input.value);
    nativeSelect.value = key === '' ? '' : names.find((name) => neighborKey(name) === key) ?? '';
  }

  function setOpen(open) {
    list.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Ocultar vecinos registrados' : 'Mostrar vecinos registrados');
    input.removeAttribute('aria-activedescendant');
  }

  function showOptions(query = input.value) {
    const terms = searchKey(query).split(' ');
    const matches = names.filter((name) => {
      const searchable = searchKey(name);
      return terms.every((term) => searchable.includes(term));
    });
    const options = matches.map((name, index) => {
      const option = document.createElement('li');
      option.id = `${input.id}-option-${index}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      option.textContent = name;
      return option;
    });
    list.replaceChildren(...options);
    setOpen(options.length > 0);
  }

  function selectName(name) {
    input.value = name;
    syncNativeSelection();
    setOpen(false);
    onValueChange();
  }

  input.addEventListener('input', () => {
    syncNativeSelection();
    showOptions();
    onValueChange();
  });
  nativeSelect.addEventListener('change', () => selectName(nativeSelect.value));
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    const selected = input.getAttribute('aria-activedescendant');
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) showOptions();
      if (list.hidden) return;
      const options = [...list.children];
      const index = options.findIndex((option) => option.id === selected);
      const next = event.key === 'ArrowDown'
        ? Math.min(index + 1, options.length - 1)
        : index < 0 ? options.length - 1 : Math.max(0, index - 1);
      options[index]?.setAttribute('aria-selected', 'false');
      options[next].setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', options[next].id);
      options[next].scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && selected) {
      event.preventDefault();
      selectName(get(selected).textContent);
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      setOpen(false);
    }
  });
  input.addEventListener('blur', () => setOpen(false));
  toggle.addEventListener('mousedown', (event) => event.preventDefault());
  toggle.addEventListener('click', () => {
    const open = !list.hidden;
    input.focus();
    if (open) setOpen(false);
    else showOptions('');
  });
  list.addEventListener('mousedown', (event) => event.preventDefault());
  list.addEventListener('click', ({ target }) => {
    const option = target.closest('[role="option"]');
    if (option) {
      selectName(option.textContent);
      input.focus();
    }
  });

  return {
    setNames(values) {
      names = values;
      toggle.hidden = names.length === 0;
      nativeSelect.parentElement.hidden = toggle.hidden;
      const placeholder = new Option('Selecciona un vecino', '', true, true);
      placeholder.disabled = true;
      nativeSelect.replaceChildren(placeholder, ...names.map((name) => new Option(name, name)));
      syncNativeSelection();
      if (!list.hidden) showOptions();
    },
    syncNativeSelection,
    setDisabled(disabled) {
      input.disabled = disabled;
      toggle.disabled = disabled;
      nativeSelect.disabled = disabled;
      if (disabled) setOpen(false);
    },
    close() {
      setOpen(false);
    }
  };
}

creditDialog.addEventListener('cancel', (event) => {
  if (writePending) event.preventDefault();
});
creditDialog.addEventListener('close', () => creditPicker.close());

form.addEventListener('input', () => {
  showError(get('form-error'), '');
  syncProducts();
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!ledger || writePending) return;

  const activeLedger = ledger;
  const date = get('credit-date').value;
  const record = {
    id: entryId(),
    neighbor: neighborInput.value.trim(),
    date,
    items: [...productLines.children].map((line) => ({
      name: line.querySelector('.item-name').value.trim(),
      price: parsePrice(line.querySelector('.item-price').value)
    }))
  };
  if (!validateRecord(record)) {
    showError(get('form-error'), 'Ingresa el nombre del vecino, una fecha válida y un precio mayor que $0 para cada producto.');
    return;
  }

  showError(get('form-error'), '');
  creditPicker.close();
  setBusy(true);
  let result;
  try {
    result = await activeLedger.addRecord(record);
  } catch {
    if (activeLedger !== ledger) return;
    showError(get('form-error'), 'No se pudo guardar el fiado. Vuelve a intentarlo.');
    setBusy(false);
    return;
  }

  if (activeLedger !== ledger) return;
  resetForm();
  notify(result?.pending ? 'Fiado guardado en este dispositivo para sincronizar.' : 'Fiado guardado.');
  try {
    if (monthFilter.value) {
      const month = date.slice(0, 7);
      if (![...monthFilter.options].some((option) => option.value === month)) {
        monthFilter.add(new Option(readableMonth(month), month));
      }
      monthFilter.value = month;
    }
    if (!result?.pending) await refreshRecords();
    else renderHistory();
  } catch {
    showError(get('load-error'), 'El fiado se guardó. Vuelve a abrir la app para actualizar el historial.');
  } finally {
    if (activeLedger === ledger) {
      setBusy(false);
      creditDialog.close();
      get('new-credit').focus();
    }
  }
});

get('new-credit').addEventListener('click', () => creditDialog.showModal());
get('add-product').addEventListener('click', () => addProduct(true));
monthFilter.addEventListener('change', renderHistory);
neighborFilter.addEventListener('change', renderHistory);
get('empty-action').addEventListener('click', (event) => {
  if (event.currentTarget.dataset.action === 'new') {
    creditDialog.showModal();
  } else {
    monthFilter.value = '';
    neighborFilter.value = '';
    renderHistory();
    monthFilter.focus();
  }
});

get('backup-button').addEventListener('click', () => {
  get('backup-status').textContent = '';
  backupDialog.showModal();
});
get('export-button').addEventListener('click', async () => {
  if (!ledger || (ledger.shared && (!administrator || !navigator.onLine)) || writePending) return;
  const activeLedger = ledger;
  setBusy(true);
  const status = get('backup-status');
  try {
    const backup = serializeBackup(await activeLedger.readLedger());
    if (activeLedger !== ledger) return;
    const file = new Blob([backup], { type: 'application/xml;charset=UTF-8' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fiados-${today()}.xml`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    status.textContent = 'Copia preparada para descargar.';
  } catch {
    status.textContent = 'No se pudo descargar la copia. Vuelve a intentarlo.';
  } finally {
    if (activeLedger === ledger) setBusy(false);
  }
});

const importFile = get('import-file');
get('import-button').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files[0];
  importFile.value = '';
  if (!file) return;
  await restoreBackup(async () => parseBackup(await file.text()), true);
});

get('migrate-button').addEventListener('click', () =>
  restoreBackup(async () => {
    const local = await openDatabase();
    try {
      return await readLedger(local);
    } finally {
      local.close();
    }
  })
);

async function restoreBackup(source, fromFile = false) {
  if (!ledger || (ledger.shared && !administrator) || writePending) return;
  const status = get('backup-status');
  if (ledger.shared && !navigator.onLine) {
    status.textContent = 'Conéctate para importar al cuaderno del negocio.';
    return;
  }
  const activeLedger = ledger;
  status.textContent = '';
  setBusy(true);
  try {
    let incoming;
    try {
      incoming = await source();
    } catch {
      status.textContent = fromFile ? 'Selecciona un respaldo válido de Fiados en XML o JSON.' : 'No se pudieron leer los datos del dispositivo.';
      return;
    }

    if (activeLedger !== ledger) return;
    const imported = await activeLedger.importLedger(incoming);
    if (activeLedger !== ledger) return;
    const creditLabel = imported.credits === 1 ? '1 fiado' : `${imported.credits} fiados`;
    const paymentLabel = imported.payments === 1 ? '1 pago' : `${imported.payments} pagos`;
    status.textContent = `Importación lista. ${creditLabel} y ${paymentLabel}.`;
    await refreshRecords().catch(() => {
      showError(get('load-error'), 'La copia se importó. Vuelve a abrir la app para actualizar el historial.');
    });
  } catch (error) {
    status.textContent = error instanceof PaymentError ? error.message : 'No se pudo importar la copia. Vuelve a intentarlo.';
  } finally {
    if (activeLedger === ledger) setBusy(false);
  }
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installEvent = event;
});
window.addEventListener('appinstalled', () => { get('install-button').hidden = true; });
get('install-button').hidden = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
get('install-button').addEventListener('click', async () => {
  if (!installEvent) {
    get('install-dialog').showModal();
    return;
  }
  const prompt = installEvent;
  installEvent = null;
  try {
    await prompt.prompt();
  } catch {
    get('install-dialog').showModal();
  }
});

if ('serviceWorker' in navigator) {
  const serviceWorker = navigator.serviceWorker;
  let hadController = Boolean(serviceWorker.controller);
  serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) notify('Hay una actualización de Fiados. Recarga la página cuando termines.');
    hadController = Boolean(serviceWorker.controller);
  });
  serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {
    notify('El modo sin conexión no está disponible en esta sesión.');
  });
}

function clearAccountLedger() {
  rendered += 1;
  stopLedger?.();
  ledger?.close?.();
  ledger = undefined;
  workerNames = new Map();
  administrator = false;
  paymentDraft = undefined;
  get('app-shell').hidden = true;
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  clearTimeout(noticeTimer);
  get('notice').textContent = '';
  get('backup-status').textContent = '';
  get('form-error').hidden = true;
  paymentNeighbor.value = '';
  neighborFilter.value = '';
  monthFilter.replaceChildren(new Option('Todos los meses', ''));
  resetForm();
  applyRecords({ records: [], payments: [] });
  showError(get('pending-credits'), '');
  setBusy(false);
}

function startAccountLedger(shared, businessName, isAdmin, onError, offline = false) {
  ledger = shared;
  administrator = isAdmin;
  get('business-label').textContent = offline ? `${businessName} · Saldos disponibles al volver la conexión` : businessName;
  get('app-shell').classList.add('shared-workspace');
  get('privacy-label').textContent = 'Cuaderno compartido';
  get('team-button').hidden = !isAdmin;
  get('backup-button').hidden = !isAdmin;
  get('migrate-button').hidden = !isAdmin;
  get('session-button').hidden = false;
  for (const id of ['open-payments', 'ledger-metrics', 'history-panel']) get(id).hidden = true;
  stopLedger = shared.watch((stored) => {
    if (ledger !== shared) return;
    rendered += 1;
    applyRecords(stored);
    for (const id of ['open-payments', 'ledger-metrics', 'history-panel']) get(id).hidden = false;
  }, onError);
  setBusy(false);
  shared.flush();
}

function pendingStatus(count, error) {
  const pending = count === 1 ? '1 fiado por sincronizar' : `${count} fiados por sincronizar`;
  showError(get('pending-credits'), count ? pending + (error ? '. Revisa la conexión y vuelve a abrir Fiados.' : '.') : '');
}

resetForm();
if (cloudEnabled) {
  get('account-screen').hidden = false;
  try {
    const { connectAccounts } = await import('./accounts.js');
    connectAccounts({
      clear: clearAccountLedger,
      enter: startAccountLedger,
      onPending: pendingStatus,
      onNames(names) {
        workerNames = names;
        renderHistory();
      }
    });
    navigator.serviceWorker?.ready.then(({ active }) => active?.postMessage('cache-firebase-sdk')).catch(() => {});
  } catch {
    get('account-description').textContent = 'No se pudo conectar con el servicio de cuentas. Recarga la app con conexión.';
  }
} else {
  get('app-shell').hidden = false;
  try {
    const database = await openDatabase();
    ledger = {
      readLedger: () => readLedger(database),
      addRecord: (record) => addRecord(database, record),
      addPayment: (payment, expected) => addPayment(database, payment, expected),
      importLedger: (incoming) => importLedger(database, incoming)
    };
    await refreshRecords();
    setBusy(false);
  } catch {
    showError(get('load-error'), 'No se pudo abrir el almacenamiento local. Vuelve a abrir la app o revisa los permisos del navegador.');
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && ledger) {
    if (ledger.shared) ledger.flush();
    else refreshRecords().catch(() => showError(get('load-error'), 'No se pudo actualizar el historial.'));
  }
});
window.addEventListener('online', () => {
  ledger?.flush?.();
  renderPaymentControls();
});
window.addEventListener('offline', renderPaymentControls);

