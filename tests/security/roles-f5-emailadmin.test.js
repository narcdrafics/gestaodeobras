// F5 — emailAdmin retém poder após rebaixamento (auditoria de roles 11/12).
//
// O que acontecia: as rules dão poder de admin a quem tem
// tenants/<tid>/emailAdmin === auth.token.email, independente do cargo do
// perfil. Um segundo admin rebaixava o dono para 'rh' (perfil + claims
// passavam a dizer 'rh') e o dono continuava com escrita total + decisão
// de aprovações via rules. As APIs não aceitam emailAdmin — camadas
// inconsistentes.
//
// Vetores investigados antes de codar:
//  1. API (functions/cargos.js acaoDefinirCargo/acaoRemoverUsuario): ÚNICO
//     vetor real. Admin SDK escreve o perfil de outro usuário; nenhum
//     caso especial para o emailAdmin. FECHADO AQUI.
//  2. Escrita direta em profiles/<uid>/role: JÁ FECHADO. O .write de
//     profiles/$uid só permite super_admin ou o próprio usuário (com role
//     travada por igualdade); não há alternativa "admin escreve o perfil
//     de outro". O .validate de role também nunca teve exceção p/ super_admin.
//  3. Espelho users/<email> + cópia no login: NÃO É VETOR para role. O
//     .write do espelho trava role por igualdade (dono não muda o próprio
//     cargo lá; outro admin nem escreve no espelho alheio) e o login só
//     copia o role do espelho na CRIAÇÃO do perfil (auth_core.js: perfil
//     existente só recebe { name }). A guarda abaixo cobre a criação.
//  4. Convite p/ o e-mail do dono com outro cargo: sem efeito em perfil
//     existente (o login só usa o convite quando não há perfil nem
//     espelho); na criação, a guarda abaixo força 'admin'.
//
// Correção (escopo exato da F5, nada além):
//  - functions/cargos.js: ehEmailAdminDoTenant() + 403 'dono_protegido'
//    em acaoDefinirCargo (qualquer alteração pelo endpoint de cargo) e em
//    acaoRemoverUsuario, para chamador não-master. O master continua
//    podendo alterar o dono (válvula de escape p/ transferência de
//    titularidade — mas o master precisa atualizar o emailAdmin à parte;
//    ver relatório).
//  - database.rules.json: .validate de profiles/$uid/role ganha a guarda
//    "se o e-mail do perfil é o emailAdmin do tenant, o role tem que ser
//    'admin'", valendo na criação E na atualização (fora do ternário
//    data.exists()). É defesa em profundidade: o .write já barra a
//    escrita direta, mas o .validate explicita o invariante e fecha a
//    criação via âncora de convite (um convite 'rh' p/ o e-mail do dono
//    não cria mais um perfil 'rh' do dono).
//  - O alternativo emailAdmin NÃO foi removido das rules: o dono pode
//    depender dele em fluxos de bootstrap/recuperação, e com o rebaixamento
//    bloqueado o alternativo volta a ser coerente com o cargo real.
//
// Fluxos legítimos preservados: rebaixar/remover qualquer usuário que NÃO
// é o emailAdmin continua funcionando (admin e master); o master altera
// o dono; o dono altera os próprios dados pessoais pelo update próprio
// (nome não é travado nas rules).
// Fora do escopo (deliberado): a janela de ~1h do token antigo após
// revogação (limitação do Firebase — rules não checam revogação); a
// transferência de titularidade (trocar o emailAdmin) não ganhou fluxo.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { handleCargoRequest } from '../../functions/cargos.js';

const root = path.resolve(import.meta.dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const rules = JSON.parse(read('database.rules.json')).rules;

const GUARDA_F5 =
  "root.child('tenants/' + newData.parent().child('tenantId').val() + '/emailAdmin').val() !== newData.parent().child('email').val() || newData.val() === 'admin'";

function parentesesBalanceados(expr) {
  let saldo = 0;
  for (const ch of expr) {
    if (ch === '(') saldo++;
    if (ch === ')') saldo--;
    if (saldo < 0) return false;
  }
  return saldo === 0;
}

describe('F5 — rules: o dono (emailAdmin) só pode ter role admin', () => {
  const role = rules.profiles.$uid.role['.validate'];

  it('a guarda existe exatamente uma vez no .validate de role', () => {
    const ocorrencias = role.split(GUARDA_F5).length - 1;
    expect(ocorrencias).toBe(1);
  });

  it('a guarda vale na criação e na atualização (fora do ternário data.exists())', () => {
    // A guarda é um conjunto de nível superior, antes do ternário — não
    // está dentro de nenhum dos dois ramos (criação ou update).
    expect(role.indexOf(GUARDA_F5)).toBeLessThan(role.indexOf('data.exists()'));
    expect(role).toContain(`(${GUARDA_F5}) && (data.exists()`);
  });

  it('a guarda compara o e-mail do perfil com o emailAdmin do tenant dele', () => {
    expect(role).toContain(
      "root.child('tenants/' + newData.parent().child('tenantId').val() + '/emailAdmin').val()"
    );
    expect(role).toContain("newData.parent().child('email').val()");
    expect(role).toContain("newData.val() === 'admin'");
  });

  it('a âncora de criação (convite/passaporte) continua exigida', () => {
    expect(role).toContain("data.exists() ? newData.val() === data.val()");
    expect(role).toContain("root.child('invites/' + auth.token.email.toLowerCase().replace('.', ',') + '/role').val()");
    expect(role).toContain("root.child('users/' + auth.token.email.toLowerCase().replace('.', ',') + '/role').val()");
  });

  it('a expressão alterada tem parênteses balanceados', () => {
    expect(parentesesBalanceados(role)).toBe(true);
  });
});

describe('F5 — rules: escrita direta no cargo já era (e continua) fechada', () => {
  it('nenhum admin escreve o perfil de outro usuário (só super_admin ou o próprio, com role travada)', () => {
    const write = rules.profiles.$uid['.write'];
    expect(write).not.toContain("root.child('profiles/' + auth.uid + '/role').val() === 'admin'");
    expect(write).not.toContain("auth.token.role === 'admin'");
    expect(write).toContain("newData.child('role').val() === data.child('role').val()");
  });

  it('o espelho users/<email> trava o role do dono por igualdade', () => {
    const write = rules.users.$email['.write'];
    expect(write).toContain("newData.child('role').val() === data.child('role').val()");
    expect(write).not.toContain("!newData.child('role').exists()");
  });
});

describe('F5 — login: o espelho não rebaixa (nem re-promove) o dono', () => {
  const auth = read('public/js/auth_core.js');

  it('perfil existente só recebe o nome do espelho; cargo/tenant/status vêm do servidor', () => {
    expect(auth).toContain("profileRef.update({ name: userProfile.name })");
    expect(auth).toContain('cargo/tenant/status são gravados pelo servidor');
  });

  it('o role do espelho só é usado na criação do perfil — criação agora guardada', () => {
    // A criação via espelho passa pelo .validate de role, que agora força
    // 'admin' quando o e-mail é o emailAdmin do tenant (teste de rules acima).
    expect(rules.profiles.$uid.role['.validate']).toContain(GUARDA_F5);
  });
});

// ---------- API: handleCargoRequest (mesmo padrão de privilege-escalation.test.js) ----------
function definirNoEstado(estado, caminho, valor) {
  const partes = String(caminho).split('/').filter(Boolean);
  let alvo = estado;
  for (const parte of partes.slice(0, -1)) {
    if (!alvo[parte] || typeof alvo[parte] !== 'object') alvo[parte] = {};
    alvo = alvo[parte];
  }
  const ultima = partes[partes.length - 1];
  if (valor == null) delete alvo[ultima];
  else alvo[ultima] = valor;
}

function lerNoEstado(estado, caminho) {
  return String(caminho).split('/').filter(Boolean).reduce(
    (acc, chave) => (acc == null ? null : acc[chave]), estado
  );
}

function criarDb(estadoInicial) {
  const estado = JSON.parse(JSON.stringify(estadoInicial));
  const escritas = [];
  const auditorias = [];

  function ref(caminho) {
    return {
      once: async () => {
        const valor = lerNoEstado(estado, caminho);
        return { val: () => valor ?? null, exists: () => valor != null };
      },
      update: async (dados) => {
        escritas.push({ tipo: 'update', caminho, dados });
        for (const [chave, valor] of Object.entries(dados)) definirNoEstado(estado, `${caminho}/${chave}`, valor);
      },
      set: async (valor) => {
        escritas.push({ tipo: 'set', caminho, valor });
        definirNoEstado(estado, caminho, valor);
      },
      push: async (dados) => {
        auditorias.push(dados);
        return { key: `audit_${auditorias.length}` };
      },
      child: (chave) => ref(`${caminho}/${chave}`),
      orderByChild: () => ({
        equalTo: (valor) => ({
          once: async () => {
            const pai = lerNoEstado(estado, caminho) || {};
            const encontrados = Object.fromEntries(
              Object.entries(pai).filter(([, item]) => item && Object.values(item).includes(valor))
            );
            return { val: () => Object.keys(encontrados).length ? encontrados : null };
          }
        })
      })
    };
  }
  return { estado, escritas, auditorias, ref };
}

function criarAuth(chamador = { uid: 'admin2Uid', email: 'admin2@empresa.com', role: 'admin', tenantId: 'tenant1' }) {
  const chamadas = { revogacoes: [], desabilitados: [] };
  const auth = {
    verifyIdToken: async () => chamador,
    getUser: async (uid) => ({ uid, disabled: false }),
    getUserByEmail: async (email) => ({ uid: 'alvoUid', email, disabled: false }),
    revokeRefreshTokens: async (uid) => { chamadas.revogacoes.push(uid); },
    updateUser: async (uid) => { chamadas.desabilitados.push(uid); }
  };
  return { auth, chamadas };
}

function estadoBase(emailAdmin = 'dono@empresa.com') {
  return {
    profiles: {
      donoUid: { uid: 'donoUid', email: 'dono@empresa.com', role: 'admin', tenantId: 'tenant1', status: 'ativo' },
      adminUid: { uid: 'adminUid', email: 'admin@empresa.com', role: 'admin', tenantId: 'tenant1', status: 'ativo' },
      admin2Uid: { uid: 'admin2Uid', email: 'admin2@empresa.com', role: 'admin', tenantId: 'tenant1', status: 'ativo' },
      masterUid: { uid: 'masterUid', email: 'expresiveuk@gmail.com', role: 'super_admin', tenantId: 'MASTER_SYSTEM', status: 'ativo' },
      alvoUid: { uid: 'alvoUid', email: 'alvo@empresa.com', role: 'engenheiro', tenantId: 'tenant1', status: 'ativo' }
    },
    users: {
      'dono@empresa,com': { uid: 'donoUid', email: 'dono@empresa.com', role: 'admin', tenantId: 'tenant1' },
      'admin@empresa,com': { uid: 'adminUid', email: 'admin@empresa.com', role: 'admin', tenantId: 'tenant1' },
      'admin2@empresa,com': { uid: 'admin2Uid', email: 'admin2@empresa.com', role: 'admin', tenantId: 'tenant1' },
      'expresiveuk@gmail,com': { role: 'super_admin', tenantId: 'MASTER_SYSTEM' },
      'alvo@empresa,com': { uid: 'alvoUid', email: 'alvo@empresa.com', role: 'engenheiro', tenantId: 'tenant1' }
    },
    invites: {},
    super_admins: {},
    tenants: { tenant1: { emailAdmin, usuarios: [{ email: 'dono@empresa.com', uid: 'donoUid' }, { email: 'admin2@empresa.com', uid: 'admin2Uid' }] } },
    admin_audit: {}
  };
}

async function chamar(body, { db, auth, authorization = 'Bearer token', method = 'POST' } = {}) {
  const saida = { statusCode: 200, payload: null };
  const res = {
    status(codigo) { saida.statusCode = codigo; return this; },
    json(payload) { saida.payload = payload; return payload; }
  };
  await handleCargoRequest(
    { method, body, headers: { authorization } },
    res,
    { db, auth }
  );
  return saida;
}

describe('F5 — API: segundo admin não rebaixa o dono', () => {
  it("rebaixar o dono para 'rh' é negado com dono_protegido e nada muda", async () => {
    const db = criarDb(estadoBase());
    const { auth, chamadas } = criarAuth();

    const resposta = await chamar({ acao: 'definir_cargo', uid: 'donoUid', role: 'rh' }, { db, auth });
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('dono_protegido');
    expect(db.estado.profiles.donoUid.role).toBe('admin');
    expect(db.estado.profiles.donoUid.status).toBe('ativo');
    expect(db.estado.users['dono@empresa,com'].role).toBe('admin');
    expect(chamadas.revogacoes).not.toContain('donoUid');
    expect(db.auditorias.at(-1)).toMatchObject({ acao: 'definir_cargo', sucesso: false });
  });

  it("mudar o cargo do dono para 'engenheiro' também é negado (não é só o rh)", async () => {
    const db = criarDb(estadoBase());
    const { auth } = criarAuth();

    const resposta = await chamar({ acao: 'definir_cargo', uid: 'donoUid', role: 'engenheiro' }, { db, auth });
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('dono_protegido');
    expect(db.estado.profiles.donoUid.role).toBe('admin');
  });

  it("qualquer alteração pelo endpoint de cargo é negada, até 'só' trocar o nome mantendo admin", async () => {
    const db = criarDb(estadoBase());
    const { auth } = criarAuth();

    const resposta = await chamar(
      { acao: 'definir_cargo', uid: 'donoUid', role: 'admin', nome: 'Dono Renomeado' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('dono_protegido');
    expect(db.estado.profiles.donoUid.name).toBeUndefined();
  });

  it('remover o dono é negado e a credencial continua ativa', async () => {
    const db = criarDb(estadoBase());
    const { auth, chamadas } = criarAuth();

    const resposta = await chamar(
      { acao: 'remover_usuario', uid: 'donoUid', email: 'dono@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('dono_protegido');
    expect(db.estado.profiles.donoUid.role).toBe('admin');
    expect(db.estado.profiles.donoUid.tenantId).toBe('tenant1');
    expect(chamadas.desabilitados).not.toContain('donoUid');
    expect(db.estado.tenants.tenant1.usuarios).toHaveLength(2);
  });

  it('a comparação do emailAdmin ignora caixa (emailAdmin gravado com maiúsculas)', async () => {
    const db = criarDb(estadoBase('Dono@Empresa.com'));
    const { auth } = criarAuth();

    const resposta = await chamar({ acao: 'definir_cargo', uid: 'donoUid', role: 'rh' }, { db, auth });
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('dono_protegido');
  });
});

describe('F5 — API: fluxos legítimos preservados', () => {
  it('rebaixar outro admin (não-dono) para rh continua funcionando', async () => {
    const db = criarDb(estadoBase());
    // O chamador aqui é o adminUid (não o admin2Uid): rebaixar a si mesmo
    // já é barrado por auto_alteracao — o teste é sobre um TERCEIRO admin.
    const { auth, chamadas } = criarAuth({ uid: 'adminUid', email: 'admin@empresa.com', role: 'admin', tenantId: 'tenant1' });

    const resposta = await chamar({ acao: 'definir_cargo', uid: 'admin2Uid', role: 'rh' }, { db, auth });
    expect(resposta.statusCode).toBe(200);
    expect(resposta.payload.role).toBe('rh');
    expect(db.estado.profiles.admin2Uid.role).toBe('rh');
    expect(db.estado.users['admin2@empresa,com'].role).toBe('rh');
    expect(chamadas.revogacoes).toContain('admin2Uid');
  });

  it('remover um usuário comum continua funcionando', async () => {
    const db = criarDb(estadoBase());
    const { auth, chamadas } = criarAuth();

    const resposta = await chamar(
      { acao: 'remover_usuario', uid: 'alvoUid', email: 'alvo@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(200);
    expect(db.estado.profiles.alvoUid.role).toBe('desativado');
    expect(chamadas.desabilitados).toContain('alvoUid');
  });

  it('o master pode alterar o cargo do dono (válvula de escape p/ transferência de titularidade)', async () => {
    const db = criarDb(estadoBase());
    const { auth, chamadas } = criarAuth({ uid: 'masterUid', email: 'expresiveuk@gmail.com', role: 'super_admin' });

    const resposta = await chamar({ acao: 'definir_cargo', uid: 'donoUid', role: 'engenheiro' }, { db, auth });
    expect(resposta.statusCode).toBe(200);
    expect(db.estado.profiles.donoUid.role).toBe('engenheiro');
    expect(db.estado.users['dono@empresa,com'].role).toBe('engenheiro');
    expect(chamadas.revogacoes).toContain('donoUid');
  });

  it('o master pode remover o dono (válvula de escape)', async () => {
    const db = criarDb(estadoBase());
    const { auth, chamadas } = criarAuth({ uid: 'masterUid', email: 'expresiveuk@gmail.com', role: 'super_admin' });

    const resposta = await chamar(
      { acao: 'remover_usuario', uid: 'donoUid', email: 'dono@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(200);
    expect(db.estado.profiles.donoUid.role).toBe('desativado');
    expect(chamadas.desabilitados).toContain('donoUid');
  });
});

describe('F5 — API: a guarda vive em cargos.js, não só no teste', () => {
  it('cargos.js consulta tenants/<tid>/emailAdmin e usa o código dono_protegido', () => {
    const src = read('functions/cargos.js');
    expect(src).toContain('ehEmailAdminDoTenant');
    expect(src).toContain("db.ref(`tenants/${tenantId}/emailAdmin`)");
    expect(src).toContain("'dono_protegido'");
    expect(src).toContain('!chamador.ehMaster');
  });
});
