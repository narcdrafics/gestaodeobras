// tests/admin-cancelamento-retencao.test.js
// Cancelamento de plano na página admin com retenção (aprovado pelo Tony):
// status claro por estado, downgrade honesto, motivo gravado e caminho
// oficial da Kiwify (botão no e-mail da compra; não há URL pública estável
// de gerenciar assinatura para o comprador).
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const dataSrc = read('public/js/data_core.js');

const PLANOS = {
  start: { nome: 'Start', preco: 'R$ 69,90', periodo: '/mês', obras: '2 obras', usuarios: '2 usuários' },
  pro: { nome: 'Pro', preco: 'R$ 105,90', periodo: '/mês', obras: '5 obras', usuarios: '5 usuários' },
  ilimitado: { nome: 'Ilimitado', preco: 'R$ 299,90', periodo: '/mês', obras: 'obras ilimitadas', usuarios: 'usuários ilimitados' }
};
const AGORA = new Date('2026-12-12T12:00:00').getTime();
const DIA = 86400000;
const fmt = (ts) => new Date(ts).toLocaleDateString('pt-BR');

// Extrai o bloco de cancelamento/retenção e executa com stubs.
function carregar({ db = {}, papel = 'admin', firebaseStub = null } = {}) {
  const ini = dataSrc.indexOf('// ==================== CANCELAMENTO / RETENÇÃO DA ASSINATURA');
  const fim = dataSrc.indexOf('/**\n * Popula a seção de billing');
  expect(ini).toBeGreaterThan(-1);
  expect(fim).toBeGreaterThan(ini);
  const codigo = dataSrc.slice(ini, fim);
  const win = { OBRA_PLANOS: PLANOS, openEmailSuporte: vi.fn() };
  const api = new Function(
    'window', 'document', 'DB', 'firebase', '_currentTenantId', 'CURRENT_TENANT_ID',
    '_getBillingSessionUser', '_sessionRole', 'openModal',
    codigo + '\nreturn { montarEstadoAssinatura, montarRegistroMotivoCancelamento,' +
    ' salvarMotivoCancelamento, htmlAcoesAssinatura, mostrarOfertaRetencao,' +
    ' continuarCancelamentoAssinatura, planoInferiorAssinatura,' +
    ' KIWIFY_AJUDA_CANCELAR_URL, KIWIFY_REEMBOLSO_URL, KIWIFY_EMAIL_BUSCA_GMAIL_URL };'
  )(
    win, document, db, firebaseStub, 'tenant-teste', 'tenant-teste',
    () => ({ role: papel, email: 'dono@empresa.com' }),
    (u) => (u && u.role) || 'admin',
    vi.fn(async () => {})
  );
  return { ...api, win };
}

describe('estado da assinatura na página admin', () => {
  it('ativo Pro: plano, valor, vencimento, cancelar e downgrade para Start', () => {
    const { montarEstadoAssinatura, htmlAcoesAssinatura } = carregar();
    const venc = AGORA + 20 * DIA;
    const e = montarEstadoAssinatura({ plano: 'pro', billingState: 'ativo', planoVencimento: venc }, 'admin', AGORA);
    expect(e.tipo).toBe('ativo');
    expect(e.titulo).toBe('Assinatura ativa');
    expect(e.detalhe).toContain('Plano Pro — R$ 105,90/mês');
    expect(e.detalhe).toContain(fmt(venc));
    expect(e.podeCancelar).toBe(true);
    expect(e.downgradePara).toBe('start');
    const html = htmlAcoesAssinatura(e);
    expect(html).toContain('Cancelar assinatura');
    expect(html).toContain('Descer para Start (R$ 69,90/mês)');
    expect(html).toContain('Gerenciar / cancelar pelo suporte');
    expect(html).not.toContain('Reativar');
  });

  it('downgrade só para quem pode descer (Ilimitado→Pro, Start→nenhum)', () => {
    const { montarEstadoAssinatura, htmlAcoesAssinatura, planoInferiorAssinatura } = carregar();
    expect(planoInferiorAssinatura('ilimitado')).toBe('pro');
    expect(planoInferiorAssinatura('premium')).toBe('start');
    expect(planoInferiorAssinatura('start')).toBeNull();
    const e = montarEstadoAssinatura({ plano: 'start', billingState: 'ativo', planoVencimento: AGORA + DIA }, 'admin', AGORA);
    expect(e.downgradePara).toBeNull();
    expect(htmlAcoesAssinatura(e)).not.toContain('Descer para');
  });

  it('cancelamento agendado: confirma acesso até o vencimento e oferece reativar', () => {
    const { montarEstadoAssinatura, htmlAcoesAssinatura } = carregar();
    const venc = AGORA + 10 * DIA;
    const e = montarEstadoAssinatura(
      { plano: 'pro', billingState: 'ativo', planoVencimento: venc, cancelamentoAgendado: true }, 'admin', AGORA);
    expect(e.tipo).toBe('cancelamento_agendado');
    expect(e.titulo).toContain(`acesso até ${fmt(venc)}`);
    expect(e.detalhe).toContain('dados ficam guardados');
    expect(e.podeCancelar).toBe(false);
    expect(e.podeReativar).toBe(true);
    const html = htmlAcoesAssinatura(e);
    expect(html).toContain("startKiwifyCheckout('pro')");
    expect(html).toContain('Reativar assinatura');
    expect(html).not.toContain('Cancelar assinatura');
  });

  it('carência: mostra até quando e oferece reativar', () => {
    const { montarEstadoAssinatura, htmlAcoesAssinatura } = carregar();
    const ate = AGORA + 3 * DIA;
    const e = montarEstadoAssinatura(
      { plano: 'start', billingState: 'carencia', billingStateMotivo: 'cancelamento_em_carencia',
        planoVencimento: AGORA - DIA, carenciaAte: ate, cancelamentoAgendado: true }, 'admin', AGORA);
    expect(e.tipo).toBe('carencia');
    expect(e.titulo).toContain(fmt(ate));
    expect(e.podeReativar).toBe(true);
    expect(htmlAcoesAssinatura(e)).toContain("startKiwifyCheckout('start')");
  });

  it('trial: mostra o teste, sem UI de cancelamento', () => {
    const { montarEstadoAssinatura, htmlAcoesAssinatura } = carregar();
    const e = montarEstadoAssinatura(
      { plano: 'free_trial', trialExpiracao: AGORA + 12 * DIA }, 'admin', AGORA);
    expect(e.tipo).toBe('trial');
    expect(e.titulo).toContain('Teste grátis');
    expect(e.detalhe).toContain('Não há assinatura paga para cancelar');
    expect(e.podeCancelar).toBe(false);
    expect(htmlAcoesAssinatura(e)).toBe('');
  });

  it('demo: sem UI de cancelamento', () => {
    const { montarEstadoAssinatura, htmlAcoesAssinatura } = carregar();
    const e = montarEstadoAssinatura({ plano: 'ilimitado', demo: true }, 'admin', AGORA);
    expect(e.tipo).toBe('demo');
    expect(e.podeCancelar).toBe(false);
    expect(htmlAcoesAssinatura(e)).toBe('');
  });

  it('papel sem permissão não gerencia nem cancela', () => {
    const { montarEstadoAssinatura, htmlAcoesAssinatura } = carregar();
    for (const papel of ['rh', 'engenheiro', 'encarregado', 'comprador', 'super_admin']) {
      const e = montarEstadoAssinatura(
        { plano: 'pro', billingState: 'ativo', planoVencimento: AGORA + DIA }, papel, AGORA);
      expect(e.podeGerenciar).toBe(false);
      expect(e.podeCancelar).toBe(false);
      expect(htmlAcoesAssinatura(e)).toBe('');
    }
  });
});

describe('motivo do cancelamento', () => {
  it('registro saneado: motivo válido, texto aparado/limitado, plano base', () => {
    const { montarRegistroMotivoCancelamento } = carregar();
    const r = montarRegistroMotivoCancelamento({
      motivo: 'preco', texto: '  ' + 'x'.repeat(600) + '  ',
      plano: 'premium', agora: AGORA, email: ' Dono@Empresa.com '
    });
    expect(r.motivo).toBe('preco');
    expect(r.texto).toHaveLength(500);
    expect(r.plano).toBe('pro');
    expect(r.registradoEm).toBe(AGORA);
    expect(r.email).toBe('dono@empresa.com');
    expect(montarRegistroMotivoCancelamento({ motivo: 'qualquer' }).motivo).toBe('nao_informado');
  });

  it('grava em tenants/<id>/cancelamentoMotivo e falha de rede não trava', async () => {
    const gravado = {};
    const firebaseStub = { database: () => ({ ref: (path) => ({
      set: async (v) => { gravado[path] = v; }
    }) }) };
    const db = { plano: 'pro' };
    const { salvarMotivoCancelamento } = carregar({ db, firebaseStub });
    const registro = { motivo: 'nao_uso', texto: '', plano: 'pro', registradoEm: AGORA, email: '' };
    await expect(salvarMotivoCancelamento(registro)).resolves.toBe(true);
    expect(gravado['tenants/tenant-teste/cancelamentoMotivo']).toEqual(registro);
    expect(db.cancelamentoMotivo).toEqual(registro);

    const falho = { database: () => ({ ref: () => ({ set: async () => { throw new Error('rede'); } }) }) };
    const api2 = carregar({ db: {}, firebaseStub: falho });
    await expect(api2.salvarMotivoCancelamento(registro)).resolves.toBe(false);
  });

  it('continuar: grava o motivo e mostra o caminho oficial da Kiwify', async () => {
    document.body.innerHTML = `
      <div id="cancel-corpo">
        <input type="radio" name="cancel-motivo" value="preco" checked>
        <input type="radio" name="cancel-motivo" value="nao_uso">
        <textarea id="cancel-texto">ficou caro</textarea>
        <div id="cancel-oferta"></div>
      </div>`;
    const gravado = {};
    const firebaseStub = { database: () => ({ ref: (path) => ({
      set: async (v) => { gravado[path] = v; }
    }) }) };
    const db = { plano: 'pro', billingState: 'ativo', planoVencimento: AGORA + 20 * DIA };
    const api = carregar({ db, firebaseStub });
    await api.continuarCancelamentoAssinatura();
    const registro = gravado['tenants/tenant-teste/cancelamentoMotivo'];
    expect(registro.motivo).toBe('preco');
    expect(registro.texto).toBe('ficou caro');
    expect(registro.plano).toBe('pro');
    const corpo = document.getElementById('cancel-corpo').innerHTML;
    expect(corpo).toContain('Pagamento de assinatura aprovado');
    expect(corpo).toContain('Gerenciar assinatura');
    expect(corpo).toContain(api.KIWIFY_AJUDA_CANCELAR_URL);
    expect(corpo).toContain(api.KIWIFY_REEMBOLSO_URL);
    expect(corpo).toContain('Pedir cancelamento ao suporte');
    expect(corpo).toContain('dados ficam guardados');
    // Botão principal abre o e-mail do cliente buscando a mensagem da
    // Kiwify (não o dashboard dela), em nova aba.
    expect(api.KIWIFY_EMAIL_BUSCA_GMAIL_URL)
      .toMatch(/^https:\/\/mail\.google\.com\/mail\/u\/0\/#search\//);
    expect(decodeURIComponent(api.KIWIFY_EMAIL_BUSCA_GMAIL_URL))
      .toContain('from:kiwify "Pagamento de assinatura aprovado"');
    expect(corpo).toContain('Abrir meu e-mail para cancelar');
    expect(corpo).toContain(`href="${api.KIWIFY_EMAIL_BUSCA_GMAIL_URL}" target="_blank" rel="noopener"`);
    expect(corpo).not.toContain('dashboard.kiwify.com.br');
    // Apoio para quem não usa Gmail.
    expect(corpo).toContain('Não usa Gmail?');
    expect(corpo).toContain('spam/promoções');
  });
});

describe('oferta de retenção por motivo', () => {
  it('preço no Pro oferece descer para Start; não-uso não promete pausa automática', () => {
    document.body.innerHTML = '<div id="cancel-oferta" style="display:none"></div>';
    const db = { plano: 'pro', billingState: 'ativo', planoVencimento: AGORA + DIA };
    const { mostrarOfertaRetencao } = carregar({ db });
    mostrarOfertaRetencao('preco');
    let html = document.getElementById('cancel-oferta').innerHTML;
    expect(html).toContain('Descer para Start');
    expect(html).toContain('R$ 69,90/mês');
    mostrarOfertaRetencao('nao_uso');
    html = document.getElementById('cancel-oferta').innerHTML;
    expect(html).toContain('não há pausa automática');
    expect(html).toContain('Falar com o suporte');
  });
});

describe('fiação na página e no modal', () => {
  it('admin.html tem status, detalhe e ações; modal tem motivos e continuar', () => {
    const admin = read('public/pages/admin.html');
    for (const trecho of ['id="billing-status-text"', 'id="billing-status-detail"',
      'id="billing-actions"', 'Gerenciar / cancelar pelo suporte']) {
      expect(admin).toContain(trecho);
    }
    const modal = read('public/modals/modal-cancelar-assinatura.html');
    for (const trecho of ['name="cancel-motivo"', 'value="preco"', 'value="nao_uso"',
      'value="falta_recurso"', 'value="outro"', 'id="cancel-texto"',
      'continuarCancelamentoAssinatura()', "closeModal('modal-cancelar-assinatura')"]) {
      expect(modal).toContain(trecho);
    }
  });

  it('motivo é escrita alvo fora do persistDB e rules não abrem leitura pública', () => {
    expect(dataSrc).toContain("'cancelamentoMotivo'");
    const rules = read('database.rules.json');
    expect(rules).not.toContain('"cancelamentoMotivo"');
  });
});
