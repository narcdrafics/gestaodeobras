// Feedback de quem submete para aprovação (pedido do Tony, 24/12/2026):
// confirmação imediata, selo pendente, sem duplicidade, erro visível e
// resultado para o solicitante — nos 9 tipos, não só na medição.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import aprovacoesServidor from '../functions/aprovacoes.js';
import trabalhadorBot from '../functions/whatsapp/trabalhador.js';
import financeiroBot from '../functions/whatsapp/financeiro.js';
import { criarFakeDB, baseTenant, aprovacaoBase } from './helpers/fake-db.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const uiSrc = read('public/js/aprovacoes_ui.js');
const appSrc = read('public/js/app_core.js');
const estoqueSrc = read('public/js/estoque.module.js');

function carregarUi({ falharSet = false } = {}) {
  const toasts = [];
  const gravados = [];
  let seq = 0;
  const sandbox = {
    console,
    setTimeout,
    CustomEvent: class { constructor(nome) { this.type = nome; } },
    sessionStorage: {
      getItem: () => JSON.stringify({
        uid: 'uid-enc', tenantId: 't1', role: 'encarregado',
        name: 'Encarregado', email: 'enc@obra.com'
      }),
      setItem: () => {}
    },
    document: {
      readyState: 'complete',
      getElementById: () => null,
      querySelector: () => null,
      addEventListener: () => {}
    },
    firebase: {
      auth: () => ({ currentUser: { uid: 'uid-enc', getIdToken: async () => 'tok' } }),
      database: () => ({
        ref: () => ({
          push: () => {
            const key = `AP${++seq}`;
            return {
              key,
              set: async (registro) => {
                if (falharSet) throw new Error('PERMISSION_DENIED');
                gravados.push(registro);
              }
            };
          },
          on: () => {}, off: () => {}
        })
      })
    },
    DB: { aprovacoes: {}, usuarios: [], config: {} },
    toast: (msg, tipo, duracao) => toasts.push({ msg, tipo, duracao }),
    renderMedicao: vi.fn()
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.window.dispatchEvent = () => {};
  vm.createContext(sandbox);
  vm.runInContext(uiSrc, sandbox);
  return { sandbox, toasts, gravados };
}

describe('feedback da solicitação — confirmação imediata nos 9 tipos', () => {
  it('todo tipo confirma na tela e nasce pendente visível no cache', async () => {
    const { sandbox, toasts, gravados } = carregarUi();
    const casos = [
      ['movimentacao_estoque', { movimentacao: { codMat: 'ES1', obra: 'OB001', tipo: 'Saída', qtd: 2 } }],
      ['trabalhador_add', { trabalhador: { cod: 'TR9', nome: 'Maria', obras: 'OB001' } }],
      ['trabalhador_remove', { cod: 'TR1' }],
      ['financeiro_lancamento', { indice: 1, lancamento: { desc: 'Aditivo', obra: 'OB001' } }],
      ['financeiro_status', { indice: 2, status: 'Pago', valpago: 100 }],
      ['orcamento_fechamento', { indice: 3, item: { obra: 'OB001', desc: 'Parede' } }],
      ['compra_criacao', { compra: { id: 'CP-1', obra: 'OB001', mat: 'Cimento', qtd: 10 } }],
      ['medicao_fechamento', { indice: 4, item: { obra: 'OB001', servico: 'Parede', qreal: 5 } }],
      ['medicao_correcao', { indice: 5, obra: 'OB001', antes: {}, depois: {}, motivo: 'qtd' }]
    ];
    for (const [tipo, payload] of casos) {
      const id = await sandbox.window.solicitarAprovacao(tipo, payload, `Teste ${tipo}`);
      expect(id, tipo).toBeTruthy();
    }
    expect(gravados).toHaveLength(9);
    expect(gravados.every(r => r.status === 'pendente')).toBe(true);
    expect(toasts).toHaveLength(9);
    for (const t of toasts) {
      expect(t.tipo).toBe('success');
      expect(t.msg).toContain('enviada para aprovação do administrador');
      expect(t.msg).toContain('Aguardando aprovação');
    }
    // Estado pendente visível sem esperar o listener: cache local atualizado.
    expect(Object.keys(sandbox.DB.aprovacoes)).toHaveLength(9);
    expect(sandbox.renderMedicao).toHaveBeenCalled();
  });

  it('mesma alteração pendente não entra de novo, mesmo com valor diferente', async () => {
    const { sandbox, toasts, gravados } = carregarUi();
    const primeiro = await sandbox.window.solicitarAprovacao(
      'medicao_correcao',
      { indice: 7, obra: 'OB001', antes: { qreal: 1 }, depois: { qreal: 2 }, motivo: 'a' },
      'Correção de medição — Parede'
    );
    const segundo = await sandbox.window.solicitarAprovacao(
      'medicao_fechamento',
      { indice: 7, item: { obra: 'OB001', servico: 'Parede', qreal: 9 } },
      'Medição — Parede'
    );
    expect(segundo).toBe(primeiro);
    expect(gravados).toHaveLength(1);
    expect(toasts.at(-1).tipo).toBe('warning');
    expect(toasts.at(-1).msg).toContain('Já existe uma solicitação aguardando aprovação');
    expect(toasts.at(-1).msg).toContain('Não foi enviada de novo');
  });

  it('erro ao enviar avisa na tela e o desvio não cai na gravação direta', async () => {
    const { sandbox, toasts, gravados } = carregarUi({ falharSet: true });
    const resultado = await sandbox.window.desviarParaAprovacao(
      'medicao_fechamento',
      { indice: 1, item: { obra: 'OB001', servico: 'Parede', qreal: 5 } },
      'Medição — Parede'
    );
    // 'erro' é o sinal para o chamador manter o modal e NÃO gravar direto.
    expect(resultado).toBe('erro');
    expect(gravados).toHaveLength(0);
    expect(toasts.at(-1).tipo).toBe('error');
    expect(toasts.at(-1).msg).toContain('Não foi possível enviar');
    expect(toasts.at(-1).msg).toContain('Nada foi gravado');
  });

  it('resultado aparece para quem enviou: aprovada e recusada com motivo', () => {
    const { sandbox, toasts } = carregarUi();
    const base = {
      status: 'pendente', solicitadoPor: 'uid-enc', tipo: 'medicao_correcao',
      descricao: 'Correção de medição — Parede', payload: { obra: 'OB001' }
    };
    sandbox.window.avisarResultadoSolicitacoes(
      { AP1: base, AP2: { ...base, descricao: 'Medição — Laje' } },
      {
        AP1: { ...base, status: 'aprovado' },
        AP2: { ...base, descricao: 'Medição — Laje', status: 'rejeitado', motivo: 'Quantidade não confere' }
      }
    );
    expect(toasts.map(t => t.msg)).toEqual([
      expect.stringContaining('Solicitação aprovada: Correção de medição — Parede'),
      expect.stringContaining('Solicitação recusada: Medição — Laje. Motivo: Quantidade não confere')
    ]);
  });
});

describe('feedback da solicitação — medição na tela', () => {
  it('selo Aguardando aprovação na linha do serviço e no histórico', () => {
    expect(appSrc).toContain('function medicaoSolicitacoesPendentes(obra)');
    expect(appSrc).toContain("ap.tipo !== 'medicao_correcao' && ap.tipo !== 'medicao_fechamento'");
    expect(appSrc).toContain('>Aguardando aprovação</span>');
    expect(appSrc).toContain('solicitação(ões) de medição aguardando aprovação do administrador');
  });

  it('medição zerada de não-admin também vai para aprovação, sem sumir', () => {
    const save = appSrc.slice(appSrc.indexOf('async function saveMedicao('),
      appSrc.indexOf('async function editMedicao('));
    expect(save).toContain("desviarParaAprovacao('medicao_fechamento'");
    expect(save).not.toContain('Number(data.vtotal) > 0 || Number(data.vunit) > 0');
    expect(save).toContain('if (desviado === true)');
    expect(save).toContain('renderMedicao()');
  });

  it('nenhum chamador fecha o modal nem grava direto quando o envio falha', () => {
    for (const modal of ['modal-entrada-estoque', 'modal-trabalhador', 'modal-compra',
      'modal-financeiro', 'modal-orcamento']) {
      expect(appSrc).toContain(`if (desviado === true) fecharModalSalvo('${modal}')`);
    }
    expect(appSrc).toContain("if (desviado === true) {\n        fecharModalSalvo('modal-medicao')");
    expect(estoqueSrc).toContain('if (desviado === true) fecharModalMovimentacaoSalvo()');
    expect(uiSrc).toContain("return id ? true : 'erro';");
  });

  it('lista marca a própria solicitação e o sino conta as próprias pendentes', () => {
    expect(uiSrc).toContain('Sua solicitação · Aguardando aprovação');
    expect(uiSrc).toContain('ap.solicitadoPor === uid()');
  });
});

describe('feedback da solicitação — servidor e bot', () => {
  it('recusa notifica o solicitante no sino, sem aplicar nada', async () => {
    const ap = aprovacaoBase({ status: 'pendente', descricao: 'Correção de medição — Parede' });
    const inicial = baseTenant();
    inicial.tenants.t1.aprovacoes = { AP1: ap };
    const db = criarFakeDB(inicial);
    const res = await aprovacoesServidor.aoEscreverAprovacao(
      db, 't1', 'AP1',
      { ...ap, status: 'rejeitado', motivo: 'Quantidade não confere' },
      ap, Date.UTC(2026, 10, 4, 12)
    );
    expect(res).toMatchObject({ ignorado: true, notificado: true });
    const [notificacao] = Object.values(db.ler('notificacoes/t1/uid-enc'));
    expect(notificacao).toMatchObject({ tipo: 'aprovacao_decidida', titulo: 'Solicitação recusada' });
    expect(notificacao.mensagem).toContain('Quantidade não confere');
    expect(db.ler('tenants/t1/estoque/0/entrada')).toBe(100);
  });

  it('bot confirma o envio para aprovação (trabalhador e financeiro)', () => {
    expect(trabalhadorBot.montarMensagemSolicitacaoTrabalhador(
      { nome: 'Maria', cod: 'TR9' }, 'Obra A'
    )).toContain('Solicitação enviada para aprovação');
    expect(financeiroBot.montarMensagemSolicitacaoFinanceiro(
      { tipoLancamento: 'Adiantamento', valor: 500, obra: 'OB001', data: '2026-12-24' }
    )).toContain('Solicitação enviada para aprovação');
  });
});
