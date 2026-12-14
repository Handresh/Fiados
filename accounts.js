import * as cloud from './cloud.js';
import { firebaseConfig, useEmulators } from './firebase-config.js';

const get = (id) => document.getElementById(id);
const accountStatus = get('account-status');
const accountForm = get('account-form');
const accountName = get('account-name');
const sessionName = get('session-name');
const sessionStatus = get('session-status');
const teamStatus = get('team-status');
const teamDialog = get('team-dialog');
const inviteForm = get('invite-form');
const accountControls = [...get('account-screen').querySelectorAll('button')];
const invitationParams = () => new URLSearchParams(location.hash.slice(1));
const currentInvitation = () => {
  const params = invitationParams();
  return params.get('negocio') && params.get('invitacion')
    ? { businessId: params.get('negocio'), id: params.get('invitacion') } : null;
};
const knownErrors = {
  'auth/invalid-credential': 'Revisa el correo y la contraseña.',
  'auth/email-already-in-use': 'Ya existe una cuenta con este correo. Ingresa o recupera la contraseña.',
  'auth/weak-password': 'Elige una contraseña de al menos seis caracteres.',
  'auth/network-request-failed': 'Revisa tu conexión e inténtalo de nuevo.',
  'auth/too-many-requests': 'Hay demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
  'permission-denied': 'Tu cuenta no tiene acceso a esta operación. Si abriste una invitación, comprueba que usas el correo invitado.'
};

function message(error, fallback) {
  if (knownErrors[error.code]) return knownErrors[error.code];
  return !error.code && error.message ? error.message : fallback;
}

function status(element, value = '') {
  element.textContent = value;
  element.hidden = !value;
}

function linkFor(businessId, id) {
  const url = new URL(location.href);
  url.hash = new URLSearchParams({ negocio: businessId, invitacion: id }).toString();
  return url.href;
}

function showLink(url) {
  const field = get('invite-url');
  field.value = url;
  get('invite-share').hidden = false;
  field.focus();
  field.select();
}

function rememberedBusiness(uid, value) {
  const key = `fiados-business:${useEmulators ? 'demo' : firebaseConfig.projectId}:${uid}`;
  try {
    if (value === null) localStorage.removeItem(key);
    else if (value) localStorage.setItem(key, JSON.stringify(value));
    else return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

export function connectAccounts({ clear, enter, onPending, onNames }) {
  let user;
  let stopAccount;
  let stopNames;
  let current;
  let started = 0;
  let signUp = Boolean(currentInvitation());
  let accountBusy = false;
  let teamBusy = false;
  let teamLoad = 0;
  let lastUser;
  let ownName = '';
  let namesReady = false;
  let nameSaving = false;

  function display(state, title, description) {
    get('account-screen').hidden = state === 'active';
    get('app-shell').hidden = state !== 'active';
    get('account-title').textContent = title;
    get('account-description').textContent = description;
    accountForm.hidden = state !== 'auth';
    get('account-name-field').hidden = !signUp;
    accountName.required = signUp;
    get('toggle-account').hidden = state !== 'auth';
    get('reset-password').hidden = state !== 'auth' || signUp;
    get('business-form').hidden = state !== 'business';
    get('accept-invite').hidden = state !== 'invited';
    get('check-verification').hidden = state !== 'verify';
    get('resend-verification').hidden = state !== 'verify';
    get('account-signout').hidden = !user;
    get('account-retry').hidden = state !== 'error';
    get('account-password').autocomplete = signUp ? 'new-password' : 'current-password';
    get('account-submit').textContent = signUp ? 'Crear cuenta' : 'Ingresar';
    get('toggle-account').textContent = signUp ? 'Ya tengo cuenta' : 'Crear cuenta';
  }

  function loginScreen() {
    display('auth', signUp ? 'Crear cuenta' : 'Iniciar sesión',
      currentInvitation()
        ? 'Usa el correo al que te invitaron para entrar al negocio.'
        : 'Accede al cuaderno compartido de tu negocio.');
  }

  async function action(operation, fallback) {
    if (accountBusy) return;
    accountBusy = true;
    status(accountStatus);
    for (const control of accountControls) control.disabled = true;
    try {
      await operation();
    } catch (error) {
      status(accountStatus, message(error, fallback));
    } finally {
      for (const control of accountControls) control.disabled = false;
      accountBusy = false;
    }
  }

  function stopBusiness() {
    current = undefined;
    stopNames?.();
    stopNames = undefined;
    ownName = '';
    namesReady = false;
    nameSaving = false;
    sessionName.value = '';
    status(sessionStatus);
    clear();
    get('invite-url').value = '';
    get('invite-share').hidden = true;
    inviteForm.reset();
    get('team-list').replaceChildren();
    get('session-business').textContent = '';
    get('session-details').textContent = '';
  }

  function nameControls() {
    const editable = Boolean(current && !current.offline && namesReady && navigator.onLine && !nameSaving);
    sessionName.disabled = !editable;
    get('session-save-name').disabled = !editable;
  }

  function observeNames(session, expectedUser) {
    stopNames = cloud.watchWorkerNames(session.profile.businessId, (names) => {
      if (current !== session) return;
      const previous = ownName;
      ownName = names.get(session.uid) ?? '';
      namesReady = true;
      if (sessionName.value === previous) sessionName.value = ownName;
      onNames(names);
      nameControls();
    }, () => {
      if (current !== session) return;
      namesReady = false;
      nameControls();
      status(sessionStatus, 'No se pudo cargar tu nombre. Vuelve a abrir Fiados con conexión.');
    });
    cloud.initializeWorkerName(session.profile.businessId, expectedUser).catch(() => {
      if (current === session && !ownName) status(sessionStatus, 'Puedes completar tu nombre en esta ventana.');
    });
  }

  function showError(error) {
    started += 1;
    stopBusiness();
    display('error', 'No se pudo abrir el cuaderno', 'Vuelve a intentarlo cuando tengas conexión.');
    status(accountStatus, message(error, 'No se pudo comprobar el acceso al negocio.'));
  }

  async function handleProfile(profile) {
    if (!profile) {
      started += 1;
      const revoked = Boolean(current);
      stopBusiness();
      rememberedBusiness(user.uid, null);
      if (revoked) status(accountStatus, 'Se retiró tu acceso al negocio.');
      if (currentInvitation()) {
        display('invited', 'Unirse al negocio', 'Confirma la invitación para abrir el cuaderno compartido.');
      } else {
        display('business', 'Crear un negocio', 'Tus trabajadores verán esta razón social al ingresar al cuaderno.');
      }
      return;
    }
    if (!current?.offline && current?.profile.businessId === profile.businessId && current.uid === user.uid) return;

    const attempt = ++started;
    stopBusiness();
    display('connecting', 'Abriendo tu cuaderno', 'Estamos comprobando tu acceso.');
    const expectedUser = user;
    try {
      const business = await cloud.readBusiness(profile.businessId);
      if (attempt !== started) return;
      const ledger = cloud.sharedLedger(profile.businessId, expectedUser, onPending);
      current = { profile, uid: expectedUser.uid };
      rememberedBusiness(expectedUser.uid, { businessId: profile.businessId, name: business.name });
      enter(ledger, business.name, profile.role === 'admin', showError);
      observeNames(current, expectedUser);
      if (currentInvitation()?.id === profile.inviteId) history.replaceState(null, '', location.pathname + location.search);
      get('session-business').textContent = business.name;
      get('session-details').textContent = expectedUser.email + ' · ' + (profile.role === 'admin' ? 'Administrador' : 'Trabajador');
      status(accountStatus);
      display('active', '', '');
    } catch (error) {
      if (attempt === started) showError(error);
    }
  }

  function observe(authUser, clearStatus = true) {
    started += 1;
    stopAccount?.();
    stopBusiness();
    const sameUser = lastUser === authUser?.uid;
    lastUser = authUser?.uid;
    user = authUser;
    get('account-password').value = '';
    if (clearStatus) status(accountStatus);
    if (!user) {
      loginScreen();
    } else if (!user.emailVerified) {
      display('verify', 'Verifica tu correo', 'Abre el enlace de verificación de Firebase y luego vuelve aquí.');
    } else {
      display('connecting', 'Revisando tu cuenta', 'Estamos comprobando tu acceso.');
      const expectedUser = user;
      const remembered = !navigator.onLine && rememberedBusiness(user.uid);
      if (remembered?.businessId) {
        const profile = { businessId: remembered.businessId, role: 'worker' };
        current = { profile, uid: user.uid, offline: true };
        enter(cloud.sharedLedger(profile.businessId, user, onPending), remembered.name, false, showError, true);
        get('session-business').textContent = remembered.name;
        get('session-details').textContent = user.email + ' · Sin conexión';
        display('active', '', '');
      }
      stopAccount = cloud.watchAccount(user, (profile) => {
        if (expectedUser === user) handleProfile(profile);
      }, (error) => {
        if (expectedUser === user) showError(error);
      });
    }
    if (!sameUser && !user) get('account-email').value = '';
    if (!sameUser && !user) accountName.value = '';
  }

  get('toggle-account').addEventListener('click', () => {
    signUp = !signUp;
    status(accountStatus);
    loginScreen();
    get('account-email').focus();
  });
  accountForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const email = get('account-email').value;
    const password = get('account-password').value;
    const name = accountName.value.trim();
    if (signUp && !name) {
      status(accountStatus, 'Ingresa tu nombre.');
      accountName.focus();
      return;
    }
    action(() => signUp ? cloud.register(email, password, name) : cloud.signIn(email, password), 'No se pudo abrir la cuenta.');
  });
  get('reset-password').addEventListener('click', () => action(async () => {
    const email = get('account-email');
    if (!email.reportValidity()) return;
    await cloud.passwordReset(email.value);
    status(accountStatus, 'Si el correo tiene una cuenta, recibirá las instrucciones.');
  }, 'No se pudo pedir el cambio de contraseña.'));
  get('resend-verification').addEventListener('click', () => action(async () => {
    await cloud.sendVerification();
    status(accountStatus, 'Se envió el correo de verificación.');
  }, 'No se pudo enviar el correo.'));
  get('check-verification').addEventListener('click', () => action(async () => {
    if (await cloud.verifySession()) observe(cloud.auth.currentUser);
    else status(accountStatus, 'El correo todavía no aparece verificado.');
  }, 'No se pudo comprobar la verificación.'));
  get('business-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const legalName = get('business-name').value.trim();
    if (!legalName) {
      status(accountStatus, 'Ingresa la razón social del negocio.');
      get('business-name').focus();
      return;
    }
    action(() => cloud.createBusiness(legalName), 'No se pudo crear el negocio.');
  });
  get('accept-invite').addEventListener('click', () => action(async () => {
    const invite = currentInvitation();
    if (invite) await cloud.acceptInvitation(invite.businessId, invite.id);
  }, 'No se pudo aceptar la invitación.'));
  get('account-signout').addEventListener('click', () => action(cloud.logOut, 'No se pudo cerrar la sesión.'));
  get('account-retry').addEventListener('click', () => observe(cloud.auth.currentUser));
  get('session-button').addEventListener('click', () => {
    if (!nameSaving) sessionName.value = ownName;
    status(sessionStatus, navigator.onLine ? '' : 'Conéctate para editar tu nombre.');
    nameControls();
    get('session-dialog').showModal();
  });
  get('session-name-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!current || sessionName.disabled) return;
    const name = sessionName.value.trim();
    if (!name) {
      status(sessionStatus, 'Ingresa tu nombre.');
      sessionName.focus();
      return;
    }
    const session = current;
    nameSaving = true;
    nameControls();
    status(sessionStatus);
    try {
      await cloud.saveWorkerName(session.profile.businessId, session.uid, name);
      if (current === session) {
        sessionName.value = name;
        status(sessionStatus, 'Nombre guardado.');
      }
    } catch (error) {
      if (current === session) status(sessionStatus, message(error, 'No se pudo guardar el nombre.'));
    } finally {
      if (current === session) {
        nameSaving = false;
        nameControls();
      }
    }
  });
  window.addEventListener('online', nameControls);
  window.addEventListener('offline', nameControls);
  get('session-signout').addEventListener('click', async () => {
    try {
      await cloud.logOut();
    } catch {
      status(get('session-status'), 'No se pudo cerrar la sesión.');
    }
  });

  async function teamAction(operation) {
    if (teamBusy || current?.profile.role !== 'admin') return;
    const session = current;
    teamBusy = true;
    status(teamStatus);
    try {
      await operation(session.profile.businessId);
      if (session === current) await renderTeam(session);
    } catch (error) {
      if (session === current) status(teamStatus, message(error, 'No se pudo actualizar el equipo.'));
    } finally {
      teamBusy = false;
    }
  }

  async function renderTeam(session) {
    const request = ++teamLoad;
    const { members, invites } = await cloud.readTeam(session.profile.businessId);
    if (current !== session || request !== teamLoad) return;
    const fragment = document.createDocumentFragment();
    function addRow(email, detail, actions) {
      const row = document.createElement('li');
      const label = document.createElement('div');
      const title = document.createElement('strong');
      const subtitle = document.createElement('small');
      title.textContent = email;
      subtitle.textContent = detail;
      label.append(title, subtitle);
      const controls = document.createElement('div');
      for (const [name, handle] of actions) {
        const button = document.createElement('button');
        button.className = 'text-button';
        button.textContent = name;
        button.type = 'button';
        button.addEventListener('click', handle);
        controls.append(button);
      }
      row.append(label, controls);
      fragment.append(row);
    }
    for (const { id, email, role } of members) {
      const actions = role === 'admin' ? [] : [['Quitar acceso', () => {
        if (confirm(`¿Quitar el acceso a ${email}?`)) teamAction((bid) => cloud.revokeMember(bid, id));
      }]];
      addRow(email, role === 'admin' ? 'Administrador' : 'Trabajador', actions);
    }
    for (const { id, email, expiresAt } of invites) {
      const expired = expiresAt.toMillis() <= Date.now();
      const actions = expired ? [] : [['Ver enlace', () => showLink(linkFor(session.profile.businessId, id))]];
      actions.push(['Cancelar', () => teamAction((bid) => cloud.cancelInvitation(bid, id))]);
      addRow(email, expired ? 'Invitación vencida' : 'Invitación pendiente', actions);
    }
    get('team-list').replaceChildren(fragment);
  }

  get('team-button').addEventListener('click', () => {
    status(teamStatus);
    get('invite-share').hidden = true;
    teamDialog.showModal();
    const session = current;
    if (session?.profile.role === 'admin') {
      renderTeam(session).catch((error) => {
        if (current === session) status(teamStatus, message(error, 'No se pudo cargar el equipo.'));
      });
    }
  });
  inviteForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const email = get('invite-email').value;
    teamAction(async (bid) => {
      const id = await cloud.createInvitation(bid, email);
      if (current?.profile.businessId !== bid) return;
      inviteForm.reset();
      showLink(linkFor(bid, id));
    });
  });
  get('copy-invite').addEventListener('click', async () => {
    const field = get('invite-url');
    try {
      await navigator.clipboard.writeText(field.value);
      status(teamStatus, 'Enlace copiado.');
    } catch {
      showLink(field.value);
      status(teamStatus, 'Selecciona y copia el enlace.');
    }
  });

  display('connecting', 'Cuaderno compartido', 'Conectando con Fiados…');
  cloud.watchAuth(observe, showError);
}
