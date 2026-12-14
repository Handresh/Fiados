import {
  addRecords, creditTotal, maxProducts, money, neighborKey, openDatabase, parseBackup,
  parsePrice, readRecords, readableDate, readableMonth, today, validateRecord
} from './records.js';

const get = (id) => document.getElementById(id);
const form = get('credit-form');
const productLines = get('product-lines');
const monthFilter = get('month-filter');
const entry = get('entry');
const backupDialog = get('backup-dialog');
const mobile = matchMedia('(max-width: 850px)');
let database;
let records = [];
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
  for (const id of ['save-credit', 'import-button', 'export-button']) {
    get(id).disabled = busy || !database;
  }
}

function refreshMonthOptions() {
  const current = today().slice(0, 7);
  const selected = monthFilter.value || (monthFilter.options.length === 1 ? current : '');
  const months = new Set([current, ...records.map(({ date }) => date.slice(0, 7))]);
  if (selected) months.add(selected);

  monthFilter.replaceChildren(new Option('Todos los meses', ''));
  for (const month of [...months].sort().reverse()) {
    monthFilter.add(new Option(readableMonth(month), month));
  }
  monthFilter.value = selected;
}

function renderHistory() {
  const selectedMonth = monthFilter.value;
  const visible = records.filter(({ date }) => date.startsWith(selectedMonth));
  visible.sort((first, second) => second.date.localeCompare(first.date) || second.id.localeCompare(first.id));

  get('total-credit').textContent = money(visible.reduce((total, record) => total + BigInt(creditTotal(record)), 0n));
  get('credit-count').textContent = visible.length;
  get('neighbor-count').textContent = new Set(visible.map(({ neighbor }) => neighborKey(neighbor))).size;

  const list = get('credit-list');
  const openCredits = new Set([...list.querySelectorAll('details[open]')].map((detail) => detail.dataset.id));
  const fragment = document.createDocumentFragment();

  for (const record of visible) {
    const row = get('credit-template').content.cloneNode(true);
    const detail = row.querySelector('details');
    detail.dataset.id = record.id;
    detail.open = openCredits.has(record.id);
    row.querySelector('.avatar').textContent = record.neighbor.split(/\s+/u).slice(0, 2)
      .map((word) => Array.from(word)[0]).join('').toLocaleUpperCase('es-CL');
    row.querySelector('.credit-name').textContent = record.neighbor;
    const itemCount = record.items.length === 1 ? '1 producto' : `${record.items.length} productos`;
    row.querySelector('.credit-meta').textContent = `${readableDate(record.date)} · ${itemCount}`;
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
  const filtered = Boolean(selectedMonth && records.length);
  get('empty-title').textContent = filtered ? 'Sin fiados en este mes' : 'Aún no hay fiados';
  get('empty-description').textContent = filtered ? 'Puedes consultar los registros de otros meses.' : 'Los fiados que anotes aparecerán aquí.';
  get('empty-action').textContent = filtered ? 'Ver todos los meses' : 'Anotar un fiado';
  get('empty-action').dataset.action = filtered ? 'all' : 'new';
}

async function refreshRecords() {
  const request = ++rendered;
  const stored = await readRecords(database);
  if (request !== rendered) return;
  records = stored;
  refreshMonthOptions();
  const neighbors = new Map(records.map(({ neighbor }) => [neighborKey(neighbor), neighbor]));
  get('neighbor-names').replaceChildren(...Array.from(neighbors.values()).sort((a, b) => a.localeCompare(b, 'es-CL'))
    .map((neighbor) => new Option(neighbor)));
  showError(get('load-error'), '');
  renderHistory();
}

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

function openEntry() {
  entry.classList.add('is-open');
  requestAnimationFrame(() => {
    entry.scrollIntoView({ block: 'nearest' });
    get('neighbor').focus({ preventScroll: true });
  });
}

function closeEntry() {
  entry.classList.remove('is-open');
  if (mobile.matches) get('new-credit').focus();
}

form.addEventListener('input', () => {
  showError(get('form-error'), '');
  syncProducts();
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!database || writePending) return;

  const date = get('credit-date').value;
  const record = {
    id: `${Date.now()}-${crypto.randomUUID()}`,
    neighbor: get('neighbor').value.trim(),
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
  setBusy(true);
  try {
    const added = await addRecords(database, [record]);
    if (!added) throw new Error('El identificador ya existe.');
  } catch {
    showError(get('form-error'), 'No se pudo guardar el fiado. Vuelve a intentarlo.');
    setBusy(false);
    return;
  }

  resetForm();
  closeEntry();
  notify('Fiado guardado.');
  try {
    if (monthFilter.value) {
      const month = date.slice(0, 7);
      if (![...monthFilter.options].some((option) => option.value === month)) {
        monthFilter.add(new Option(readableMonth(month), month));
      }
      monthFilter.value = month;
    }
    await refreshRecords();
  } catch {
    showError(get('load-error'), 'El fiado se guardó. Vuelve a abrir la app para actualizar el historial.');
  } finally {
    setBusy(false);
  }
});

get('new-credit').addEventListener('click', openEntry);
get('close-entry').addEventListener('click', closeEntry);
get('add-product').addEventListener('click', () => addProduct(true));
monthFilter.addEventListener('change', renderHistory);
get('empty-action').addEventListener('click', (event) => {
  if (event.currentTarget.dataset.action === 'new') {
    openEntry();
  } else {
    monthFilter.value = '';
    renderHistory();
    monthFilter.focus();
  }
});

get('backup-button').addEventListener('click', () => {
  get('backup-status').textContent = '';
  backupDialog.showModal();
});
get('export-button').addEventListener('click', async () => {
  if (!database || writePending) return;
  setBusy(true);
  const status = get('backup-status');
  try {
    const backup = { version: 1, records: await readRecords(database) };
    const file = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fiados-${today()}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    status.textContent = 'Copia preparada para descargar.';
  } catch {
    status.textContent = 'No se pudo descargar la copia. Vuelve a intentarlo.';
  } finally {
    setBusy(false);
  }
});

const importFile = get('import-file');
get('import-button').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files[0];
  importFile.value = '';
  if (!file || !database || writePending) return;
  const status = get('backup-status');
  status.textContent = '';
  setBusy(true);
  try {
    let incoming;
    try {
      incoming = parseBackup(await file.text());
    } catch {
      status.textContent = 'Selecciona un archivo JSON de respaldo válido de Fiados.';
      return;
    }

    const added = await addRecords(database, incoming);
    status.textContent = added === 1 ? 'Se importó 1 fiado.' : `Se importaron ${added} fiados.`;
    await refreshRecords().catch(() => {
      showError(get('load-error'), 'La copia se importó. Vuelve a abrir la app para actualizar el historial.');
    });
  } catch {
    status.textContent = 'No se pudo importar la copia. Vuelve a intentarlo.';
  } finally {
    setBusy(false);
  }
});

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
  navigator.serviceWorker.register('./sw.js').catch(() => {
    notify('El modo sin conexión no está disponible en esta sesión.');
  });
}

resetForm();
try {
  database = await openDatabase();
  await refreshRecords();
  setBusy(false);
} catch {
  showError(get('load-error'), 'No se pudo abrir el almacenamiento local. Vuelve a abrir la app o revisa los permisos del navegador.');
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && database) {
    refreshRecords().catch(() => showError(get('load-error'), 'No se pudo actualizar el historial.'));
  }
});

