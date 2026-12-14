import {
  Timestamp, browserLocalPersistence, collection, connectAuthEmulator, connectFirestoreEmulator,
  createUserWithEmailAndPassword, deleteDoc, doc, getDocFromServer, getDocsFromServer, initializeApp,
  initializeAuth, initializeFirestore, memoryLocalCache, onAuthStateChanged, onSnapshot, reload,
  runTransaction, sendEmailVerification, sendPasswordResetEmail, serverTimestamp, setDoc, signInWithEmailAndPassword,
  signOut, updateProfile, writeBatch
} from './firebase-sdk.js';
import { firebaseConfig, useEmulators } from './firebase-config.js';
import { balances, creditTotal, neighborKey, PaymentError } from './records.js';
import { openOutbox } from './outbox.js';

const fallbackConfig = { apiKey: 'demo-fake-api-key', projectId: 'demo-fiados', authDomain: 'localhost' };
const app = initializeApp(useEmulators ? fallbackConfig : firebaseConfig);
export const auth = initializeAuth(app, { persistence: browserLocalPersistence });
const db = initializeFirestore(app, { localCache: memoryLocalCache() });
if (useEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

const account = (uid) => doc(db, 'accounts', uid);
const shop = (bid) => doc(db, 'businesses', bid);
const member = (bid, uid) => doc(shop(bid), 'members', uid);
const invitation = (bid, id) => doc(shop(bid), 'invites', id);
const workerName = (bid, uid) => doc(shop(bid), 'workerNames', uid);
const canonicalEmail = (email) => email.trim().toLowerCase();
const validId = (id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id);

export const watchAuth = (callback, error) => onAuthStateChanged(auth, callback, error);
export const watchAccount = (user, callback, error) =>
  onSnapshot(account(user.uid), { includeMetadataChanges: true }, (snapshot) => {
    if (!snapshot.metadata.fromCache) callback(snapshot.data());
  }, error);
export const signIn = (email, password) => signInWithEmailAndPassword(auth, canonicalEmail(email), password);
export const passwordReset = (email) => sendPasswordResetEmail(auth, canonicalEmail(email));
export const logOut = () => signOut(auth);
export const sendVerification = () => sendEmailVerification(auth.currentUser);
export async function verifySession() {
  const user = auth.currentUser;
  await reload(user);
  await user.getIdToken(true);
  return user.emailVerified;
}

export async function register(email, password, name) {
  const { user } = await createUserWithEmailAndPassword(auth, canonicalEmail(email), password);
  await updateProfile(user, { displayName: name });
  await sendVerification();
}

export function watchWorkerNames(bid, update, error) {
  return onSnapshot(collection(shop(bid), 'workerNames'), { includeMetadataChanges: true }, (snapshot) => {
    if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
      update(new Map(snapshot.docs.map((entry) => [entry.id, entry.data().name])));
    }
  }, error);
}

export async function initializeWorkerName(bid, user) {
  const name = user.displayName?.trim();
  if (!name || name.length > 100) return;
  const ref = workerName(bid, user.uid);
  await runTransaction(db, async (transaction) => {
    if (!(await transaction.get(ref)).exists()) transaction.set(ref, { name });
  });
}

export const saveWorkerName = (bid, uid, name) =>
  runTransaction(db, async (transaction) => transaction.set(workerName(bid, uid), { name }));

export async function createBusiness(legalName) {
  const user = auth.currentUser;
  const id = crypto.randomUUID();
  const batch = writeBatch(db);
  const profile = { businessId: id, role: 'admin', email: canonicalEmail(user.email), joinedAt: serverTimestamp(), inviteId: '' };
  batch.set(shop(id), { name: legalName.trim(), ownerUid: user.uid, createdAt: serverTimestamp() });
  batch.set(account(user.uid), profile);
  batch.set(member(id, user.uid), profile);
  await batch.commit();
}

export async function acceptInvitation(bid, id) {
  if (!validId(bid) || !validId(id)) throw new Error('El enlace de invitación no es válido.');
  const user = auth.currentUser;
  const email = canonicalEmail(user.email);
  const ref = invitation(bid, id);
  await runTransaction(db, async (transaction) => {
    const existing = await transaction.get(account(user.uid));
    if (existing.exists()) throw new Error('Esta cuenta ya pertenece a un negocio.');
    const invite = await transaction.get(ref);
    if (!invite.exists() || invite.data().email !== email || invite.data().expiresAt.toMillis() <= Date.now()) {
      throw new Error('La invitación ya no está disponible para este correo.');
    }
    const profile = { businessId: bid, role: 'worker', email, joinedAt: serverTimestamp(), inviteId: id };
    transaction.set(account(user.uid), profile);
    transaction.set(member(bid, user.uid), profile);
    transaction.delete(ref);
  });
}

export const readBusiness = async (bid) => (await getDocFromServer(shop(bid))).data();
export async function readTeam(bid) {
  const [members, invites] = await Promise.all([
    getDocsFromServer(collection(shop(bid), 'members')),
    getDocsFromServer(collection(shop(bid), 'invites'))
  ]);
  const toList = (snapshot) => snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))
    .sort((a, b) => a.email.localeCompare(b.email));
  return { members: toList(members), invites: toList(invites) };
}

export async function createInvitation(bid, email) {
  const id = crypto.randomUUID();
  const batch = writeBatch(db);
  batch.set(invitation(bid, id), {
    email: canonicalEmail(email), createdBy: auth.currentUser.uid, createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000)
  });
  await batch.commit();
  return id;
}

export const cancelInvitation = (bid, id) => deleteDoc(invitation(bid, id));
export async function revokeMember(bid, uid) {
  const batch = writeBatch(db);
  batch.delete(member(bid, uid));
  batch.delete(account(uid));
  await batch.commit();
}

function fromSnapshot(snapshot) {
  const ledger = { records: [], payments: [] };
  for (const row of snapshot.docs) {
    const { neighbor, date, kind, amount, groups, recordId, actorUid, actorEmail, imported } = row.data();
    const base = { id: recordId, neighbor, date, actorUid, actorEmail, imported };
    if (kind === 'credit') ledger.records.push({ ...base, items: movementItems(groups) });
    else ledger.payments.push({ ...base, kind, amount: String(amount) });
  }
  return ledger;
}

async function hashKey(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function sameMovement(previous, data) {
  const oldItems = movementItems(previous.groups);
  const newItems = movementItems(data.groups);
  return previous.kind === data.kind && previous.neighborId === data.neighborId
    && previous.date === data.date && previous.amount === data.amount
    && oldItems.length === newItems.length
    && oldItems.every((item, index) => item.name === newItems[index].name && item.price === newItems[index].price);
}

function movementItems(groups) {
  return groups.flatMap(({ parts }) => parts.flatMap(({ items }) => items));
}

export function sharedLedger(bid, user, onPending) {
  const movements = collection(shop(bid), 'movements');
  const queue = openOutbox(user.uid, bid);
  let cached = { records: [], payments: [] };
  let active = true;
  let flushing;
  let retryRequested = false;
  const ensureActive = () => {
    if (!active || auth.currentUser?.uid !== user.uid) throw new Error('La sesión cambió.');
  };

  async function write(entry, kind, expectedBalance, imported = false) {
    ensureActive();
    const neighbor = entry.neighbor.trim().replace(/\s+/gu, ' ').normalize('NFC');
    const [key, movementId] = await Promise.all([
      hashKey(neighbor.toLowerCase()),
      hashKey((kind === 'credit' ? 'credit:' : 'payment:') + entry.id)
    ]);
    const items = kind === 'credit' ? entry.items : [];
    const value = kind === 'credit' ? creditTotal({ items }) : Number(entry.amount);
    if (!Number.isSafeInteger(value) || value <= 0) throw new PaymentError('El monto del movimiento está fuera del rango permitido.');
    const parts = [];
    for (let start = 0; start < items.length; start += 10) {
      const chunk = items.slice(start, start + 10);
      parts.push({ items: chunk, amount: creditTotal({ items: chunk }) });
    }
    const groups = [];
    for (let start = 0; start < parts.length; start += 5) {
      const group = parts.slice(start, start + 5);
      groups.push({ parts: group, amount: group.reduce((sum, part) => sum + part.amount, 0) });
    }
    const data = {
      kind, neighbor, neighborId: key, date: entry.date, amount: value, groups, imported, recordId: entry.id,
      actorUid: user.uid, actorEmail: canonicalEmail(user.email), createdAt: serverTimestamp()
    };
    const event = doc(movements, movementId);
    const tally = doc(shop(bid), 'balances', key);
    const wasWritten = (snapshot) => {
      if (!snapshot.exists()) return false;
      const previous = snapshot.data();
      if (sameMovement(previous, data) && (imported || previous.actorUid === user.uid)) return true;
      throw new PaymentError('El identificador ya corresponde a otro movimiento.');
    };

    if (parts.length) {
      if (wasWritten(await getDocFromServer(event))) return false;
      try {
        // Validate products in small groups. Only the final transaction changes the ledger.
        await Promise.all(parts.map((part, index) =>
          setDoc(doc(event, 'staging', user.uid, 'parts', String(index)), part)));
        await Promise.all(groups.map((group, index) =>
          setDoc(doc(event, 'staging', user.uid, 'groups', String(index)), group)));
      } catch (error) {
        if (wasWritten(await getDocFromServer(event))) return false;
        throw error;
      }
    }
    return runTransaction(db, async (transaction) => {
      ensureActive();
      const existing = await transaction.get(event);
      if (wasWritten(existing)) return false;
      const balance = BigInt((await transaction.get(tally)).data()?.amount ?? 0);
      if (expectedBalance !== undefined && expectedBalance !== balance) {
        throw new PaymentError('El saldo cambió. Revisa el monto actualizado y vuelve a intentarlo.');
      }
      const amount = BigInt(value);
      const next = kind === 'credit' ? balance + amount : balance - amount;
      if (next < 0n || next > 9000000000000000n
        || (!imported && kind === 'full' && next !== 0n)
        || (!imported && kind === 'partial' && next === 0n)) {
        throw new PaymentError('El monto no es válido para el saldo de este vecino.');
      }
      transaction.set(event, data);
      transaction.set(tally, { amount: Number(next), lastMovementId: movementId });
      return true;
    });
  }

  function flush() {
    if (!active) return;
    if (flushing) {
      retryRequested = true;
      return;
    }
    flushing = (async () => {
      do {
        retryRequested = false;
        let pending = await queue.list();
        if (!active) return;
        onPending(pending.length);
        if (!navigator.onLine) return;
        for (const record of pending) {
          await write(record, 'credit');
          await queue.remove(record.id);
          if (!active) return;
        }
        pending = await queue.list();
        if (active) onPending(pending.length);
      } while (active && retryRequested);
    })().catch(async (error) => {
      if (active) onPending((await queue.list().catch(() => [])).length, error);
    }).finally(() => {
      flushing = undefined;
      if (retryRequested && active) flush();
    });
  }

  return {
    shared: true,
    async readLedger() {
      ensureActive();
      if (!navigator.onLine) return cached;
      const snapshot = fromSnapshot(await getDocsFromServer(movements));
      ensureActive();
      cached = snapshot;
      return cached;
    },
    watch(update, error) {
      return onSnapshot(movements, { includeMetadataChanges: true }, (snapshot) => {
        if (!active || snapshot.metadata.fromCache) return;
        cached = fromSnapshot(snapshot);
        update(cached);
      }, error);
    },
    async addRecord(record) {
      ensureActive();
      await queue.add(record);
      flush();
      return { pending: true };
    },
    addPayment: (payment, expectedBalance) => write(payment, payment.kind, expectedBalance),
    async importLedger(incoming) {
      const existing = await this.readLedger();
      const newEntries = (entries, available) => {
        const indexed = new Map(entries.map((entry) => [entry.id, entry]));
        return available.filter((entry) => {
          if (indexed.has(entry.id)) return false;
          indexed.set(entry.id, entry);
          return true;
        });
      };
      const credits = newEntries(existing.records, incoming.records);
      const payments = newEntries(existing.payments, incoming.payments);
      const projected = balances(existing.records.concat(credits), existing.payments.concat(payments));
      if ([...projected.values()].some((balance) => balance < 0n || balance > 9000000000000000n)) {
        throw new PaymentError('La copia contiene saldos fuera del rango permitido.');
      }
      let importedCredits = 0;
      let importedPayments = 0;
      try {
        for (const record of credits) if (await write(record, 'credit', undefined, true)) importedCredits += 1;
        for (const payment of payments) if (await write(payment, payment.kind, undefined, true)) importedPayments += 1;
      } catch (error) {
        if (importedCredits + importedPayments === 0) throw error;
        throw new PaymentError(`Importación incompleta. Se guardaron ${importedCredits} fiados y ${importedPayments} pagos. Puedes volver a importar la copia para continuar.`);
      }
      return { credits: importedCredits, payments: importedPayments };
    },
    flush,
    close() {
      active = false;
      if (flushing) flushing.finally(() => queue.close());
      else queue.close();
    }
  };
}
