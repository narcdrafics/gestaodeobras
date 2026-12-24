// Tela "Analisar Solicitação" legível (print do Tony, 24/12/2026):
// nada de UID cru, JSON ou campo interno na frente de quem decide.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const uiSrc = read('public/js/aprovacoes_ui.js');
const modal = read('public/modals/modal-aprovacao.html');

let papelAtual = 'admin';
let uidAtual = 'uid-admin';
let solicitacaoAtual = null;

function montar(role = 'admin', uid = 'uid-admin') {
  papelAtual = role;
  uidAtual = uid;
  document.body.innerHTML = modal;
  sessionStorage.setItem('gestaoUser', JSON.stringify({
    tenantId: 't1', role, uid, email: 'admin@exemplo.com', name: 'Tony'
  }));
  globalThis.DB = {
    obras: [{ cod: 'OB001', nome: 'Casa Rio' }],
    usuarios: [{ email: 'walter@exemplo.com', name: 'Walter Silva', role: 'encarregado' }],
    trabalhadores: [{ cod: 'TR001', nome: 'José Pedreiro', funcao: 'Pedreiro', obra: 'OB001' }],
    financeiro: [{ desc: 'Material hidráulico', obra: 'OB001', real: 800, status: 'Pendente' }],
    config: {}
  };
  window.escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  window.openModal = async () => {};
  window.toast = () => {};
  globalThis.firebase = {
    auth: () => ({
      currentUser: {
        uid: uidAtual,
        getIdTokenResult: async () => ({ claims: { role: papelAtual } }),
        getIdToken: async () => 'token'
      }
    }),
    database: () => ({
      ref: (caminho) => ({
        on: () => {},
        off: () => {},
        once: async () => caminho.includes('/aprovacoes/')
          ? { exists: () => !!solicitacaoAtual, val: () => solicitacaoAtual }
          : { exists: () => true, val: () => ({ role: papelAtual }) }
      })
    })
  };
  // eslint-disable-next-line no-eval
  eval(uiSrc);
}

async function abrir(ap) {
  solicitacaoAtual = {
    status: 'pendente',
    solicitadoEm: Date.UTC(2026, 11, 23, 23, 57),
    expiraEm: Date.UTC(2027, 0, 7),
    ...ap
  };
  await window.abrirAprovacao('-P9_yrUXgM18rJlmYwYm');
  return {
    solicitante: document.getElementById('ap-solicitante').textContent,
    resumo: document.getElementById('ap-resumo').textContent,
    html: document.getElementById('ap-resumo').innerHTML
  };
}

const INTERNOS = ['orcKey', 'qacum', 'qant', 'qprev', 'qreal', 'pgtoStatus', 'photoUrl',
  'serviceId', 'codMat', 'pixkey', '{', '"equipe"'];

describe('analisar solicitação — medição do print', () => {
  beforeEach(() => montar());

  it('mostra serviço, obra pelo nome, quantidades rotuladas e valor em R$', async () => {
    const { solicitante, resumo } = await abrir({
      tipo: 'medicao_fechamento',
      descricao: 'Medição — Pisos e revestimentos nos banheiros (2026-12-23)',
      solicitadoPor: 'mZocaNlxyEgq9wLgVeNGUwDcAKh1',
      payload: {
        criar: true,
        item: {
          servico: 'Pisos e revestimentos nos banheiros', obra: 'OB001',
          etapa: 'Revestimentos', frente: 'Pisos e revestimentos', equipe: 'Walter',
          semana: '2026-12-23', unid: 'm²', qprev: 2, qant: 0, qreal: 2, qacum: 2,
          vunit: 150, vtotal: 300, pgtoStatus: 'Pendente', obs: '',
          orcKey: '698a95b5-020d-43af-a156-d4279a909d47', photoUrl: '',
          alteradoPor: 'Walter', alteradoPorRole: 'encarregado'
        }
      }
    });
    expect(solicitante).toBe('Walter (Encarregado)');
    expect(resumo).toContain('Casa Rio');
    expect(resumo).toContain('Quantidade prevista');
    expect(resumo).toContain('Quantidade realizada');
    expect(resumo).toContain('Quantidade acumulada');
    expect(resumo).toContain('2 m²');
    expect(resumo).toContain('R$');
    expect(resumo).toContain('300');
    expect(resumo).toContain('23/12/2026');
    for (const interno of [...INTERNOS, 'OB001', 'mZocaNlxyEgq9wLgVeNGUwDcAKh1',
      '698a95b5-020d-43af-a156-d4279a909d47']) {
      expect(resumo).not.toContain(interno);
      expect(solicitante).not.toContain(interno);
    }
  });

  it('solicitante sem resolução vira "Usuário", nunca UID; carimbo vence', async () => {
    const semCarimbo = await abrir({
      tipo: 'compra_criacao', solicitadoPor: 'uid-desconhecido-123',
      payload: { compra: { mat: 'Cimento', qtd: 10, unid: 'saco', obra: 'OB001' } }
    });
    expect(semCarimbo.solicitante).toBe('Usuário');

    const comCarimbo = await abrir({
      tipo: 'compra_criacao', solicitadoPor: 'uid-desconhecido-123',
      solicitadoPorNome: 'Maria', solicitadoPorPapel: 'engenheiro',
      payload: { compra: { mat: 'Cimento', qtd: 10, unid: 'saco', obra: 'OB001' } }
    });
    expect(comCarimbo.solicitante).toBe('Maria (Engenheiro)');
  });

  it('ID sai do destaque e vira referência discreta; botões intactos', () => {
    expect(modal).not.toContain('<span class="ap-label">ID</span>');
    expect(modal).toContain('class="ap-ref"');
    expect(modal).toContain('id="ap-id"');
    expect(modal).toContain('Motivo da rejeição');
    expect(modal).toContain("decidirAprovacao(document.getElementById('ap-id').textContent, 'aprovado')");
    expect(modal).toContain("decidirAprovacao(document.getElementById('ap-id').textContent, 'rejeitado')");
    expect(modal).not.toContain('<pre');
    expect(modal).not.toContain('Dados da solicitação');
  });

  it('criação carimba nome/e-mail/papel do solicitante (app e bot)', () => {
    expect(uiSrc).toContain('solicitadoPorNome:');
    expect(uiSrc).toContain('solicitadoPorPapel: papel()');
    for (const arq of ['functions/whatsapp/fluxo-trabalhador.js', 'functions/whatsapp/fluxo-financeiro.js']) {
      const src = read(arq);
      expect(src).toContain('solicitadoPorNome:');
      expect(src).toContain('solicitadoPorPapel:');
    }
  });
});

describe('analisar solicitação — demais tipos sem JSON nem campo interno', () => {
  beforeEach(() => montar());

  const casos = [
    ['movimentacao_estoque', {
      movimentacao: { tipo: 'Saída', mat: 'Cimento CP-II', codMat: 'MAT9', qtd: 5, obra: 'OB001', data: '2026-12-23', obs: 'Para a laje' }
    }, ['Saída', 'Cimento CP-II', 'Casa Rio', 'Para a laje']],
    ['trabalhador_add', {
      trabalhador: { nome: 'Ana Souza', funcao: 'Servente', obras: 'OB001', vinculo: 'Diarista', diaria: 120, admissao: '2026-12-20', pixkey: 'ana@pix' }
    }, ['Ana Souza', 'Servente', 'Casa Rio', 'Diarista']],
    ['trabalhador_remove', { cod: 'TR001' }, ['José Pedreiro', 'Pedreiro', 'Casa Rio']],
    ['financeiro_lancamento', {
      lancamento: { desc: 'Adiantamento', obra: 'OB001', tipo: 'Adiantamentos', destino: 'emp:Edmilson', real: 600, status: 'Pago', data: '2026-12-23' }
    }, ['Adiantamento', 'Casa Rio', 'Edmilson', '600']],
    ['financeiro_status', { indice: 0, status: 'Pago', valpago: 800 },
      ['Material hidráulico', 'Casa Rio', 'Novo status', 'Pago']],
    ['orcamento_fechamento', {
      criar: true,
      item: { desc: 'Alvenaria', obra: 'OB001', etapa: 'Estrutura', empreiteiro: 'Edmilson', qtd: 177, unid: 'm²', vunit: 30, vtotal: 5310 }
    }, ['Alvenaria', 'Casa Rio', 'Edmilson', '177 m²']],
    ['compra_criacao', {
      compra: { mat: 'Areia lavada', obra: 'OB001', etapa: 'Estrutura', qtd: 3, unid: 'm³', status: 'Pendente', obs: 'Urgente' }
    }, ['Areia lavada', 'Casa Rio', '3 m³', 'Urgente']],
    ['medicao_correcao', {
      obra: 'OB001', motivo: 'Quantidade conferida no local',
      antes: { servico: 'Alvenaria', etapa: 'Estrutura', semana: '2026-12-10', qreal: 71.25, pgtoStatus: 'Pago' },
      depois: { servico: 'Alvenaria', etapa: 'Estrutura', semana: '2026-12-11', qreal: 80, photos: ['https://exemplo/f.jpg'] }
    }, ['Alvenaria', 'Casa Rio', 'Quantidade conferida no local']]
  ];

  for (const [tipo, payload, esperados] of casos) {
    it(`${tipo} resume legível`, async () => {
      const { resumo, html } = await abrir({ tipo, solicitadoPor: 'uid-x', payload });
      for (const esperado of esperados) expect(resumo).toContain(esperado);
      for (const interno of [...INTERNOS, 'OB001', 'MAT9', 'TR001']) {
        expect(resumo).not.toContain(interno);
      }
      if (tipo === 'medicao_correcao') expect(html).toContain('<img');
    });
  }

  it('encarregado não vê fornecedor, Pix nem valores da compra', async () => {
    montar('encarregado', 'uid-enc');
    const { resumo } = await abrir({
      tipo: 'compra_criacao', solicitadoPor: 'uid-outro',
      payload: { compra: { mat: 'Cimento', qtd: 10, obra: 'OB001', forn: 'Loja X', pixkey: 'loja@pix', vunit: 40, vtotal: 400 } }
    });
    expect(resumo).toContain('Cimento');
    expect(resumo).not.toContain('Loja X');
    expect(resumo).not.toContain('loja@pix');
    expect(resumo).not.toContain('400');
  });
});
