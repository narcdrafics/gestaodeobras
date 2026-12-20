// tests/filtro-obra-campos-dependentes.test.js
// Tony, 20/12/2026: no lançamento financeiro avulso, selecionar a obra não
// filtrava a lista de funcionários. Varredura da mesma classe em todos os
// campos dependentes de obra.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const trecho = (inicio, fim) => appSrc.slice(appSrc.indexOf(inicio), appSrc.indexOf(fim, appSrc.indexOf(inicio)));

// Executa popularDestinoFinanceiro de verdade com DOM mínimo.
function destinoFinanceiro({ obra, atual = '', incluirValor } = {}) {
  const DB = {
    trabalhadores: [
      { cod: 'TR1', nome: 'Ana da Obra A', funcao: 'Pedreira', status: 'Ativo', obras: 'OB-A' },
      { cod: 'TR2', nome: 'Bruno da Obra B', funcao: 'Servente', status: 'Ativo', obras: 'OB-B' },
      { cod: 'TR3', nome: 'Caio Inativo', status: 'Inativo', obras: 'OB-A' },
      { cod: 'TR4', nome: 'Dora das Duas', status: 'Ativo', obras: 'OB-A, OB-B' }
    ],
    orcamento: [
      { obra: 'OB-A', empreiteiro: 'Empreiteira A' },
      { obra: 'OB-B', empreiteiro: 'Empreiteira B' }
    ]
  };
  const sel = {
    value: atual, _html: '',
    set innerHTML(v) { this._html = v; },
    get innerHTML() { return this._html; },
    get options() {
      return [...this._html.matchAll(/<option value="([^"]*)"/g)].map(m => ({ value: m[1] }));
    }
  };
  const els = { 'fn-destino': sel, 'fn-obra': { value: obra } };
  const bloco = trecho('function normNome(', 'window.popularDestinoFinanceiro');
  const factory = new Function('document', 'DB', 'window', 'trabalhadoresDaObraTela', 'trabNoEscopoAtual', `
    ${bloco}
    return popularDestinoFinanceiro;
  `);
  const popular = factory(
    { getElementById: (id) => els[id] || null },
    DB,
    { escHtml: (v) => String(v), trabNaObra: (t, o) => String(t.obras || '').split(',').map(x => x.trim()).includes(o) },
    (codigo) => codigo
      ? DB.trabalhadores.filter(t => String(t.obras || '').split(',').map(x => x.trim()).includes(codigo))
      : DB.trabalhadores,
    () => true
  );
  popular(incluirValor);
  return sel;
}

describe('financeiro avulso — destino filtrado pela obra', () => {
  it('obra A lista só trabalhadores e empreiteiros da obra A', () => {
    const sel = destinoFinanceiro({ obra: 'OB-A' });
    expect(sel.innerHTML).toContain('Ana da Obra A');
    expect(sel.innerHTML).toContain('Dora das Duas');
    expect(sel.innerHTML).toContain('Empreiteira A');
    expect(sel.innerHTML).not.toContain('Bruno da Obra B');
    expect(sel.innerHTML).not.toContain('Empreiteira B');
    expect(sel.innerHTML).not.toContain('Caio Inativo');
  });

  it('trocar para a obra B limpa seleção que era da obra A', () => {
    const sel = destinoFinanceiro({ obra: 'OB-B', atual: 'trab:TR1' });
    expect(sel.value).toBe('');
    expect(sel.innerHTML).toContain('Bruno da Obra B');
    expect(sel.innerHTML).not.toContain('Ana da Obra A');
  });

  it('seleção válida na obra nova é preservada', () => {
    const sel = destinoFinanceiro({ obra: 'OB-B', atual: 'trab:TR4' });
    expect(sel.value).toBe('trab:TR4');
  });

  it('edição legada mantém destino fora da obra como vínculo atual', () => {
    const sel = destinoFinanceiro({ obra: 'OB-A', incluirValor: 'trab:TR2' });
    expect(sel.innerHTML).toContain('Bruno da Obra B (vínculo atual)');
  });

  it('modal dispara a filtragem ao trocar a obra', () => {
    const modal = read('public/modals/modal-financeiro.html');
    expect(modal).toContain('id="fn-obra" onchange="onFinObraChange()"');
    expect(modal).toContain('id="fn-etapas-list"');
    const handler = trecho('function onFinObraChange(', 'function popularEtapasFinanceiro(');
    expect(handler).toContain('popularDestinoFinanceiro()');
    expect(handler).toContain('popularEtapasFinanceiro()');
  });
});

describe('varredura — demais campos dependentes de obra', () => {
  it('filtro de responsáveis das tarefas segue a obra filtrada', () => {
    expect(appSrc).toContain('(!obraFilter || t.obra === obraFilter)');
  });

  it('etapas do filtro de medição sem obra listam todas', () => {
    const fn = trecho('function populateMedicaoFiltroEtapas(', 'function setMedicaoView(');
    expect(fn).toContain("obra ? medicaoBudgetLines(obra) : (DB.orcamento || [])");
    expect(fn).toContain('(!obra || m.obra === obra)');
  });

  it('etapas de orçamento/compra e responsável da tarefa recarregam com a obra', () => {
    expect(read('public/modals/modal-orcamento.html')).toContain('onchange="popularEtapasOrcamento()"');
    expect(read('public/modals/modal-compra.html')).toContain('onchange="popularEtapasCompra()"');
    expect(read('public/modals/modal-compra.html')).toContain('id="cp-etapas-list"');
    expect(read('public/modals/modal-tarefa.html')).toContain('onchange="popularResponsaveisTarefa()"');
    expect(read('public/modals/modal-tarefa.html')).toContain('id="tf-resp-list"');
    for (const nome of ['popularEtapasOrcamento', 'popularEtapasCompra']) {
      const fn = trecho(`function ${nome}(`, `window.${nome}`);
      expect(fn).toContain('(!obra || o.obra === obra)');
    }
    const resp = trecho('function popularResponsaveisTarefa(', 'window.popularResponsaveisTarefa');
    expect(resp).toContain('trabalhadoresDaObraTela(obra)');
    expect(resp).toContain('window.trabNaObra(t, obra)');
  });

  it('material da movimentação legada é filtrado pela obra de origem', () => {
    expect(read('public/modals/modal-movest.html')).toContain('onchange="popularMateriaisMovEstoque()"');
    const fn = trecho('function popularMateriaisMovEstoque(', 'window.popularMateriaisMovEstoque');
    expect(fn).toContain('(!obra || e.obra === obra)');
    expect(fn).toContain('Nenhum material nesta obra');
    // Edição mantém o item gravado mesmo se legado de outra obra.
    expect(appSrc).toContain('popularMateriaisMovEstoque(m.codMat)');
  });

  it('campos que já filtravam continuam com handler de obra', () => {
    expect(read('public/modals/modal-presenca.html')).toContain('onchange="filterTrabByObra()"');
    expect(read('public/modals/modal-medicao.html')).toContain('onchange="onMedicaoObraChange()"');
    expect(read('public/modals/modal-almoco.html')).toContain('onchange="toggleAlmocoModo()"');
  });
});
