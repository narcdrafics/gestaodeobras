// scripts/seed-demo.js
// Cria a demo pública do ObraReal (tenant `demonstracao`) — setup único.
//
// O que cria:
//   - Usuário Auth demo@obrareal.com (senha DemoReal, pública, exibida na landing)
//   - profiles/<uid> (admin do tenant demonstracao)
//   - users/demo@obrareal,com (passaporte global)
//   - tenants/demonstracao com demo: true, plano ilimitado, billingState
//     'somente_leitura' e dados de exemplo (3 obras, 10 trabalhadores,
//     presença, medições, orçamento, financeiro, estoque, tarefas, almoços)
//   - tenants_public/demonstracao
//
// Como rodar (UMA vez, DEPOIS do deploy da exceção de demo em
// functions/billing.js — sem ela, o job diário de billing tiraria o tenant
// de somente_leitura e a demo ficaria editável):
//   1. Instale o firebase-admin se ainda não estiver instalado:
//        npm install --no-save firebase-admin
//   2. Rode com credenciais de admin (chave de serviço em
//      functions/serviceAccountKey.json ou GOOGLE_APPLICATION_CREDENTIALS):
//        node scripts/seed-demo.js
//
// Idempotência: se o usuário Auth já existir, ele é reaproveitado; se o
// tenant demonstracao já existir, os dados de exemplo NÃO são sobrescritos
// (a demo é somente-leitura e não suja) — o script só garante usuário,
// perfil, passaporte e nó público. Para recriar do zero, apague o tenant
// no console do Firebase e rode de novo.
//
// NUNCA rode este script contra outro projeto: o databaseURL abaixo é o de
// produção (controle-obras-c889d).
const fs = require('fs');
const path = require('path');

// API modular do firebase-admin v13+ (o projeto usa v14): sem
// `admin.credential` nem `admin.apps` — os nomes vêm de
// 'firebase-admin/app', '/auth' e '/database'.
let initializeApp; let getApps; let applicationDefault; let cert; let getAuth; let getDatabase;
try {
  ({ initializeApp, getApps, applicationDefault, cert } = require('firebase-admin/app'));
  ({ getAuth } = require('firebase-admin/auth'));
  ({ getDatabase } = require('firebase-admin/database'));
} catch (e) {
  console.error('❌ firebase-admin não instalado. Rode: npm install --no-save firebase-admin');
  process.exit(1);
}

// Usa a chave de serviço local, se existir; senão, credenciais padrão do ambiente
// (GOOGLE_APPLICATION_CREDENTIALS ou `gcloud auth application-default login`).
const serviceAccountPath = path.join(__dirname, '..', 'functions', 'serviceAccountKey.json');
const credential = fs.existsSync(serviceAccountPath)
  ? cert(require(serviceAccountPath))
  : applicationDefault();

if (!getApps().length) {
  initializeApp({
    credential,
    databaseURL: 'https://controle-obras-c889d-default-rtdb.firebaseio.com'
  });
}

const db = getDatabase();

const DEMO_SLUG = 'demonstracao';
const DEMO_EMAIL = 'demo@obrareal.com';
const DEMO_SENHA = 'DemoReal';
const NOME_EMPRESA = 'Construtora Demonstração';

// Datas relativas ao dia da execução, no fuso de São Paulo, para a demo
// parecer viva (presença de hoje e dos últimos dias, medições da semana).
const TZ = 'America/Sao_Paulo';
const DIA_MS = 24 * 60 * 60 * 1000;

function iso(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function diaSemana(date) {
  return new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(date);
}

// Últimos 5 dias úteis (sem domingo), do mais antigo ao mais recente.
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

// Segunda-feira da semana atual (ou hoje, se hoje for segunda).
function segundaDaSemana() {
  const hoje = new Date();
  const idx = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[diaSemana(hoje)];
  const offset = idx === 0 ? 6 : idx - 1;
  return iso(new Date(Date.now() - offset * DIA_MS));
}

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

  // Presença dos últimos 5 dias: todo mundo presente, com 3 variações
  // (uma falta, um meio período e 2h extras) para o painel não parecer chapado.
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
    nomeEmpresa: NOME_EMPRESA,
    slug: DEMO_SLUG,
    subdominioSlug: DEMO_SLUG,
    emailAdmin: DEMO_EMAIL,
    status: 'ativo',
    plano: 'ilimitado',
    billingState: 'somente_leitura',
    billingStateMotivo: 'demo',
    demo: true,
    webhookCriacao: Date.now(),
    origem: 'demo',
    criadoPorUid: uid,
    config: {
      nomeEmpresa: NOME_EMPRESA,
      slug: DEMO_SLUG,
      esquemaCores: 'emerald',
      limiteObras: 100,
      limiteUsuarios: 100,
      limiteTrabalhadores: 9999,
      marcaDaguaApp: false,
      marcaDaguaRelatorios: false
    },
    usuarios: [{ email: DEMO_EMAIL, role: 'admin' }],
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
  };
}

async function main() {
  // 1. Usuário Auth (cria ou reaproveita).
  let user;
  try {
    user = await getAuth().createUser({
      email: DEMO_EMAIL,
      password: DEMO_SENHA,
      displayName: 'Demonstração ObraReal',
      disabled: false
    });
    console.log('✅ Usuário Auth criado:', user.uid);
  } catch (err) {
    if (err.code === 'auth/email-already-exists') {
      user = await getAuth().getUserByEmail(DEMO_EMAIL);
      console.log('ℹ️ Usuário Auth já existia:', user.uid);
    } else {
      throw err;
    }
  }

  // 2. Tenant (só cria se ainda não existir — os dados de exemplo nunca
  //    são sobrescritos, porque a demo é somente-leitura e não suja).
  const tenantSnap = await db.ref(`tenants/${DEMO_SLUG}`).once('value');
  const updates = {};
  updates[`profiles/${user.uid}`] = {
    uid: user.uid,
    email: DEMO_EMAIL,
    name: 'Demonstração',
    role: 'admin',
    tenantId: DEMO_SLUG,
    status: 'ativo'
  };
  updates[`users/${DEMO_EMAIL.replace(/\./g, ',')}`] = {
    uid: user.uid,
    email: DEMO_EMAIL,
    tenantId: DEMO_SLUG,
    role: 'admin',
    nome: NOME_EMPRESA,
    origem: 'demo'
  };
  updates[`tenants_public/${DEMO_SLUG}`] = {
    slug: DEMO_SLUG,
    tenantId: DEMO_SLUG,
    nomeEmpresa: NOME_EMPRESA,
    esquemaCores: 'emerald'
  };
  if (!tenantSnap.exists()) {
    updates[`tenants/${DEMO_SLUG}`] = buildTenantDemo(user.uid);
    console.log('✅ Tenant demonstracao será criado com dados de exemplo.');
  } else {
    console.log('ℹ️ Tenant demonstracao já existe — dados de exemplo preservados.');
  }

  await db.ref().update(updates);
  console.log('✅ Demo pronta: https://demonstracao.obrareal.com/login?bemvindo=1&email=demo@obrareal.com (senha DemoReal)');
}

main().catch((err) => {
  console.error('❌ Falha no seed da demo:', err);
  process.exit(1); // sem isto o processo fica pendurado no socket do RTDB
});
