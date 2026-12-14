const maxPrice = 9_999_999_999;
export const maxProducts = 100;
const formatDate = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'UTC' });
const formatMonth = new Intl.DateTimeFormat('es-CL', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const formatCurrency = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });

export const today = () => {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};
export const money = (value) => formatCurrency.format(value);
export const readableDate = (date) => formatDate.format(new Date(date));
export const readableMonth = (month) => {
  const label = formatMonth.format(new Date(`${month}-01`));
  return label.charAt(0).toUpperCase() + label.slice(1);
};
export const creditTotal = ({ items }) => items.reduce((sum, item) => sum + item.price, 0);
export const neighborKey = (name) => name.trim().replace(/\s+/gu, ' ').normalize('NFC').toLocaleLowerCase('es-CL');
export const parsePrice = (value) => /^\d{1,10}$/.test(value) ? Number(value) : 0;

function validDate(value) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validName(value) {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= 100;
}

export function validateRecord(record) {
  if (!record || typeof record.id !== 'string' || !/^[\w-]{1,64}$/.test(record.id)) return false;
  if (!validName(record.neighbor) || !validDate(record.date)) return false;
  if (!Array.isArray(record.items) || record.items.length < 1 || record.items.length > maxProducts) return false;
  return record.items.every((item) => item && validName(item.name)
    && Number.isInteger(item.price) && item.price > 0 && item.price <= maxPrice);
}

export function parseBackup(text) {
  const backup = JSON.parse(text);
  if (backup?.version !== 1 || !Array.isArray(backup.records) || !backup.records.every(validateRecord)) {
    throw new Error('La copia no tiene un formato válido.');
  }
  return backup.records.map(({ id, neighbor, date, items }) => ({
    id, neighbor: neighbor.trim(), date,
    items: items.map(({ name, price }) => ({ name: name.trim(), price }))
  }));
}

export function openDatabase() {
  return new Promise((resolve, reject) => {
    const scope = new URL('./', import.meta.url).pathname;
    const request = indexedDB.open(`fiados-local:${scope}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('credits', { keyPath: 'id' });
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Cierra las otras ventanas de Fiados y vuelve a abrir la app.'));
  });
}

export function readRecords(database) {
  return new Promise((resolve, reject) => {
    const request = database.transaction('credits').objectStore('credits').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function addRecords(database, records) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('credits', 'readwrite');
    const store = transaction.objectStore('credits');
    let added = 0;

    transaction.oncomplete = () => resolve(added);
    transaction.onabort = () => reject(transaction.error ?? new Error('No se pudieron guardar los datos.'));

    for (const record of records) {
      const request = store.add(record);
      request.onsuccess = () => { added += 1; };
      request.onerror = (event) => {
        if (request.error.name === 'ConstraintError') event.preventDefault();
      };
    }
  });
}

