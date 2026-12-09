// scripts/seed-demo-client.js
// Semeia a demo pública do ObraReal (tenant `demonstracao`) SEM Admin SDK:
// usa o Firebase client SDK logado como o próprio usuário demo
// (demo@obrareal.com, senha DemoReal — pública, exibida na landing).
//
// Por que existe este script além do seed-demo.js (Admin SDK)? O VPS não tem
// chave de serviço nem Application Default Credentials, e o token do Firebase
// CLI não serve como credencial do Admin SDK. Este script cria a demo com as
// mesmas regras do cadastro normal do site, então não precisa de admin.
//
// Ordem obrigatória (as rules exigem):
//   1. cria (ou reaproveita) o usuário Auth demo@obrareal.com;
//   2. update atômico nº 1 — tenants/demonstracao (formato de signup normal:
//      plano free_trial, billingState 'ativo', limites 1/1/9999, origem
//      'self_signup') + tenants_public/demonstracao + users/demo@obrareal,com;
//      as rules só deixam criar o tenant assim — plano 'ilimitado' e
//      billingState 'somente_leitura' na criação são negados para não-admin;
//   3. update nº 2 — profiles/<uid> (admin do tenant). Só depois dele o
//      .validate de tenantId aceita (ele consulta users/<email> já gravado);
//   4. update nº 3 — dados de exemplo dentro de tenants/demonstracao (obras,
//      trabalhadores, presença, medições, orçamento, financeiro, estoque,
//      tarefas, almoços). Só passa nas rules com o perfil já existindo.
// Depois de rodar, o job diário de billing (exceção para t.demo === true,
// deployada em functions/billing.js) trava o tenant em 'somente_leitura' no
// próximo ciclo (04:00). Para travar na hora, dispare o job manualmente
// (Cloud Scheduler, job do dailyBillingStateJob) e confirme o billingState.
//
// Como rodar (UMA vez, DEPOIS do deploy da demo):
//   npm install --no-save firebase
//   node scripts/seed-demo-client.js
//
// Idempotência: se o usuário Auth já existir, ele é reaproveitado; se o
// tenant demonstracao já existir, os dados de exemplo NÃO são sobrescritos.
const { initializeApp } = require('firebase/app');
const {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword
} = require('firebase/auth');
const { getDatabase, ref, update, get, child } = require('firebase/database');

// Config Web pública do Firebase — lida de public/js/data_core.js (a mesma
// do site), para não duplicar a apiKey aqui. A apiKey é um identificador
// público, não é credencial de admin.
const fs = require('fs');
const path = require('path');
function loadFirebaseConfig() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'data_core.js'), 'utf8');
  const grab = (chave) => {
    const m = src.match(new RegExp(chave + ':\\s*"([^"]+)"'));
    if (!m) throw new Error('firebaseConfig: campo ' + chave + ' não encontrado em data_core.js');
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
const firebaseConfig = loadFirebaseConfig();

const DEMO_SLUG = 'demonstracao';
const DEMO_EMAIL = 'demo@obrareal.com';
const DEMO_SENHA = 'DemoReal';
const NOME_EMPRESA = 'Construtora Demonstração';
const TRIAL_MS = 30 * 24 * 60 * 60 * 1000;

// Datas relativas ao dia da execução, no fuso de São Paulo.
const TZ = 'America/Sao_Paulo';
const DIA_MS = 24 * 60 * 60 * 1000;

function iso(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function diaSemana(date) {
  return new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(date);
}

function ultimosDias(n) {
  const dias = [];
  let offset = 0;
  while (dias.length < n && offset < 10) {
    const d = new Date(Date.now() - offset * DIA_MS);
    if (diaSemana(d) !== 'Sun') dias.push(iso(d));
    offset += 1;
  }
  return dias.reverse();
}

function segundaDaSemana() {
  const hoje = new Date();
  const idx = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[diaSemana(hoje)];
  const offset = idx === 0 ? 6 : idx - 1;
  return iso(new Date(Date.now() - offset * DIA_MS));
}

// Dados de exemplo (mesmo conteúdo do seed-demo.js, adaptado ao cadastro
// normal: plano free_trial, billingState 'ativo', limites 1/1, origem
// 'self_signup' — as rules negam os valores "finais" na criação).
function buildTenantDemo(uid) {
  const dias = ultimosDias(5); // [d-4, d-3, d-2, d-1, hoje]
  const semana = segundaDaSemana();

  const trabalhadores = [
    { cod: 'W01', nome: 'João Silva', diaria: 120, status: 'Ativo', obras: 'OB1' },
    { cod: 'W02', nome: 'Maria Santos', diaria: 110, status: 'Ativo', obras: 'OB1' },
    { cod: 'W03', nome: 'Carlos Oliveira', diaria: 130, status: 'Ativo', obras: 'OB1' },
    { cod: 'W04', nome: 'Ana Souza', diaria: 100, status: 'Ativo', obras: 'OB1' },
    { cod: 'W05', nome: 'Pedro Lima', diaria: 140, status: 'Ativo', obras: 'OB2' },
    { cod: 'W06', nome: 'Juliana Costa', diaria: 115, status: 'Ativo', obras: 'OB2' },
    { cod: 'W07', nome: 'Rafael Mendes', diaria: 125, status: 'Ativo', obras: 'OB2' },
    { cod: 'W08', nome: 'Fernanda Rocha', diaria: 105, status: 'Ativo', obras: 'OB3' },
    { cod: 'W09', nome: 'Lucas Almeida', diaria: 135, status: 'Ativo', obras: 'OB1' },
    { cod: 'W10', nome: 'Camila Ferreira', diaria: 110, status: 'Ativo', obras: 'OB2' }
  ];

  const presenca = [];
  for (const dia of dias) {
    for (const w of trabalhadores) {
      const rec = { data: dia, obra: w.obras, trab: w.cod, presenca: 'Presente', hnorm: 8, hextra: 0 };
      if (dia === dias[2] && w.cod === 'W03') { rec.presenca = 'Falta'; rec.hnorm = 0; }
      if (dia === dias[1] && w.cod === 'W05') { rec.presenca = 'Meio período'; rec.hnorm = 4; }
      if (dia === dias[4] && w.cod === 'W02') rec.hextra = 2;
      presenca.push(rec);
    }
  }

  return {
    tenant: {
      nomeEmpresa: NOME_EMPRESA,
      slug: DEMO_SLUG,
      subdominioSlug: DEMO_SLUG,
      emailAdmin: DEMO_EMAIL,
      status: 'ativo',
      plano: 'free_trial',
      trialExpiracao: Date.now() + TRIAL_MS,
      billingState: 'ativo',
      billingStateMotivo: 'demo',
      demo: true,
      webhookCriacao: Date.now(),
      origem: 'self_signup',
      criadoPorUid: uid,
      config: {
        nomeEmpresa: NOME_EMPRESA,
        slug: DEMO_SLUG,
        esquemaCores: 'emerald',
        limiteObras: 1,
        limiteUsuarios: 1,
        limiteTrabalhadores: 9999,
        marcaDaguaApp: false,
        marcaDaguaRelatorios: false
      }
    },
    dados: {
      obras: [
        { cod: 'OB1', nome: 'Residencial Vista Verde', status: 'Em andamento', orc: 850000, mestre: 'Carlos Oliveira' },
        { cod: 'OB2', nome: 'Galpão Logístico São Luís', status: 'Em andamento', orc: 420000, mestre: 'Pedro Lima' },
        { cod: 'OB3', nome: 'Reforma Clínica Santa Luzia', status: 'Concluída', orc: 180000, mestre: 'Fernanda Rocha' }
      ],
      trabalhadores,
      presenca,
      tarefas: [
        { obra: 'OB1', desc: 'Concretar laje do 2º pavimento', prazo: dias[4], status: 'Pendente' },
        { obra: 'OB1', desc: 'Pedir areia média', prazo: dias[4], status: 'Pendente' },
        { obra: 'OB1', desc: 'Fundação — blocos e baldrames', prazo: dias[0], status: 'Concluída' },
        { obra: 'OB2', desc: 'Levantar alvenaria do galpão', prazo: dias[3], status: 'Em andamento' }
      ],
      estoque: [
        { cod: 'EST1', mat: 'Cimento CP-II 50kg', qtd: 32, unid: 'sc', obra: 'OB1' },
        { cod: 'EST2', mat: 'Areia média', qtd: 8, unid: 'm3', obra: 'OB1' },
        { cod: 'EST3', mat: 'Aço CA-50 10mm', qtd: 120, unid: 'kg', obra: 'OB2' },
        { cod: 'EST4', mat: 'Tijolo cerâmico 9x19x29', qtd: 1500, unid: 'un', obra: 'OB1' }
      ],
      movEstoque: [
        { data: dias[3], mat: 'Cimento CP-II 50kg', qtd: 8, unid: 'sc', obra: 'OB1', obraDestino: 'OB2', tipo: 'Transferência' }
      ],
      compras: [
        { obra: 'OB1', mat: 'Cimento CP-II 50kg', qtd: 40, unid: 'sc', status: 'Aguardando' },
        { obra: 'OB2', mat: 'Bloco de concreto 14x19x39', qtd: 500, unid: 'un', status: 'Aprovado' }
      ],
      financeiro: [
        { data: dias[4], obra: 'OB1', desc: 'Cimento CP-II 50kg — 40 sc', real: 1450, prev: 1400 },
        { data: dias[3], obra: 'OB1', desc: 'Areia média — 5 m³', real: 620, prev: 600 },
        { data: dias[2], obra: 'OB2', desc: 'Aço CA-50 — 800 kg', real: 3120, prev: 3000 },
        { data: dias[1], obra: 'OB1', desc: 'Tijolo cerâmico — 2 mil', real: 980, prev: 1000 },
        { data: dias[0], obra: 'OB3', desc: 'Tinta acrílica — 5 latas', real: 740, prev: 750 }
      ],
      orcamento: [
        { id: 'orc-pisos', obra: 'OB1', etapa: 'Revestimentos', subEtapa: 'Casa 9', empreiteiro: 'Walter', tipo: 'Mão de obra', desc: 'Revestimentos e pisos', unid: 'm2', qtd: 206, vunit: 35, vtotal: 7210 },
        { id: 'orc-banh', obra: 'OB1', etapa: 'Revestimentos', subEtapa: 'Casa 9', empreiteiro: 'Walter', tipo: 'Mão de obra', desc: 'Banheiros', unid: 'un', qtd: 7, vunit: 800, vtotal: 5600 },
        { id: 'orc-alv', obra: 'OB2', etapa: 'Alvenaria', subEtapa: 'Galpão', empreiteiro: 'Edmilson', tipo: 'Mão de obra', desc: 'Alvenaria estrutural', unid: 'm2', qtd: 480, vunit: 42, vtotal: 20160 },
        { id: 'orc-pint', obra: 'OB1', etapa: 'Acabamento', subEtapa: 'Casa 10', empreiteiro: 'Walter', tipo: 'Mão de obra', desc: 'Pintura interna', unid: 'm2', qtd: 320, vunit: 18, vtotal: 5760 }
      ],
      medicao: [
        { obra: 'OB1', etapa: 'Revestimentos', servico: 'Revestimentos e pisos', serviceId: 'orc-pisos', equipe: 'Walter', semana, qprev: 0, qant: 0, qreal: 108, qacum: 108, vunit: 35, vtotal: 3780, aprovacao: 'Aprovada', pgtoStatus: 'Pago', valpago: 3780 },
        { obra: 'OB1', etapa: 'Revestimentos', servico: 'Banheiros', serviceId: 'orc-banh', equipe: 'Walter', semana, qprev: 0, qant: 0, qreal: 3, qacum: 3, vunit: 800, vtotal: 2400, aprovacao: 'Aprovada', pgtoStatus: 'Parcial', valpago: 1200 },
        { obra: 'OB2', etapa: 'Alvenaria', servico: 'Alvenaria estrutural', serviceId: 'orc-alv', equipe: 'Edmilson', semana, qprev: 0, qant: 0, qreal: 150, qacum: 150, vunit: 42, vtotal: 6300, aprovacao: 'Pendente', pgtoStatus: 'Pendente', valpago: 0 }
      ],
      almocos: [
        { data: dias[4], obra: 'OB1', empreiteiro: 'João Silva', qtd: 6, vunit: 20, vtotal: 120, pgtoStatus: 'Pendente' },
        { data: dias[4], obra: 'OB2', empreiteiro: 'Pedro Lima', qtd: 4, vunit: 20, vtotal: 80, pgtoStatus: 'Pendente' },
        { data: dias[3], obra: 'OB1', empreiteiro: 'João Silva', qtd: 6, vunit: 20, vtotal: 120, pgtoStatus: 'Pago' }
      ]
    }
  };
}

async function main() {
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getDatabase(app);

  // 1. Usuário Auth (cria ou reaproveita).
  let user;
  try {
    const cred = await createUserWithEmailAndPassword(auth, DEMO_EMAIL, DEMO_SENHA);
    user = cred.user;
    console.log('✅ Usuário Auth criado:', user.uid);
  } catch (err) {
    if (err.code === 'auth/email-already-in-use') {
      const cred = await signInWithEmailAndPassword(auth, DEMO_EMAIL, DEMO_SENHA);
      user = cred.user;
      console.log('ℹ️ Usuário Auth já existia, logado:', user.uid);
    } else {
      throw err;
    }
  }

  const demo = buildTenantDemo(user.uid);
  // Não ler tenants/<slug> aqui: o usuário demo ainda não tem permissão de
  // leitura nele (o tenant e o perfil ainda não existem — a leitura seria
  // negada e o get() rejeitaria). O nó público é legível por qualquer um e
  // diz se o tenant já existe (é criado junto com ele).
  const tenantSnap = await get(child(ref(db), `tenants_public/${DEMO_SLUG}`));
  const updates1 = {};
  updates1[`tenants_public/${DEMO_SLUG}`] = {
    slug: DEMO_SLUG,
    tenantId: DEMO_SLUG,
    nomeEmpresa: NOME_EMPRESA,
    esquemaCores: 'emerald'
  };
  updates1[`users/${DEMO_EMAIL.replace(/\./g, ',')}`] = {
    uid: user.uid,
    email: DEMO_EMAIL,
    tenantId: DEMO_SLUG,
    role: 'admin',
    nome: NOME_EMPRESA,
    origem: 'self_signup'
  };
  if (!tenantSnap.exists()) {
    updates1[`tenants/${DEMO_SLUG}`] = demo.tenant;
    console.log('✅ Tenant demonstracao será criado.');
  } else {
    console.log('ℹ️ Tenant demonstracao já existe — dados de exemplo preservados.');
  }

  // 2. Tenant + nó público + passaporte (uma escrita atômica).
  await update(ref(db), updates1);
  console.log('✅ Tenant + nó público + passaporte gravados.');

  // 3. Perfil admin (depois do passo 2: o .validate de tenantId consulta
  //    users/<email> já gravado).
  await update(ref(db), {
    [`profiles/${user.uid}`]: {
      uid: user.uid,
      email: DEMO_EMAIL,
      name: 'Demonstração',
      role: 'admin',
      tenantId: DEMO_SLUG,
      status: 'ativo'
    }
  });
  console.log('✅ Perfil admin gravado.');

  // 4. Dados de exemplo (só agora: as rules dos filhos exigem o perfil).
  if (!tenantSnap.exists()) {
    const updates3 = {};
    for (const [chave, valor] of Object.entries(demo.dados)) {
      updates3[`tenants/${DEMO_SLUG}/${chave}`] = valor;
    }
    await update(ref(db), updates3);
    console.log('✅ Dados de exemplo gravados (3 obras, 10 trabalhadores, presença, medições, financeiro, estoque).');
  }

  // 5. Verificação.
  const check = await get(child(ref(db), `tenants/${DEMO_SLUG}`));
  const t = check.val() || {};
  console.log('🔎 Verificação: demo =', t.demo, '| billingState =', t.billingState, '| plano =', t.plano, '| obras =', (t.obras || []).length);
  console.log('✅ Demo pronta: https://demonstracao.obrareal.com/login?bemvindo=1&email=demo@obrareal.com (senha DemoReal)');
  console.log('⚠️ billingState ainda é "ativo": o job diário de billing trava em "somente_leitura" no próximo ciclo (04:00) — ou dispare o job manualmente.');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Falha no seed da demo:', err);
  process.exit(1); // sem isto o processo fica pendurado no socket do RTDB
});
