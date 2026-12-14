// Pending credits belong to one verified account and one business.
export function openOutbox(uid, businessId) {
  const database = new Promise((resolve, reject) => {
    const request = indexedDB.open('fiados-outbox:' + new URL('./', import.meta.url).pathname, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pending');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  const key = (id) => [uid, businessId, id];
  const range = IDBKeyRange.bound(key(''), key('\uffff'));

  async function request(mode, operation) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('pending', mode);
      const result = operation(transaction.objectStore('pending'));
      transaction.onabort = () => reject(transaction.error);
      transaction.oncomplete = () => resolve(result.result);
    });
  }

  return {
    add: (record) => request('readwrite', (store) => store.add(record, key(record.id))),
    remove: (id) => request('readwrite', (store) => store.delete(key(id))),
    list: () => request('readonly', (store) => store.getAll(range)),
    close: () => database.then((db) => db.close()).catch(() => {})
  };
}
