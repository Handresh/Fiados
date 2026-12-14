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
export const parsePaymentAmount = (value) => /^\d{1,30}$/.test(value) ? BigInt(value) : 0n;

function validDate(value) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validName(value) {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= 100;
}

function validEntry(record) {
  return record && typeof record.id === 'string' && /^[\w-]{1,64}$/.test(record.id)
    && validName(record.neighbor) && validDate(record.date);
}

export function validateRecord(record) {
  if (!validEntry(record)) return false;
  if (!Array.isArray(record.items) || record.items.length < 1 || record.items.length > maxProducts) return false;
  return record.items.every((item) => item && validName(item.name)
    && Number.isInteger(item.price) && item.price > 0 && item.price <= maxPrice);
}

function validatePayment(payment) {
  return validEntry(payment) && (payment.kind === 'partial' || payment.kind === 'full')
    && typeof payment.amount === 'string' && /^[1-9]\d{0,29}$/.test(payment.amount);
}

export function balances(records, payments) {
  const result = new Map();
  for (const { neighbor, items } of records) {
    const key = neighborKey(neighbor);
    result.set(key, (result.get(key) ?? 0n) + BigInt(creditTotal({ items })));
  }
  for (const { neighbor, amount } of payments) {
    const key = neighborKey(neighbor);
    result.set(key, (result.get(key) ?? 0n) - BigInt(amount));
  }
  return result;
}

export function parseBackup(text) {
  const backup = JSON.parse(text);
  const payments = backup?.version === 1 ? [] : backup?.payments;
  if (![1, 2].includes(backup?.version) || !Array.isArray(backup.records) || !backup.records.every(validateRecord)
    || !Array.isArray(payments) || !payments.every(validatePayment)) {
    throw new Error('La copia no tiene un formato válido.');
  }
  return {
    records: backup.records.map(({ id, neighbor, date, items }) => ({
      id, neighbor: neighbor.trim(), date,
      items: items.map(({ name, price }) => ({ name: name.trim(), price }))
    })),
    payments: payments.map(({ id, neighbor, date, kind, amount }) => ({
      id, neighbor: neighbor.trim(), date, kind, amount
    }))
  };
}

export function openDatabase() {
  return new Promise((resolve, reject) => {
    const scope = new URL('./', import.meta.url).pathname;
    const request = indexedDB.open(`fiados-local:${scope}`, 2);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) request.result.createObjectStore('credits', { keyPath: 'id' });
      request.result.createObjectStore('payments', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Cierra las otras ventanas de Fiados y vuelve a abrir la app.'));
  });
}

export function readLedger(database) {
  return withLedger(database, 'readonly', (ledger) => ledger);
}

export function addRecord(database, record) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('credits', 'readwrite');
    transaction.objectStore('credits').add(record);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('No se pudieron guardar los datos.'));
  });
}

export class PaymentError extends Error {}

export function addPayment(database, payment, expectedBalance) {
  return withLedger(database, 'readwrite', ({ records, payments }, transaction) => {
    const balance = balances(records, payments).get(neighborKey(payment.neighbor)) ?? 0n;
    if (balance !== expectedBalance) throw new PaymentError('El saldo cambió. Revisa el monto actualizado y vuelve a intentarlo.');
    if (!validatePayment(payment) || balance <= 0n
      || (payment.kind === 'full' ? BigInt(payment.amount) !== balance : BigInt(payment.amount) >= balance)) {
      throw new PaymentError('El monto no es válido para el saldo de este vecino.');
    }
    transaction.objectStore('payments').add(payment);
  });
}

export function importLedger(database, incoming) {
  return withLedger(database, 'readwrite', ({ records, payments }, transaction) => {
    const newEntries = (existing, candidates) => {
      const merged = new Map(existing.map((entry) => [entry.id, entry]));
      return candidates.filter((entry) => {
        if (merged.has(entry.id)) return false;
        merged.set(entry.id, entry);
        return true;
      });
    };
    const creditsToAdd = newEntries(records, incoming.records);
    const paymentsToAdd = newEntries(payments, incoming.payments);
    const merged = balances(records.concat(creditsToAdd), payments.concat(paymentsToAdd));
    if ([...merged.values()].some((balance) => balance < 0n)) {
      throw new PaymentError('La copia incluye pagos que exceden la deuda registrada de un vecino. No se importaron cambios.');
    }
    for (const credit of creditsToAdd) transaction.objectStore('credits').add(credit);
    for (const payment of paymentsToAdd) transaction.objectStore('payments').add(payment);
    return { credits: creditsToAdd.length, payments: paymentsToAdd.length };
  });
}

function withLedger(database, mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(['credits', 'payments'], mode);
    const credits = transaction.objectStore('credits').getAll();
    const payments = transaction.objectStore('payments').getAll();
    let result;
    let failure;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('No se pudieron abrir los datos.'));
    payments.onsuccess = () => {
      try {
        result = operation({ records: credits.result, payments: payments.result }, transaction);
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
  });
}

