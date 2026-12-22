// Filtro por nome do empreiteiro nas Medicoes (pedido do Tony, 22/12/2026).
// Busca parcial, sem diferenciar maiusculas/acentos, combinando com os
// filtros existentes (etapa, aprovacao, periodo). O nome pode vir do
// orcamento (empreiteiro do servico) ou da equipe gravada na medicao.
// Servicos, medicoes e KPIs (totais) saem da mesma lista filtrada.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildMedicaoResumo } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function baseDB() {
  return {
    obras: [{ cod: 'OB1', nome: 'Residencial Alfa' }],
    orcamento: [
      { obra: 'OB1', etapa: 'Revestimentos', desc: 'Revestimento casa 5', unid: 'm2', qtd: 177, vunit: 30, vtotal: 5310, empreiteiro: 'Edmilson Sousa Costa' },
      { obra: 'OB1', etapa: 'Alvenaria', desc: 'Parede', unid: 'm2', qtd: 50, vunit: 20, vtotal: 1000, empreiteiro: 'José Ávila' },
      { obra: 'OB1', etapa: 'Estrutura', desc: 'Laje', unid: 'm2', qtd: 100, vunit: 50, vtotal: 5000 }
    ],
    medicao: [
      { semana: '2026-12-10', obra: 'OB1', etapa: 'Revestimentos', servico: 'Revestimento casa 5', qreal: 71.25, vunit: 30, vtotal: 2137.5, aprovacao: 'Aprovada', equipe: 'Edmilson Sousa Costa' },
      { semana: '2026-12-11', obra: 'OB1', etapa: 'Alvenaria', servico: 'Parede', qreal: 10, vunit: 20, vtotal: 200, aprovacao: 'Pendente', equipe: 'Equipe do Zé' },
      { semana: '2026-12-12', obra: 'OB1', etapa: 'Estrutura', servico: 'Laje', qreal: 30, vunit: 50, vtotal: 1500, aprovacao: 'Aprovada', equipe: 'Raimundo Nonato' }
    ],
    financeiro: [], presenca: [], almocos: [], tarefas: [], compras: []
  };
}

describe('buildMedicaoResumo — filtro por empreiteiro', () => {
  it('nome parcial filtra servicos, medicoes e totais', () => {
    const r = buildMedicaoResumo(baseDB(), 'OB1', { empreiteiro: 'edmilson' });
    expect(r.servicos.map(s => s.desc)).toEqual(['Revestimento casa 5']);
    expect(r.medicoes).toHaveLength(1);
    expect(r.totais.count).toBe(1);
    expect(r.totais.valorMedido).toBe(2137.5);
  });

  it('ignora maiusculas e acentos, e acha o nome do orcamento', () => {
    const r = buildMedicaoResumo(baseDB(), 'OB1', { empreiteiro: 'JOSE AVILA' });
    expect(r.servicos.map(s => s.desc)).toEqual(['Parede']);
    expect(r.medicoes).toHaveLength(1);
  });

  it('acha a equipe gravada na medicao mesmo sem empreiteiro no orcamento', () => {
    const r = buildMedicaoResumo(baseDB(), 'OB1', { empreiteiro: 'raimundo' });
    expect(r.servicos.map(s => s.desc)).toEqual(['Laje']);
    expect(r.totais.valorMedido).toBe(1500);
  });

  it('combina com etapa e aprovacao', () => {
    const db = baseDB();
    expect(buildMedicaoResumo(db, 'OB1', { empreiteiro: 'edmilson', etapa: 'Alvenaria' }).servicos).toHaveLength(0);
    expect(buildMedicaoResumo(db, 'OB1', { empreiteiro: 'jose', aprovacao: 'Pendente' }).medicoes).toHaveLength(1);
    expect(buildMedicaoResumo(db, 'OB1', { empreiteiro: 'jose', aprovacao: 'Aprovada' }).medicoes).toHaveLength(0);
  });

  it('sem match: lista vazia e totais zerados; sem filtro: tudo', () => {
    const db = baseDB();
    const vazio = buildMedicaoResumo(db, 'OB1', { empreiteiro: 'ninguem' });
    expect(vazio.servicos).toHaveLength(0);
    expect(vazio.totais.count).toBe(0);
    expect(vazio.totais.valorMedido).toBe(0);
    expect(buildMedicaoResumo(db, 'OB1').servicos).toHaveLength(3);
    expect(buildMedicaoResumo(db, 'OB1', { empreiteiro: '  ' }).servicos).toHaveLength(3);
  });
});

describe('tela de Medicoes — campo do filtro', () => {
  it('pagina tem o campo de busca no painel de filtros, com a paleta ux', () => {
    const html = read('public/pages/medicao.html');
    expect(html).toContain('id="med-filter-empreiteiro"');
    expect(html).toContain('class="ux-input"');
    expect(html).toContain('aria-label="Filtrar por nome do empreiteiro"');
    expect(html.indexOf('med-filter-empreiteiro')).toBeGreaterThan(html.indexOf('med-filtros-painel'));
  });

  it('render le o campo, passa ao resumo e registra na barra de filtros', () => {
    const app = read('public/js/app_core.js');
    expect(app).toContain("document.getElementById('med-filter-empreiteiro')");
    expect(app).toContain('etapa, empreiteiro, aprovacao');
    expect(app).toContain("{ id: 'med-filter-empreiteiro', rotulo: 'Empreiteiro', padrao: '' }");
  });
});
