// tests/medicao-sem-botao-adicionar.test.js
// Ajuste logico (Tony, 23/12/2026, leitura corrigida): e valido o orcamento
// passar direto para a medicao zerada na lista. O que sai e o botao
// "adicionar medicao" da pagina Medicoes: toda medicao nasce de um
// servico/orcamento, medicao nova solta nao faz sentido. Fluxo: clicar no
// item da lista abre editar/adicionar as medicoes feitas naquele servico.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildMedicaoResumo, fmt, safeSetInner, parseMoney } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');

const baseDb = () => ({
  config: {},
  obras: [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento' }],
  orcamento: [{
    obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson',
    unid: 'vb', qtd: 1, vunit: 10000, vtotal: 10000, id: 'svc-a'
  }],
  medicao: [], financeiro: [], presenca: [], almocos: [], compras: [],
  tarefas: [], trabalhadores: []
});

function preparar(db) {
  document.body.innerHTML = read('public/pages/medicao.html') + read('public/modals/modal-medicao.html');
  globalThis.DB = db;
  window.autoBindTableLabels = () => {};
  if (window.Element) window.Element.prototype.scrollIntoView = () => {};
  const inicio = appSrc.indexOf('function medicaoEsc(v) {');
  const fim = appSrc.indexOf('window.closeMedicaoHistorico = closeMedicaoHistorico;')
    + 'window.closeMedicaoHistorico = closeMedicaoHistorico;'.length;
  const stubs = {
    openModal: vi.fn(async () => {}),
    populateMedicaoServicos: vi.fn(() => {
      const sel = document.getElementById('md-orc-servico');
      if (sel) sel.innerHTML = '<option value="">selecione</option><option value="svc-a">Estrutura</option>';
    }),
    populateMedicaoDatalists: vi.fn(() => {}),
    onMedicaoServicoChange: vi.fn(() => {})
  };
  const fabrica = new Function(
    'window', 'DB', 'fmt', 'safeSetInner', 'parseMoney',
    'openModal', 'populateMedicaoServicos', 'populateMedicaoDatalists', 'onMedicaoServicoChange',
    appSrc.slice(inicio, fim)
      + '\nreturn { renderMedicao, openMedicaoHistorico, openNovaMedicaoServico, medicaoServicoClick };'
  );
  const api = fabrica(window, db, fmt, safeSetInner, parseMoney,
    stubs.openModal, stubs.populateMedicaoServicos,
    stubs.populateMedicaoDatalists, stubs.onMedicaoServicoChange);
  return { ...api, stubs, tbody: () => document.getElementById('med-tbody').innerHTML };
}

beforeEach(() => { window._medView = undefined; });

describe('página Medições sem botão de adicionar', () => {
  it('não há Nova Medição nem abertura solta do modal na página', () => {
    const pagina = read('public/pages/medicao.html');
    expect(pagina).not.toContain('Nova Medição');
    expect(pagina).not.toContain("openModal('modal-medicao')");
  });

  it('orçamento passa direto para a medição zerada na lista (válido)', () => {
    const { renderMedicao, tbody } = preparar(baseDb());
    window._medView = 'canteiro';
    renderMedicao();
    const html = tbody();
    expect(html).toContain('Estrutura');
    expect(html).toContain('0.0%');
    expect(html).toContain('onclick="medicaoServicoClick(event, this.dataset.key)"');
    expect(html).toContain('data-key="svc-a"');
    const resumo = buildMedicaoResumo(baseDb(), 'OB1');
    expect(resumo.servicos[0]).toMatchObject({ temOrcamento: true, count: 0, qacum: 0 });
  });
});

describe('clicar no item edita/adiciona as medições feitas', () => {
  it('openNovaMedicaoServico abre o modal já no serviço da obra filtrada', async () => {
    const { renderMedicao, openNovaMedicaoServico, stubs } = preparar(baseDb());
    renderMedicao();
    const obraEl = document.getElementById('md-obra');
    obraEl.innerHTML = '<option value="OB1">OB1</option>';
    document.getElementById('md-edit-idx').value = '3';
    await openNovaMedicaoServico('svc-a');
    expect(stubs.openModal).toHaveBeenCalledWith('modal-medicao');
    expect(document.getElementById('md-edit-idx').value).toBe('-1');
    expect(obraEl.value).toBe('OB1');
    expect(document.getElementById('md-orc-servico').value).toBe('svc-a');
    expect(stubs.onMedicaoServicoChange).toHaveBeenCalled();
  });

  it('clique na linha abre; clique em botão da linha não duplica', async () => {
    const { renderMedicao, medicaoServicoClick, stubs } = preparar(baseDb());
    window._medView = 'canteiro';
    renderMedicao();
    medicaoServicoClick({ target: document.querySelector('#med-tbody td') }, 'svc-a');
    await Promise.resolve();
    expect(stubs.openModal).toHaveBeenCalledTimes(1);
    medicaoServicoClick({ target: document.querySelector('#med-tbody button') }, 'svc-a');
    await Promise.resolve();
    expect(stubs.openModal).toHaveBeenCalledTimes(1);
  });

  it('histórico do item oferece adicionar medição e editar as existentes', () => {
    const db = baseDb();
    db.medicao = [{
      obra: 'OB1', etapa: 'Fundação', servico: 'Estrutura', serviceId: 'svc-a',
      equipe: 'Edmilson', semana: '2026-12-20', qreal: 0.3, vunit: 10000,
      vtotal: 3000, aprovacao: 'Aprovada', pgtoStatus: 'Pendente'
    }];
    const { renderMedicao, openMedicaoHistorico } = preparar(db);
    renderMedicao();
    openMedicaoHistorico('svc-a');
    const html = document.getElementById('med-historico').innerHTML;
    expect(html).toContain('Adicionar medição');
    expect(html).toContain('editMedicao(0)');
  });
});

describe('medição nova solta fechada nos outros caminhos', () => {
  it('modal não oferece serviço avulso e saveMedicao exige serviço na criação', () => {
    expect(appSrc).not.toContain('Serviço avulso (sem vínculo)');
    const inicio = appSrc.indexOf('async function saveMedicao() {');
    const fim = appSrc.indexOf('async function editMedicao(');
    const fn = appSrc.slice(inicio, fim);
    expect(fn).toContain('Medição nova nasce de um serviço do orçamento');
    // regras intactas: aprovação do admin e compensação de adiantamento
    expect(fn).toContain("desviarParaAprovacao('medicao_fechamento'");
    expect(fn).toContain('aplicarCompensacaoMedicao');
  });

  it('servidor: aprovação criando medição sem serviço não aplica', async () => {
    const aprovacoes = (await import('../functions/aprovacoes.js')).default;
    const { criarFakeDB, baseTenant, aprovacaoBase } = await import('./helpers/fake-db.js');
    const inicial = baseTenant();
    inicial.tenants.t1.aprovacoes = {
      AP1: aprovacaoBase({
        tipo: 'medicao_fechamento',
        payload: { criar: true, item: { obra: 'obra-a', servico: 'Solta', qreal: 1, vunit: 100 } }
      })
    };
    const db = criarFakeDB(inicial);
    const res = await aprovacoes.aplicarAprovacaoPorId(db, 't1', 'AP1', Date.UTC(2026, 10, 4, 12));
    expect(res).toMatchObject({ aplicado: false, motivo: 'medicao_sem_servico' });
  });

  it('filtro por empreiteiro continua achando a zerada do orçamento', () => {
    const resumo = buildMedicaoResumo(baseDb(), 'OB1', { empreiteiro: 'edmil' });
    expect(resumo.servicos.map(s => s.desc)).toEqual(['Estrutura']);
  });
});
