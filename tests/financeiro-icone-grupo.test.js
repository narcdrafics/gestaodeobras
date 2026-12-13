// Regressão 13/12/2026: cabeçalho de grupo do Financeiro mostrava a
// ligatura do ícone como texto ("engineering Mão de obra 45") porque o
// rótulo por tipo era montado sem o span material-symbols-outlined.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

import '../public/js/utils.module.js?financeiro-icone-grupo';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('public/pages/financeiro.html');
const appSrc = read('public/js/app_core.js');

const inicio = appSrc.indexOf('// ==================== FINANCEIRO ====================');
const fim = appSrc.indexOf('// ==================== ORÇAMENTO ====================');
const hoje = new Date();
const data = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-15`;

function lancamento(tipo, desc) {
  return {
    data, obra: 'OB1', tipo, desc,
    forn: 'Fornecedor', real: 100, prev: 100, status: 'Pendente'
  };
}

function carregarModulo() {
  return new Function(appSrc.slice(inicio, fim) + '\nreturn { renderFinanceiro, setFinGroup };')();
}

beforeEach(() => {
  globalThis.DB = {
    obras: [{ cod: 'OB1', nome: 'Obra Beta' }],
    financeiro: [
      lancamento('Mão de obra', 'Diárias da semana'),
      lancamento('Empreiteiro', 'Medição do empreiteiro'),
      lancamento('Almoço', 'Almoços da equipe'),
      lancamento('Material', 'Cimento'),
      lancamento('Desconto', 'Desconto concedido')
    ],
    presenca: [],
    medicao: [],
    almocos: []
  };
  globalThis.toast = vi.fn();
  document.body.innerHTML = html;
});

describe('FINANCEIRO — ícone do cabeçalho de grupo', () => {
  it('agrupado por tipo: ícone dentro do span material-symbols em todas as categorias', () => {
    const { renderFinanceiro } = carregarModulo();
    renderFinanceiro();

    const grupos = [...document.querySelectorAll('#fin-tbody .fin-group-row .fin-group-label')]
      .map(el => el.innerHTML);
    expect(grupos.length).toBe(5);

    for (const [icone, rotulo] of [
      ['engineering', 'Mão de obra'],
      ['handyman', 'Empreiteiros'],
      ['restaurant', 'Almoços'],
      ['build', 'Material'],
      ['push_pin', 'Outros']
    ]) {
      const cabecalho = grupos.find(g => g.includes(rotulo));
      expect(cabecalho, rotulo).toBeTruthy();
      expect(cabecalho).toContain(
        `<span class="material-symbols-outlined md-16" style="vertical-align:middle;">${icone}</span> ${rotulo}`
      );
      // A ligatura não pode vazar como texto solto antes do rótulo.
      expect(cabecalho).not.toContain(`>${icone} ${rotulo}`);
    }
  });

  it('agrupado por obra: ícone construction continua no span, com o nome da obra', () => {
    const { renderFinanceiro, setFinGroup } = carregarModulo();
    renderFinanceiro();
    setFinGroup('obra');

    const grupos = [...document.querySelectorAll('#fin-tbody .fin-group-row .fin-group-label')]
      .map(el => el.innerHTML);
    expect(grupos.length).toBe(1);
    expect(grupos[0]).toContain(
      '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">construction</span> Obra Beta'
    );
  });
});
