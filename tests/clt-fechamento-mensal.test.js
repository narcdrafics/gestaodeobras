// CLT mensal (decisão do Tony, 14/12/2026): cadastro de RH + fechamento
// mensal como custo fixo da empresa, sem rateio por obra, mostrando
// líquido / custo da empresa / provisões separados. Provisão é só
// exibição acumulada (fora de custo/KPI/caixa) para não contar duas
// vezes quando férias/13º forem pagos. Legado sem vínculo (ou CLT sem
// salário base) continua diarista.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CLT_INSS_TABELA, CLT_ENCARGOS_PATRONAIS_PADRAO_PCT,
  calcInssFuncionario, trabalhadorCLT, calcFechamentoCLT,
  buildFinanceEntries
} from './utils_wrapper.js';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}
import '../public/js/utils.module.js?clt-fechamento';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const maria = {
  cod: 'TR1', nome: 'Maria', funcao: 'Pedreira', vinculo: 'CLT',
  salarioBase: 2000, admissao: '2026-01-05', jornadaSemanal: 44,
  valeTransporte: 200, valeAlimentacao: 300, status: 'Ativo', diaria: 0
};

describe('fechamento CLT: exemplo canônico salário R$ 2.000', () => {
  it('tabela INSS 2026 progressiva com teto (fonte única com ano)', () => {
    expect(CLT_INSS_TABELA.ano).toBe(2026);
    expect(CLT_INSS_TABELA.fonte).toContain('13');
    expect(calcInssFuncionario(1621)).toBe(121.58);
    expect(calcInssFuncionario(2000)).toBe(155.69); // 121,575 + 379×9%
    expect(calcInssFuncionario(8475.55)).toBe(988.09);
    expect(calcInssFuncionario(20000)).toBe(988.09); // teto
    expect(calcInssFuncionario(0)).toBe(0);
  });

  it('sem VT/VA: líquido, custo e provisões ao centavo', () => {
    const f = calcFechamentoCLT(
      { ...maria, valeTransporte: 0, valeAlimentacao: 0 }, '2026-12', []);
    expect(f.inss).toBe(155.69);
    expect(f.liquido).toBe(1844.31);
    expect(f.fgts).toBe(160);
    expect(f.patronalPct).toBe(28.8);
    expect(f.patronal).toBe(576);
    expect(f.custoMes).toBe(2736);
    expect(f.provisoes).toEqual({ ferias: 222.22, decimoTerceiro: 166.67, total: 388.89 });
    expect(f.custoComProvisoes).toBe(3124.89);
    // Trava anti-dupla contagem: custo = líquido + guias + benefícios.
    expect(f.custoMes).toBe(Math.round((f.liquido + f.inss + f.fgts + f.patronal) * 100) / 100);
  });

  it('com VT R$ 200 e VA R$ 300: desconto VT trava em 6% do salário', () => {
    const f = calcFechamentoCLT(maria, '2026-12', []);
    expect(f.vtDesconto).toBe(120);
    expect(f.liquido).toBe(1724.31);
    expect(f.custoMes).toBe(3116); // 2000 + 160 + 576 + (200-120) + 300
    expect(f.custoMes).toBe(
      Math.round((f.liquido + f.inss + f.fgts + f.patronal + f.vt + f.va) * 100) / 100);
  });

  it('encargos patronais configuráveis por empresa (Simples pode zerar)', () => {
    expect(CLT_ENCARGOS_PATRONAIS_PADRAO_PCT).toBe(28.8);
    const simples = calcFechamentoCLT(
      { ...maria, valeTransporte: 0, valeAlimentacao: 0 },
      '2026-12', [], { encargosPatronaisPct: 0 });
    expect(simples.patronal).toBe(0);
    expect(simples.custoMes).toBe(2160);
    const invalido = calcFechamentoCLT(maria, '2026-12', [], { encargosPatronaisPct: 'x' });
    expect(invalido.patronalPct).toBe(28.8);
  });
});

describe('fechamento CLT: ponto existente (extra/falta) e admissão', () => {
  it('falta desconta salário/30, meio período metade, extra 50% dia comum e 100% domingo', () => {
    // Dez/2026: 07 seg, 08 ter, 09 qua, 13 dom.
    const ponto = [
      { data: '2026-12-07', trab: 'TR1', nome: 'Maria', presenca: 'Presente', hextra: 2 },
      { data: '2026-12-08', trab: 'TR1', nome: 'Maria', presenca: 'Falta', hextra: 0 },
      { data: '2026-12-09', trab: 'TR1', nome: 'Maria', presenca: 'Meio período', hextra: 0 },
      { data: '2026-12-13', trab: 'TR1', nome: 'Maria', presenca: 'Presente', hextra: 2 },
      { data: '2026-11-30', trab: 'TR1', nome: 'Maria', presenca: 'Falta', hextra: 0 }
    ];
    const f = calcFechamentoCLT(
      { ...maria, salarioBase: 2200, valeTransporte: 0, valeAlimentacao: 0 },
      '2026-12', ponto);
    expect(f.faltas).toBe(1);
    expect(f.meiosPeriodos).toBe(1);
    expect(f.descontoFalta).toBe(110);
    expect(f.horasExtra50).toBe(2);
    expect(f.horasExtra100).toBe(2);
    expect(f.extraValor).toBe(70); // hora R$ 10 (2200/220): 2×15 + 2×20
    expect(f.remuneracao).toBe(2160);
    expect(f.inss).toBe(170.09);
    expect(f.liquido).toBe(1989.91);
    expect(f.custoMes).toBe(2954.88);
    expect(f.provisoes.total).toBe(427.77);
  });

  it('mês de admissão é proporcional; antes da admissão não fecha', () => {
    const novo = { ...maria, salarioBase: 3000, valeTransporte: 300, valeAlimentacao: 0, admissao: '2026-12-16' };
    expect(calcFechamentoCLT(novo, '2026-11', [])).toBeNull();
    const f = calcFechamentoCLT(novo, '2026-12', []);
    expect(f.diasProRata).toBe(15);
    expect(f.salarioMes).toBe(1500);
    expect(f.vt).toBe(150);
    expect(f.vtDesconto).toBe(90);
    expect(f.liquido).toBe(1297.5);
    expect(f.custoMes).toBe(2112);
    expect(f.provisoes.total).toBe(291.67);
  });

  it('legado vira diarista: sem vínculo ou CLT sem salário base não fecha', () => {
    expect(trabalhadorCLT({ nome: 'João', diaria: 200 })).toBe(false);
    expect(trabalhadorCLT({ nome: 'João', vinculo: 'CLT', diaria: 200 })).toBe(false);
    expect(trabalhadorCLT({ nome: 'João', vinculo: 'Diarista', salarioBase: 2000 })).toBe(false);
    expect(trabalhadorCLT(maria)).toBe(true);
    expect(calcFechamentoCLT({ nome: 'João', diaria: 200 }, '2026-12', [])).toBeNull();
  });
});

describe('CLT no Financeiro (fonte única, sem dupla contagem)', () => {
  const joao = { cod: 'TR2', nome: 'João', vinculo: 'Diarista', diaria: 200, status: 'Ativo' };
  const presenca = [
    { data: '2026-12-10', obra: 'OB1', trab: 'TR2', nome: 'João', presenca: 'Presente', hnorm: 8, hextra: 2, diaria: 200, total: 275, pgtoStatus: 'Pendente' },
    // Ponto CLT com total legado alto: não pode virar diária.
    { data: '2026-12-10', obra: 'OB1', trab: 'TR1', nome: 'Maria', presenca: 'Presente', hnorm: 8, hextra: 0, diaria: 999, total: 999, pgtoStatus: 'Pendente' }
  ];
  const opcoes = { ano: 2026, mes: 12, trabalhadores: [maria, joao], incluirCLT: true, config: {} };

  it('linha CLT é custo da empresa (Geral), diarista segue na obra, provisão fora do KPI', () => {
    const { all, byCategory, kpis } = buildFinanceEntries([], presenca, [], [], opcoes);
    const clt = all.filter(e => e.categoria === 'clt');
    expect(clt).toHaveLength(1);
    expect(clt[0]).toMatchObject({ source: 'clt', obra: 'Geral', valor: 3116, custo: 3116, pendente: 3116 });
    expect(clt[0].clt.liquido).toBe(1724.31);
    expect(byCategory.clt).toMatchObject({ total: 3116, aPagar: 3116, count: 1 });
    expect(byCategory.diaristas).toMatchObject({ total: 275, count: 1 });
    expect(kpis.total).toBe(3391); // sem +388,89 de provisão, sem +999 de diária CLT
    expect(kpis.aPagar).toBe(3391);
  });

  it('sem incluirCLT nenhum mês é inventado, mas ponto CLT continua fora das diárias', () => {
    const { all, byCategory } = buildFinanceEntries([], presenca, [], [],
      { ano: 2026, mes: 12, trabalhadores: [maria, joao] });
    expect(all.filter(e => e.source === 'clt')).toHaveLength(0);
    expect(byCategory.diaristas.total).toBe(275);
  });

  it('filtro de obra exclui CLT (sem rateio) e inativo não fecha', () => {
    const porObra = buildFinanceEntries([], presenca, [], [], { ...opcoes, obra: 'OB1' });
    expect(porObra.all.filter(e => e.categoria === 'clt')).toHaveLength(0);
    const inativo = buildFinanceEntries([], [], [], [],
      { ...opcoes, trabalhadores: [{ ...maria, status: 'Inativo' }] });
    expect(inativo.all.filter(e => e.categoria === 'clt')).toHaveLength(0);
  });

  it('baixa gravada suprime o calculado (mesma obrigação, sem dobrar)', () => {
    const baixa = [{
      data: '2026-12-31', obra: 'Geral', tipo: 'CLT', desc: 'Fechamento CLT 12/2026',
      forn: 'Maria', trab: 'TR1', real: 3116, prev: 3116, status: 'Pago', valpago: 3116,
      cltCompetencia: '2026-12', cltDetalhe: calcFechamentoCLT(maria, '2026-12', [])
    }];
    const { all, byCategory, kpis } = buildFinanceEntries(baixa, [], [], [], opcoes);
    const clt = all.filter(e => e.categoria === 'clt');
    expect(clt).toHaveLength(1);
    expect(clt[0].source).toBe('fin');
    expect(clt[0].clt.liquido).toBe(1724.31);
    expect(byCategory.clt).toMatchObject({ total: 3116, pago: 3116, aPagar: 0 });
    expect(kpis.total).toBe(3116);
  });

  it('período personalizado tocando dois meses fecha as duas competências inteiras', () => {
    const { all } = buildFinanceEntries([], [], [], [], {
      dataInicio: '2026-11-15', dataFim: '2026-12-15',
      trabalhadores: [maria], incluirCLT: true, config: {}
    });
    expect(all.filter(e => e.source === 'clt').map(e => e.cltCompetencia))
      .toEqual(['2026-11', '2026-12']);
  });
});

describe('cadastro CLT e configuração da empresa (UI)', () => {
  it('modal do trabalhador tem vínculo Diarista/CLT e bloco de RH', () => {
    const modal = read('public/modals/modal-trabalhador.html');
    for (const id of ['tr-vinculo', 'tr-clt-fields', 'tr-salario-base', 'tr-jornada',
      'tr-vale-transporte', 'tr-vale-alimentacao', 'tr-admissao', 'tr-funcao']) {
      expect(modal, id).toContain(`id="${id}"`);
    }
    expect(modal.indexOf('<option>Diarista</option>'))
      .toBeLessThan(modal.indexOf('<option>CLT</option>'));
    const appSrc = read('public/js/app_core.js');
    expect(appSrc).toContain('toggleTrabCltFields');
    expect(appSrc).toContain("salarioBase: parseMoney(document.getElementById('tr-salario-base')");
    const admin = read('public/pages/admin.html');
    expect(admin).toContain('id="cfg-clt-encargos"');
    expect(appSrc).toContain('saveCltConfig');
    expect(appSrc).toContain('encargosPatronaisPct');
  });
});

describe('Financeiro renderizado com CLT', () => {
  const html = read('public/pages/financeiro.html');
  const appSrc = read('public/js/app_core.js');
  const inicio = appSrc.indexOf('// ==================== FINANCEIRO ====================');
  const fim = appSrc.indexOf('// ==================== ORÇAMENTO ====================');
  const hoje = new Date();
  const data = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-10`;

  beforeEach(() => {
    globalThis.DB = {
      obras: [{ cod: 'OB1', nome: 'Obra Beta' }],
      config: {},
      financeiro: [],
      presenca: [{
        data, obra: 'OB1', trab: 'TR2', nome: 'João', presenca: 'Presente',
        hnorm: 8, hextra: 0, diaria: 200, total: 200, pgtoStatus: 'Pendente'
      }],
      medicao: [], almocos: [], orcamento: [],
      trabalhadores: [
        { ...maria, admissao: '2020-01-05' },
        { cod: 'TR2', nome: 'João', vinculo: 'Diarista', diaria: 200, status: 'Ativo' }
      ]
    };
    globalThis.toast = vi.fn();
    globalThis.persistDB = vi.fn(async () => {});
    globalThis.renderDashboard = vi.fn();
    document.body.innerHTML = html;
  });

  it('KPI/linha CLT mostram custo, líquido e provisões; baixa grava sem dobrar', async () => {
    const mod = new Function(appSrc.slice(inicio, fim)
      + '\nreturn { renderFinanceiro, markFinEntryPaid, toggleFinDetail };')();
    mod.renderFinanceiro();

    const kpis = document.getElementById('fin-kpis').textContent;
    expect(kpis).toContain('CLT');
    expect(kpis).toContain('líquido');
    expect(kpis).toContain('provisões');
    const tbody = document.getElementById('fin-tbody').textContent;
    expect(tbody).toContain('Fechamento CLT');
    expect(tbody).toContain('custo do mês');
    expect(tbody).toContain('Diaristas');

    // Detalhe aberto: três números separados.
    const cltEntry = window._finSummary.all.find(e => e.source === 'clt');
    mod.toggleFinDetail(`clt:${cltEntry.idx}`);
    const detalhe = document.getElementById('fin-tbody').textContent;
    expect(detalhe).toContain('Líquido do funcionário');
    expect(detalhe).toContain('Custo da empresa no mês');
    expect(detalhe).toContain('Provisão férias + 1/3 (mês)');
    expect(detalhe).toContain('não somam no total do mês');

    // Baixa: grava lançamento pago com detalhe e o calculado some.
    await mod.markFinEntryPaid(`clt:${cltEntry.idx}`);
    expect(globalThis.DB.financeiro).toHaveLength(1);
    expect(globalThis.DB.financeiro[0]).toMatchObject({
      tipo: 'CLT', status: 'Pago', real: 3116, trab: 'TR1'
    });
    expect(globalThis.DB.financeiro[0].cltDetalhe.liquido).toBe(1724.31);
    const depois = window._finSummary.all.filter(e => e.categoria === 'clt');
    expect(depois).toHaveLength(1);
    expect(depois[0].source).toBe('fin');
    expect(window._finSummary.kpis.total).toBe(3316); // 3116 CLT + 200 diária
  });
});
