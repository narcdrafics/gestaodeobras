// tests/fechamento-trabalhador-sem-dedup.test.js
// Fechamento por trabalhador (empreitada): soma TODOS os registros do
// trabalhador no período, sem dedup por `${data}_${trab}` e sem ignorar
// registros legados sem o campo `presenca`.
//
// Antes: o fechamento deduplicava por data+trabalhador (commit 180acb7) e
// pulava registros sem `presenca`, enquanto a tabela "Registros Por Peão",
// o "Saldo Acum." e o Fechamento de Folha somam todos os registros.
// Sintoma da auditoria: Jakson somava R$ 3.616,67 nos registros e o
// fechamento mostrava R$ 116,67; Caio R$ 120 → R$ 0.
//
// O mesmo dedup por data existia em calcWeeklyPendingPayments (pendências
// da semana por obra) e foi removido junto — mesmo fluxo, mesmo bug.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calcWeeklyPendingPayments } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');
const codigo = appSrc.slice(
  appSrc.indexOf('function calcFechamentoPorTrabalhador(lista) {'),
  appSrc.indexOf('window.calcFechamentoPorTrabalhador = calcFechamentoPorTrabalhador;')
);
const calcFechamentoPorTrabalhador = new Function(
  codigo + '\nreturn calcFechamentoPorTrabalhador;'
)();

// Soma da tabela "Registros Por Peão" (renderPresenca, agrupada por trab):
// soma Number(p.total) de TODOS os registros do trabalhador, sem dedup.
function somaTabelaPorPeao(registros, nome) {
  return registros
    .filter(p => p && p.nome === nome)
    .reduce((a, p) => a + (Number(p.total) || 0), 0);
}

describe('fechamento por trabalhador sem dedup por data', () => {
  it('caso Jakson: dois registros no mesmo dia somam todos (R$ 3.616,67)', () => {
    const registros = [
      { data: '2026-12-01', nome: 'Jakson', trab: 'T9', obra: 'OB1', presenca: 'Presente', total: 1500, pgtoStatus: 'Pendente' },
      // Segundo lançamento no MESMO dia — o dedup antigo descartava este
      { data: '2026-12-01', nome: 'Jakson', trab: 'T9', obra: 'OB1', presenca: 'Presente', total: 1000, pgtoStatus: 'Pendente' },
      { data: '2026-12-02', nome: 'Jakson', trab: 'T9', obra: 'OB1', presenca: 'Presente', total: 1000, pgtoStatus: 'Pendente' },
      // Registro legado sem `presenca` — o guard antigo ignorava este
      { data: '2026-12-03', nome: 'Jakson', trab: 'T9', obra: 'OB1', total: 116.67, pgtoStatus: 'Pendente' },
      { data: '2026-12-04', nome: 'Jakson', trab: 'T9', obra: 'OB1', presenca: 'Falta', total: 0, pgtoStatus: 'Pendente' }
    ];
    const res = calcFechamentoPorTrabalhador(registros);
    expect(res['Jakson'].total).toBeCloseTo(3616.67, 2);
    expect(res['Jakson'].pendente).toBeCloseTo(3616.67, 2);
    expect(res['Jakson'].diasTrabalhados).toBe(3);
    expect(res['Jakson'].diasFalta).toBe(1);
  });

  it('caso Caio: registro sem `presenca` entra no fechamento (R$ 120, não R$ 0)', () => {
    const registros = [
      { data: '2026-12-01', nome: 'Caio', obra: 'OB1', total: 120, pgtoStatus: 'Pendente' }
    ];
    const res = calcFechamentoPorTrabalhador(registros);
    expect(res['Caio'].total).toBe(120);
    expect(res['Caio'].pendente).toBe(120);
    // Status desconhecido: não conta como dia trabalhado nem como falta
    expect(res['Caio'].diasTrabalhados).toBe(0);
    expect(res['Caio'].diasFalta).toBe(0);
  });

  it('fechamento bate com a soma da tabela "Registros Por Peão" por trabalhador', () => {
    const registros = [
      { data: '2026-12-01', nome: 'Ana', obra: 'OB1', presenca: 'Presente', total: 200, pgtoStatus: 'Pendente' },
      { data: '2026-12-01', nome: 'Ana', obra: 'OB1', presenca: 'Presente', total: 150, pgtoStatus: 'Parcial', valpago: 50 },
      { data: '2026-12-02', nome: 'Ana', obra: 'OB1', presenca: 'Falta', total: 0, pgtoStatus: 'Pendente' },
      { data: '2026-12-03', nome: 'Ana', obra: 'OB1', total: 80, pgtoStatus: 'Pendente' },
      { data: '2026-12-01', nome: 'Beto', obra: 'OB1', presenca: 'Meio período', total: 60, pgtoStatus: 'Pago', valpago: 60 }
    ];
    const res = calcFechamentoPorTrabalhador(registros);
    for (const nome of ['Ana', 'Beto']) {
      expect(res[nome].total).toBeCloseTo(somaTabelaPorPeao(registros, nome), 2);
    }
    expect(res['Ana'].total).toBe(430);
    expect(res['Ana'].pendente).toBe(380); // 200 + (150-50) + 0 + 80
    expect(res['Ana'].diasTrabalhados).toBe(2);
    expect(res['Ana'].diasFalta).toBe(1);
    expect(res['Beto'].total).toBe(60);
    expect(res['Beto'].pendente).toBe(0); // Pago não entra no pendente
    expect(res['Beto'].diasTrabalhados).toBe(0.5); // meio período vale 0,5 dia
  });

  it('dois lançamentos idênticos no mesmo dia somam (não há dedup por conteúdo)', () => {
    // Registros de presença não têm id/chave estável (são itens de um array;
    // a identidade é o índice). Dedup por conteúdo descartaria lançamentos
    // legítimos idênticos — ex.: dois dias iguais no mesmo dia. O save já
    // impede criar duplicata (individual bloqueia, massa atualiza), então
    // aqui soma-se tudo; duplicata real se resolve excluindo o registro.
    const registros = [
      { data: '2026-12-01', nome: 'Pedro', obra: 'OB1', presenca: 'Presente', total: 100, pgtoStatus: 'Pendente' },
      { data: '2026-12-01', nome: 'Pedro', obra: 'OB1', presenca: 'Presente', total: 100, pgtoStatus: 'Pendente' }
    ];
    const res = calcFechamentoPorTrabalhador(registros);
    expect(res['Pedro'].total).toBe(200);
    expect(res['Pedro'].diasTrabalhados).toBe(2);
  });

  it('ignora registros sem nome e entrada vazia', () => {
    const res = calcFechamentoPorTrabalhador([
      { data: '2026-12-01', obra: 'OB1', presenca: 'Presente', total: 500, pgtoStatus: 'Pendente' },
      null,
      { data: '2026-12-01', nome: 'Ana', obra: 'OB1', presenca: 'Presente', total: 100, pgtoStatus: 'Pendente' }
    ]);
    expect(Object.keys(res)).toEqual(['Ana']);
    expect(calcFechamentoPorTrabalhador([])).toEqual({});
    expect(calcFechamentoPorTrabalhador(null)).toEqual({});
  });

  it('Parcial abate o valpago do pendente; Pago zera o pendente mas soma o total', () => {
    const registros = [
      { data: '2026-12-01', nome: 'Maria', obra: 'OB1', presenca: 'Presente', total: 200, pgtoStatus: 'Parcial', valpago: 50 },
      { data: '2026-12-02', nome: 'Maria', obra: 'OB1', presenca: 'Presente', total: 100, pgtoStatus: 'Pago', valpago: 100 }
    ];
    const res = calcFechamentoPorTrabalhador(registros);
    expect(res['Maria'].total).toBe(300);
    expect(res['Maria'].pendente).toBe(150);
  });
});

describe('pendências da semana sem dedup por data', () => {
  it('dois registros pendentes do mesmo trabalhador no mesmo dia somam', () => {
    // Hoje = 2026-04-01 (quarta); semana começa segunda 2026-03-30
    const pres = [
      { obra: 'OB01', data: '2026-04-01', trab: 'T1', nome: 'João', pgtoStatus: 'Pendente', total: 100 },
      { obra: 'OB01', data: '2026-04-01', trab: 'T1', nome: 'João', pgtoStatus: 'Pendente', total: 150 },
      { obra: 'OB01', data: '2026-04-01', trab: 'T1', nome: 'João', pgtoStatus: 'Pago', total: 100 },
      { obra: 'OB02', data: '2026-04-01', trab: 'T2', nome: 'Ana', pgtoStatus: 'Parcial', total: 200, valpago: 50 }
    ];
    const obras = [{ cod: 'OB01', nome: 'Obra 1' }, { cod: 'OB02', nome: 'Obra 2' }];
    const res = calcWeeklyPendingPayments(pres, obras, '2026-04-01');
    expect(res.find(r => r.obraCod === 'OB01').totalPendente).toBe(250);
    expect(res.find(r => r.obraCod === 'OB01').count).toBe(2);
    expect(res.find(r => r.obraCod === 'OB02').totalPendente).toBe(150);
    expect(res.find(r => r.obraCod === 'OB02').count).toBe(1);
  });
});
