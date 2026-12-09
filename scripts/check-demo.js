// Verificação somente-leitura da demo (não escreve nada).
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase/app');
const { getAuth, signInWithEmailAndPassword } = require('firebase/auth');
const { getDatabase, ref, get, child } = require('firebase/database');

function loadFirebaseConfig() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'data_core.js'), 'utf8');
  const grab = (chave) => {
    const m = src.match(new RegExp(chave + ':\\s*"([^"]+)"'));
    if (!m) throw new Error('campo ' + chave + ' não encontrado');
    return m[1];
  };
  return {
    apiKey: grab('apiKey'),
    authDomain: grab('authDomain'),
    databaseURL: grab('databaseURL'),
    projectId: grab('projectId'),
    storageBucket: grab('storageBucket'),
    messagingSenderId: grab('messagingSenderId'),
    appId: grab('appId')
  };
}

async function main() {
  const app = initializeApp(loadFirebaseConfig());
  const auth = getAuth(app);
  const db = getDatabase(app);
  const cred = await signInWithEmailAndPassword(auth, 'demo@obrareal.com', 'DemoReal');
  console.log('login demo OK, uid =', cred.user.uid);
  const snap = await get(child(ref(db), 'tenants/demonstracao'));
  if (!snap.exists()) {
    console.log('tenant demonstracao: NÃO EXISTE');
  } else {
    const t = snap.val();
    console.log('tenant demonstracao: existe | demo =', t.demo, '| billingState =', t.billingState, '| plano =', t.plano, '| obras =', (t.obras || []).length, '| trabalhadores =', (t.trabalhadores || []).length, '| presenca =', (t.presenca || []).length);
  }
  const pub = await get(child(ref(db), 'tenants_public/demonstracao'));
  console.log('tenants_public/demonstracao:', pub.exists() ? JSON.stringify(pub.val()) : 'NÃO EXISTE');
  const prof = await get(child(ref(db), 'profiles/' + cred.user.uid));
  console.log('profile:', prof.exists() ? JSON.stringify(prof.val()) : 'NÃO EXISTE');
  process.exit(0);
}

main().catch((err) => {
  console.error('CHECK FALHOU:', err.code || err.message);
  process.exit(1);
});
