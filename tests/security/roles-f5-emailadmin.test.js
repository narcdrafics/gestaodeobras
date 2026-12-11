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
// Correção (F5) + extensão (transferência de titularidade):
//  - functions/cargos.js: ehEmailAdminDoTenant() + 403 'use_transferencia'
//    em acaoDefinirCargo e em acaoRemoverUsuario, para QUALQUER chamador
//    (nem o master altera/remove o dono por aqui — rebaixar sem trocar o
//    emailAdmin deixava o poder de admin do dono intacto via rules).
//  - Novo endpoint 'transferir_titularidade' (só master): valida que o
//    novo dono já é membro do tenant com cargo 'admin' (sem promoção
//    implícita), troca tenants/<tid>/emailAdmin numa escrita atômica e
//    revoga os tokens do antigo dono só se o perfil dele não é 'admin'
//    (o acesso dele vinha só do emailAdmin — estado legado inconsistente).
//    O antigo dono mantém o cargo do perfil e, depois da transferência,
//    pode ser rebaixado/removido normalmente.
//  - database.rules.json: .validate de profiles/$uid/role ganha a guarda
//    "se o e-mail do perfil é o emailAdmin do tenant, o role tem que ser
//    'admin'", valendo na criação E na atualização (fora do ternário
//    data.exists()). É defesa em profundidade: o .write já barra a
//    escrita direta, mas o .validate explicita o invariante e fecha a
//    criação via âncora de convite (um convite 'rh' p/ o e-mail do dono
//    não cria mais um perfil 'rh' do dono).
//  - database.rules.json: .validate de tenants/$tenantId/emailAdmin
//    JÁ era imutável quando existe (verificado, não alterado): o valor
//    não muda por escrita direta; a criação continua permitida. A
//    exceção para o perfil super_admin é o padrão C2 dos campos de
//    cobrança (o master mantém o caminho de emergência via console);
//    o caminho sancionado é o endpoint de transferência (Admin SDK).
//  - O alternativo emailAdmin NÃO foi removido das rules: o dono pode
//    depender dele em fluxos de bootstrap/recuperação, e com o rebaixamento
//    bloqueado o alternativo volta a ser coerente com o cargo real.
//
// Fluxos legítimos preservados: rebaixar/remover qualquer usuário que NÃO
// é o emailAdmin continua funcionando (admin e master); o dono altera os
// próprios dados pessoais pelo update próprio (nome não é travado nas
// rules). Promover o dono a super_admin continua possível (ele sai do
// tenant, mas o emailAdmin segue apontando para ele — super_admin já tem
// todos os poderes; o fluxo recomendado é transferir antes de promover).
// Fora do escopo (deliberado): a janela de ~1h do token antigo após
// revogação (limitação do Firebase — rules não checam revogação); UI de
// transferência no painel master (endpoint documentado, sem tela ainda).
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
  it("rebaixar o dono para 'rh' é negado com use_transferencia e nada muda", async () => {
    const db = criarDb(estadoBase());
    const { auth, chamadas } = criarAuth();

    const resposta = await chamar({ acao: 'definir_cargo', uid: 'donoUid', role: 'rh' }, { db, auth });
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('use_transferencia');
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
    expect(resposta.payload.erro).toBe('use_transferencia');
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
    expect(resposta.payload.erro).toBe('use_transferencia');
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
    expect(resposta.payload.erro).toBe('use_transferencia');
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
    expect(resposta.payload.erro).toBe('use_transferencia');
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

  it('o master NÃO pode alterar o cargo do dono direto — precisa transferir a titularidade', async () => {
    const db = criarDb(estadoBase());
    const { auth, chamadas } = criarAuth({ uid: 'masterUid', email: 'expresiveuk@gmail.com', role: 'super_admin' });

    const resposta = await chamar({ acao: 'definir_cargo', uid: 'donoUid', role: 'engenheiro' }, { db, auth });
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('use_transferencia');
    expect(resposta.payload.mensagem).toContain('transferência de titularidade');
    expect(db.estado.profiles.donoUid.role).toBe('admin');
    expect(db.estado.users['dono@empresa,com'].role).toBe('admin');
    expect(chamadas.revogacoes).not.toContain('donoUid');
  });

  it('o master NÃO pode remover o dono direto — precisa transferir a titularidade', async () => {
    const db = criarDb(estadoBase());
    const { auth, chamadas } = criarAuth({ uid: 'masterUid', email: 'expresiveuk@gmail.com', role: 'super_admin' });

    const resposta = await chamar(
      { acao: 'remover_usuario', uid: 'donoUid', email: 'dono@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('use_transferencia');
    expect(db.estado.profiles.donoUid.role).toBe('admin');
    expect(db.estado.profiles.donoUid.tenantId).toBe('tenant1');
    expect(chamadas.desabilitados).not.toContain('donoUid');
  });
});

describe('F5 — API: a guarda e a transferência vivem em cargos.js, não só no teste', () => {
  it('o bloqueio do dono usa use_transferencia (sem válvula de escape p/ master)', () => {
    const src = read('functions/cargos.js');
    expect(src).toContain('ehEmailAdminDoTenant');
    expect(src).toContain("db.ref(`tenants/${tenantId}/emailAdmin`)");
    expect(src).toContain("'use_transferencia'");
    expect(src).not.toContain("'dono_protegido'");
    expect(src).toContain('acaoTransferirTitularidade');
    expect(src).toContain('transferir_titularidade: acaoTransferirTitularidade');
  });

  it('a transferência é ação destrutiva (idempotente por requestId)', () => {
    const auditoria = read('functions/auditoria.js');
    expect(auditoria).toContain("'transferir_titularidade'");
  });
});

describe('F5 — rules: emailAdmin é imutável via cliente', () => {
  const validate = rules.tenants.$tenantId.emailAdmin['.validate'];

  it('valor existente não pode mudar por escrita direta; criação continua permitindo qualquer string', () => {
    expect(validate).toBe(
      "auth != null && (root.child('profiles/' + auth.uid + '/role').val() === 'super_admin' || (data.exists() ? newData.val() === data.val() : newData.isString()))"
    );
  });

  it('a exceção super_admin é o padrão C2 dos campos de cobrança (o master mantém o caminho de emergência via console); o caminho sancionado é o endpoint de transferência (Admin SDK)', () => {
    // rules.test.js ('campos de plano são imutáveis para o tenant') abençoa
    // esse bypass para emailAdmin junto com os campos de cobrança: um
    // perfil super_admin só existe por via do servidor, então não é um
    // vetor de segundo admin — e remover o bypass tiraria do master a
    // correção manual via console numa emergência.
    expect(validate).toContain("=== 'super_admin'");
    expect(validate).toContain("data.exists() ? newData.val() === data.val() : newData.isString()");
  });

  it('a criação (self_signup) continua exigindo emailAdmin igual ao próprio e-mail no .write do tenant', () => {
    const write = rules.tenants.$tenantId['.write'];
    expect(write).toContain("newData.child('emailAdmin').val() === auth.token.email");
  });
});

describe('F5 — API: transferência de titularidade', () => {
  const master = { uid: 'masterUid', email: 'expresiveuk@gmail.com', role: 'super_admin' };

  function estadoComForasteiro() {
    const estado = estadoBase();
    estado.profiles.outroUid = { uid: 'outroUid', email: 'outro@empresa.com', role: 'admin', tenantId: 'tenant2', status: 'ativo' };
    estado.users['outro@empresa,com'] = { uid: 'outroUid', email: 'outro@empresa.com', role: 'admin', tenantId: 'tenant2' };
    estado.tenants.tenant2 = { emailAdmin: 'outro@empresa.com', usuarios: [] };
    return estado;
  }

  it('o master transfere e só o emailAdmin muda (perfis intactos, sem revogação)', async () => {
    const db = criarDb(estadoBase());
    const { auth, chamadas } = criarAuth(master);

    const resposta = await chamar(
      { acao: 'transferir_titularidade', tenantId: 'tenant1', email: 'admin2@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(200);
    expect(resposta.payload.emailAdmin).toBe('admin2@empresa.com');
    expect(resposta.payload.anterior).toBe('dono@empresa.com');
    expect(db.estado.tenants.tenant1.emailAdmin).toBe('admin2@empresa.com');
    // Nenhum perfil/espelho muda: o antigo dono segue admin comum.
    expect(db.estado.profiles.donoUid.role).toBe('admin');
    expect(db.estado.profiles.admin2Uid.role).toBe('admin');
    expect(db.estado.users['dono@empresa,com'].role).toBe('admin');
    // A única escrita no tenant é a troca do emailAdmin (a outra é a
    // reserva de idempotência em admin_ops); o antigo dono era admin,
    // então nada a revogar.
    const escritasTenant = db.escritas.filter((e) => e.caminho.startsWith('tenants/'));
    expect(escritasTenant).toHaveLength(1);
    expect(escritasTenant[0]).toMatchObject({ tipo: 'update', caminho: 'tenants/tenant1', dados: { emailAdmin: 'admin2@empresa.com' } });
    expect(chamadas.revogacoes).toHaveLength(0);
    expect(db.auditorias.at(-1)).toMatchObject({ acao: 'transferir_titularidade', sucesso: true });
  });

  it('não-master não transfere (403 sem_permissao) e nada muda', async () => {
    const db = criarDb(estadoBase());
    const { auth } = criarAuth();

    const resposta = await chamar(
      { acao: 'transferir_titularidade', tenantId: 'tenant1', email: 'admin2@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('sem_permissao');
    expect(db.estado.tenants.tenant1.emailAdmin).toBe('dono@empresa.com');
  });

  it('novo dono com cargo de engenheiro é recusado (sem promoção implícita)', async () => {
    const db = criarDb(estadoBase());
    const { auth } = criarAuth(master);

    const resposta = await chamar(
      { acao: 'transferir_titularidade', tenantId: 'tenant1', email: 'alvo@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('novo_dono_nao_admin');
    expect(db.estado.tenants.tenant1.emailAdmin).toBe('dono@empresa.com');
  });

  it('novo dono de outra empresa é recusado', async () => {
    const db = criarDb(estadoComForasteiro());
    const { auth } = criarAuth(master);

    const resposta = await chamar(
      { acao: 'transferir_titularidade', tenantId: 'tenant1', uid: 'outroUid' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(403);
    expect(resposta.payload.erro).toBe('novo_dono_nao_membro');
    expect(db.estado.tenants.tenant1.emailAdmin).toBe('dono@empresa.com');
  });

  it('transferir para o próprio dono atual é recusado', async () => {
    const db = criarDb(estadoBase());
    const { auth } = criarAuth(master);

    const resposta = await chamar(
      { acao: 'transferir_titularidade', tenantId: 'tenant1', email: 'dono@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(400);
    expect(resposta.payload.erro).toBe('mesmo_dono');
    expect(db.estado.tenants.tenant1.emailAdmin).toBe('dono@empresa.com');
  });

  it('sem tenantId a transferência é recusada', async () => {
    const db = criarDb(estadoBase());
    const { auth } = criarAuth(master);

    const resposta = await chamar(
      { acao: 'transferir_titularidade', email: 'admin2@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(400);
    expect(resposta.payload.erro).toBe('tenant_obrigatorio');
    expect(db.estado.tenants.tenant1.emailAdmin).toBe('dono@empresa.com');
  });

  it('empresa inexistente é recusada', async () => {
    const db = criarDb(estadoBase());
    const { auth } = criarAuth(master);

    const resposta = await chamar(
      { acao: 'transferir_titularidade', tenantId: 'tenant-fantasma', email: 'admin2@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(404);
    expect(resposta.payload.erro).toBe('tenant_nao_encontrado');
  });

  it('após a transferência o antigo dono pode ser rebaixado normalmente', async () => {
    const db = criarDb(estadoBase());
    const { auth: authMaster } = criarAuth(master);
    const { auth, chamadas } = criarAuth({ uid: 'adminUid', email: 'admin@empresa.com', role: 'admin', tenantId: 'tenant1' });

    const transferencia = await chamar(
      { acao: 'transferir_titularidade', tenantId: 'tenant1', email: 'admin2@empresa.com' },
      { db, auth: authMaster }
    );
    expect(transferencia.statusCode).toBe(200);

    const resposta = await chamar({ acao: 'definir_cargo', uid: 'donoUid', role: 'rh' }, { db, auth });
    expect(resposta.statusCode).toBe(200);
    expect(resposta.payload.role).toBe('rh');
    expect(db.estado.profiles.donoUid.role).toBe('rh');
    expect(chamadas.revogacoes).toContain('donoUid');
  });

  it('tenant legado sem emailAdmin aceita a transferência (anterior null)', async () => {
    const db = criarDb(estadoBase(null));
    const { auth } = criarAuth(master);

    const resposta = await chamar(
      { acao: 'transferir_titularidade', tenantId: 'tenant1', email: 'admin2@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(200);
    expect(resposta.payload.anterior).toBeNull();
    expect(db.estado.tenants.tenant1.emailAdmin).toBe('admin2@empresa.com');
  });

  it('antigo dono já rebaixado (legado) tem os tokens revogados na transferência', async () => {
    const estado = estadoBase();
    estado.profiles.donoUid.role = 'rh';
    estado.users['dono@empresa,com'].role = 'rh';
    const db = criarDb(estado);
    const { auth, chamadas } = criarAuth(master);

    const resposta = await chamar(
      { acao: 'transferir_titularidade', tenantId: 'tenant1', email: 'admin2@empresa.com' },
      { db, auth }
    );
    expect(resposta.statusCode).toBe(200);
    expect(db.estado.tenants.tenant1.emailAdmin).toBe('admin2@empresa.com');
    expect(chamadas.revogacoes).toContain('donoUid');
  });
});
