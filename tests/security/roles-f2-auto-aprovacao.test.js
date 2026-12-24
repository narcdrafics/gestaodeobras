// F2 — auto-aprovação (auditoria de roles 11/12): engenheiro e RH podiam
// aprovar as próprias solicitações — nenhuma camada checava o solicitante.
// O C3 corrigiu a precedência da regra, mas a auto-aprovação em si nunca foi
// bloqueada por regra própria.
//
// Correção nas 3 camadas + UI:
//  - database.rules.json: o ramo de decisão de aprovacoes/$id exige
//    data.child('solicitadoPor').val() !== auth.uid (vale para admin, RH e
//    engenheiro, pois está no prefixo da decisão).
//  - functions/aprovacoes-api.js decidir(): 403 auto_aprovacao.
//  - functions/aprovacoes.js podeAplicar(): { ok: false, motivo: 'auto_aprovacao' }.
//  - public/js/aprovacoes_ui.js podeDecidir(): false na própria solicitação.
//
// Fluxos legítimos preservados: decidir a solicitação de OUTRO continua
// permitido (engenheiro decide movimentação de outro engenheiro, RH decide
// pedido de outro RH com os módulos, admin decide qualquer pedido alheio).
// Criação continua exigindo solicitadoPor === auth.uid (o solicitante cria
// o próprio pedido; só não pode decidi-lo).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { handleAprovacaoRequest } from '../../functions/aprovacoes-api.js';
import aprovacoes from '../../functions/aprovacoes.js';
import { criarFakeDB, aprovacaoBase, baseTenant, DIA } from '../helpers/fake-db.js';

const { podeAplicar } = aprovacoes;

const root = path.resolve(import.meta.dirname, '../..');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8')).rules;
const write = rules.tenants.$tenantId.aprovacoes.$id['.write'];
const uiSrc = fs.readFileSync(path.join(root, 'public/js/aprovacoes_ui.js'), 'utf8');

const GUARDA_F2 = "data.child('solicitadoPor').val() !== auth.uid";

// A validação usa Date.now(); fixture deve estar viva em relação ao relógio.
const AGORA = Date.now();

describe('F2 — rules: decisão exige solicitante diferente do decisor', () => {
  it('a guarda existe exatamente uma vez, no prefixo da decisão', () => {
    const ocorrencias = write.split(GUARDA_F2).length - 1;
    expect(ocorrencias).toBe(1);
    // Posição exata: logo após decididoPor === auth.uid, antes de decididoEm.
    expect(write).toContain(
      "newData.child('decididoPor').val() === auth.uid && " + GUARDA_F2 + " && newData.child('decididoEm').isNumber()"
    );
  });

  it('a guarda não vaza para a criação (o solicitante continua criando o próprio pedido)', () => {
    // As 4 criações (roles editáveis) exigem solicitadoPor === auth.uid no newData.
    const criacoes = write.split("newData.child('solicitadoPor').val() === auth.uid").length - 1;
    expect(criacoes).toBe(4);
    // E a guarda F2 usa data (o pedido existente), não newData.
    expect(write).not.toContain("newData.child('solicitadoPor').val() !== auth.uid");
  });
});

// ---------- API: handleAprovacaoRequest + fake DB (mesmo padrão de aprovacoes-api.test.js) ----------
function req(dados, uid) {
  return {
    method: 'POST',
    headers: { authorization: 'Bearer <redacted>', 'x-forwarded-for': '10.0.0.1' },
    body: { acao: 'decidir_aprovacao', ...dados, _uid: uid }
  };
}

function resposta() {
  return {
    status: null,
    corpo: null,
    headers: {},
    set(k, v) { this.headers[k] = v; return this; },
    status(code) { this.status = code; return this; },
    json(payload) { this.corpo = payload; return this; }
  };
}

function opcoes(db, uid, papel, tenant = 't1', email = 'usr@obra.com') {
  return {
    db,
    auth: {
      async verifyIdToken() { return { uid, email, role: papel, tenantId: tenant }; },
      async getUser() { return { uid, email, disabled: false }; }
    }
  };
}

function estado(ap, perfisExtras = {}) {
  const inicial = baseTenant();
  const pedido = aprovacaoBase({
    id: 'AP1',
    status: 'pendente',
    solicitadoEm: AGORA - 3 * DIA,
    expiraEm: AGORA + 12 * DIA,
    ...ap
  });
  delete pedido.decididoPor;
  delete pedido.decididoPorPapel;
  delete pedido.decididoEm;
  inicial.tenants.t1.aprovacoes = { AP1: pedido };
  Object.assign(inicial.profiles, perfisExtras);
  return inicial;
}

function dados(sobrescrever = {}) {
  return {
    acao: 'decidir_aprovacao',
    tenantId: 't1',
    aprovacaoId: 'AP1',
    decisao: 'aprovado',
    ...sobrescrever
  };
}

const PERFIL_ENG = (uid) => ({ [uid]: { tenantId: 't1', role: 'engenheiro' } });
const PERFIL_RH = (uid) => ({
  [uid]: {
    tenantId: 't1',
    role: 'rh',
    modulosPermitidos: { aprovacoes: true, financeiro: true, estoque: true }
  }
});

const PEDIDO_ENG = {
  tipo: 'movimentacao_estoque',
  solicitadoPor: 'uid-eng',
  notificarAdmin: true,
  payload: { movimentacao: { tipo: 'saida', mat: 'Cimento' } }
};
const PEDIDO_RH = {
  tipo: 'financeiro_lancamento',
  solicitadoPor: 'uid-rh',
  payload: { financeiro: { desc: 'Pix fornecedor' } }
};

describe('F2 — API: decidir a própria solicitação é negado', () => {
  it('engenheiro não aprova a própria movimentação de estoque', async () => {
    const db = criarFakeDB(estado(PEDIDO_ENG, PERFIL_ENG('uid-eng')));
    const res = resposta();
    await handleAprovacaoRequest(req(dados(), 'uid-eng'), res, opcoes(db, 'uid-eng', 'engenheiro'));
    expect(res.status).toBe(403);
    expect(res.corpo.erro).toBe('auto_aprovacao');
    expect(db.ler('tenants/t1/aprovacoes/AP1').status).toBe('pendente');
  });

  it('engenheiro não rejeita a própria movimentação de estoque', async () => {
    const db = criarFakeDB(estado(PEDIDO_ENG, PERFIL_ENG('uid-eng')));
    const res = resposta();
    await handleAprovacaoRequest(
      req(dados({ decisao: 'rejeitado', motivo: 'não concordo comigo mesmo' }), 'uid-eng'),
      res, opcoes(db, 'uid-eng', 'engenheiro')
    );
    expect(res.status).toBe(403);
    expect(res.corpo.erro).toBe('auto_aprovacao');
    expect(db.ler('tenants/t1/aprovacoes/AP1').status).toBe('pendente');
  });

  it('RH não aprova o próprio lançamento financeiro', async () => {
    const db = criarFakeDB(estado(PEDIDO_RH, PERFIL_RH('uid-rh')));
    const res = resposta();
    await handleAprovacaoRequest(req(dados(), 'uid-rh'), res, opcoes(db, 'uid-rh', 'rh'));
    expect(res.status).toBe(403);
    expect(res.corpo.erro).toBe('auto_aprovacao');
    expect(db.ler('tenants/t1/aprovacoes/AP1').status).toBe('pendente');
  });

  it('outro engenheiro aprova a movimentação (decidir pedido alheio continua permitido)', async () => {
    const db = criarFakeDB(estado(PEDIDO_ENG, { ...PERFIL_ENG('uid-eng'), ...PERFIL_ENG('uid-eng2') }));
    const res = resposta();
    await handleAprovacaoRequest(req(dados(), 'uid-eng2'), res, opcoes(db, 'uid-eng2', 'engenheiro'));
    expect(res.status).toBe(200);
    expect(res.corpo).toMatchObject({ ok: true, status: 'aprovado' });
    expect(db.ler('tenants/t1/aprovacoes/AP1')).toMatchObject({
      status: 'aprovado',
      decididoPor: 'uid-eng2',
      decididoPorPapel: 'engenheiro'
    });
  });

  it('outro RH com os módulos aprova o lançamento (decidir pedido alheio continua permitido)', async () => {
    const db = criarFakeDB(estado(PEDIDO_RH, { ...PERFIL_RH('uid-rh'), ...PERFIL_RH('uid-rh2') }));
    const res = resposta();
    await handleAprovacaoRequest(req(dados(), 'uid-rh2'), res, opcoes(db, 'uid-rh2', 'rh'));
    expect(res.status).toBe(200);
    expect(db.ler('tenants/t1/aprovacoes/AP1')).toMatchObject({
      status: 'aprovado',
      decididoPor: 'uid-rh2',
      decididoPorPapel: 'rh'
    });
  });

  it('admin aprova o pedido do engenheiro (admin não é o solicitante)', async () => {
    const db = criarFakeDB(estado(PEDIDO_ENG, PERFIL_ENG('uid-eng')));
    const res = resposta();
    await handleAprovacaoRequest(req(dados(), 'uid-admin'), res, opcoes(db, 'uid-admin', 'admin'));
    expect(res.status).toBe(200);
    expect(db.ler('tenants/t1/aprovacoes/AP1')).toMatchObject({
      status: 'aprovado',
      decididoPor: 'uid-admin'
    });
  });
});

// ---------- Trigger: podeAplicar (mesmo padrão de aprovacoes.test.js) ----------
describe('F2 — trigger: podeAplicar bloqueia auto-aprovação', () => {
  const AGORA_FIXO = Date.UTC(2026, 10, 4, 12); // 3 dias após solicitadoEm

  it('decisor igual ao solicitante é negado (engenheiro)', () => {
    const ap = { ...aprovacaoBase(), decididoPor: 'uid-enc' }; // solicitadoPor é 'uid-enc'
    expect(podeAplicar(ap, AGORA_FIXO)).toEqual({ ok: false, motivo: 'auto_aprovacao' });
  });

  it('decisor igual ao solicitante é negado (RH)', () => {
    const ap = aprovacaoBase({
      tipo: 'financeiro_lancamento',
      solicitadoPor: 'uid-rh',
      decididoPor: 'uid-rh',
      decididoPorPapel: 'rh',
      decididoPorModulos: { aprovacoes: true, financeiro: true }
    });
    expect(podeAplicar(ap, AGORA_FIXO)).toEqual({ ok: false, motivo: 'auto_aprovacao' });
  });

  it('decisor diferente do solicitante continua permitido', () => {
    expect(podeAplicar(aprovacaoBase(), AGORA_FIXO).ok).toBe(true);
  });
});

// ---------- UI: podeDecidir esconde o botão na própria solicitação ----------
describe('F2 — UI: podeDecidir nega a própria solicitação', () => {
  const trecho = (src, inicio, fim) => src.slice(src.indexOf(inicio), src.indexOf(fim));
  const pode = trecho(uiSrc, 'function podeDecidir(', 'function requerAprovacao(');

  it('a guarda vem antes de qualquer papel (vale até para admin)', () => {
    expect(pode).toContain('ap.solicitadoPor === uid()');
    expect(pode.indexOf('solicitadoPor')).toBeLessThan(pode.indexOf('ehAdmin()'));
  });

  it('a própria solicitação retorna false antes de checar papel/módulo/tipo', () => {
    expect(pode).toContain('if (ap.solicitadoPor === uid()) return false;');
  });
});
