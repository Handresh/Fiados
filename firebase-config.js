// Firebase Web configuration contains public project identifiers.
export const firebaseConfig = {
  projectId: 'fiados-handresh',
  appId: '1:627045359926:web:df8006446e1468627d5397',
  apiKey: 'AIzaSyBd-JplsaiMJzMo0MaBn9GlmL-3heQ9Nlg',
  authDomain: 'fiados-handresh.firebaseapp.com'
};

const local = ['localhost', '127.0.0.1'].includes(location.hostname);
export const useEmulators = local && new URLSearchParams(location.search).get('emulador') === '1';
export const cloudEnabled = useEmulators || firebaseConfig !== null;
