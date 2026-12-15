// Categorias finais do Financeiro (decisão do Tony, 14/12/2026):
// Diaristas, CLT, Empreiteiros, Adiantamentos, Almoços, Material.
// "Mão de obra" saiu separando diarista (custo direto da obra) de CLT
// (custo mensal da empresa). Branch 1: só categorias/abas/KPIs — o
// fechamento mensal CLT vem na branch seguinte; lançamento manual de
// salário já cai em CLT e presença continua diária em Diaristas.
// Dado legado ("Mão de obra"/"Mão de obra própria") não é reescrito:
// categorizeFinanceType mapeia na leitura.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  FIN_CATEGORIES, categorizeFinanceType, financeCategoryLabel,
  buildFinanceEntries
} from './utils_wrapper.js';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}
import '../public/js/utils.module.js?financeiro-categorias';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('categorias do Financeiro: Diaristas e CLT no lugar de Mão de obra', () => {
  it('ordem e rótulos finais (Outros continua só como resíduo)', () => {
    expect(FIN_CATEGORIES.map(c => c.label)).toEqual([
      'Diaristas', 'CLT', 'Empreiteiros', 'Adiantamentos', 'Almoços', 'Material', 'Outros'
    ]);
    expect(FIN_CATEGORIES.map(c => c.key)).toEqual([
      'diaristas', 'clt', 'empreiteiro', 'adiantamento', 'almoco', 'material', 'outros'
    ]);
    expect(financeCategoryLabel('diaristas')).toBe('Diaristas');
    expect(financeCategoryLabel('clt')).toBe('CLT');
  });

  it('tipo novo e legado caem na categoria certa', () => {
    for (const tipo of ['Diarista', 'Diaristas', 'Diária', 'Mão de obra', 'Mão de obra própria']) {
      expect(categorizeFinanceType(tipo), tipo).toBe('diaristas');
    }
    for (const tipo of ['CLT', 'Salário', 'Folha de pagamento', 'Encargos', 'FGTS', 'Vale-transporte']) {
      expect(categorizeFinanceType(tipo), tipo).toBe('clt');
    }
    // Adiantamento continua vencendo qualquer menção (caixa, não custo).
    expect(categorizeFinanceType('Adiantamento CLT')).toBe('adiantamento');
    expect(categorizeFinanceType('Empreiteiro')).toBe('empreiteiro');
    expect(categorizeFinanceType('Material')).toBe('material');
    expect(categorizeFinanceType('Almoço')).toBe('almoco');
  });

  it('presença é Diaristas com a regra atual (diária cheia + extra 1,5x; meio período metade)', () => {
    const presenca = [
      { data: '2026-12-10', obra: 'OB1', nome: 'João', trab: 'TR1', presenca: 'Presente', hnorm: 8, hextra: 2, diaria: 200, total: 275, pgtoStatus: 'Pendente' },
      { data: '2026-12-11', obra: 'OB1', nome: 'João', trab: 'TR1', presenca: 'Meio período', hnorm: 4, hextra: 0, diaria: 200, total: 100, pgtoStatus: 'Pendente' }
    ];
    const { all, byCategory, kpis } = buildFinanceEntries([], presenca, [], [], { ano: 2026, mes: 12 });
    expect(all.every(e => e.categoria === 'diaristas')).toBe(true);
    expect(byCategory.diaristas).toMatchObject({ total: 375, count: 2 });
    expect(byCategory.clt.count).toBe(0);
    expect(kpis.total).toBe(375);
  });

  it('lançamento manual de salário cai em CLT sem dobrar com diarista', () => {
    const fin = [
      { data: '2026-12-05', obra: 'Geral', tipo: 'CLT', desc: 'Salário dezembro', forn: 'Maria', real: 2000, prev: 2000, status: 'Pendente' },
      { data: '2026-12-05', obra: 'OB1', tipo: 'Mão de obra própria', desc: 'Diárias legadas', forn: 'João', real: 500, prev: 500, status: 'Pago' }
    ];
    const { byCategory, kpis } = buildFinanceEntries(fin, [], [], [], { ano: 2026, mes: 12 });
    expect(byCategory.clt).toMatchObject({ total: 2000, aPagar: 2000, count: 1 });
    expect(byCategory.diaristas).toMatchObject({ total: 500, pago: 500, count: 1 });
    expect(kpis.total).toBe(2500);
  });

  it('orçamento: legado sem empreiteiro é Diaristas; com empreiteiro continua Empreiteiros', () => {
    expect(window.categorizeBudgetItem({ tipo: 'Mão de obra' })).toBe('diaristas');
    expect(window.categorizeBudgetItem({ tipo: 'Diaristas' })).toBe('diaristas');
    expect(window.categorizeBudgetItem({ tipo: 'Mão de obra', empreiteiro: 'Walter' })).toBe('empreiteiro');
    expect(window.categorizeBudgetItem({ tipo: 'Diaristas', empreiteiro: 'Walter' })).toBe('empreiteiro');
  });

  it('modais oferecem os tipos novos e não oferecem mais Mão de obra', () => {
    const modalFin = read('public/modals/modal-financeiro.html');
    expect(modalFin).toContain('<option>Diarista</option>');
    expect(modalFin).toContain('<option>CLT</option>');
    expect(modalFin).not.toContain('Mão de obra');
    const modalOc = read('public/modals/modal-orcamento.html');
    expect(modalOc).toContain('<option>Diaristas</option>');
    expect(modalOc).not.toContain('Mão de obra');
  });
});

describe('abas e KPIs do Financeiro na ordem final', () => {
  const html = read('public/pages/financeiro.html');
  const appSrc = read('public/js/app_core.js');
  const inicio = appSrc.indexOf('// ==================== FINANCEIRO ====================');
  const fim = appSrc.indexOf('// ==================== ORÇAMENTO ====================');
  const hoje = new Date();
  const data = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-15`;
  const lancamento = (tipo, desc) => ({
    data, obra: 'OB1', tipo, desc, forn: 'Fornecedor', real: 100, prev: 100, status: 'Pendente'
  });

  beforeEach(() => {
    globalThis.DB = {
      obras: [{ cod: 'OB1', nome: 'Obra Beta' }],
      financeiro: [
        lancamento('Diarista', 'Diárias da semana'),
        lancamento('CLT', 'Salário do mês'),
        lancamento('Empreiteiro', 'Medição do empreiteiro'),
        lancamento('Adiantamento', 'Adiantamento ao empreiteiro'),
        lancamento('Almoço', 'Almoços da equipe'),
        lancamento('Material', 'Cimento')
      ],
      presenca: [], medicao: [], almocos: [], trabalhadores: [], orcamento: []
    };
    globalThis.toast = vi.fn();
    document.body.innerHTML = html;
  });

  it('abas: Todos, Diaristas, CLT, Empreiteiros, Adiantamentos, Almoços, Material', () => {
    const { renderFinanceiro } = new Function(
      appSrc.slice(inicio, fim) + '\nreturn { renderFinanceiro };')();
    renderFinanceiro();
    const abas = [...document.querySelectorAll('#fin-tabs .fin-tab')]
      .map(el => el.textContent.replace(/\d+/g, '').trim());
    expect(abas).toEqual([
      'list_altTodos', 'engineeringDiaristas', 'badgeCLT', 'handymanEmpreiteiros',
      'paymentsAdiantamentos', 'restaurantAlmoços', 'buildMaterial'
    ]);
    const kpis = document.getElementById('fin-kpis').textContent;
    expect(kpis).toContain('Diaristas');
    expect(kpis).toContain('CLT');
    expect(kpis).not.toContain('Mão de obra');
  });
});
