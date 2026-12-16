// Escala 5x2 (EC 141/2026) no fechamento CLT: teto/divisor por
// vigência — 44h/220 até 15/12/2026, 42h/210 de 16/12/2026 a
// 15/12/2027, 40h/200 de 16/12/2027. Sem redução de salário: o
// mensal não muda, a hora extra fica mais cara. Dez/2026 é mês
// misto, cada extra vale pela regra do dia. Jornada cadastrada
// menor que o teto é respeitada; maior é sinalizada e o divisor
// usa o teto. Premissas em docs/clt-escala-5x2.md.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calcFechamentoCLT, cltRegimeJornada } from './utils_wrapper.js';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}
import '../public/js/utils.module.js?clt-escala-5x2';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const maria = {
  cod: 'TR1', nome: 'Maria', funcao: 'Pedreira', vinculo: 'CLT',
  salarioBase: 2000, admissao: '2026-01-05', jornadaSemanal: 44,
  valeTransporte: 0, valeAlimentacao: 0, status: 'Ativo', diaria: 0
};
const extra = (data, hextra = 1) => ([
  { data, trab: 'TR1', nome: 'Maria', presenca: 'Presente', hextra }
]);

describe('regime de jornada por vigência (EC 141/2026)', () => {
  it('fronteiras das três etapas', () => {
    expect(cltRegimeJornada('2026-12-15')).toEqual(
      { desde: '0000-01-01', tetoSemanal: 44, folgasSemanais: 1, divisor: 220 });
    expect(cltRegimeJornada('2026-12-16').tetoSemanal).toBe(42);
    expect(cltRegimeJornada('2026-12-16').divisor).toBe(210);
    expect(cltRegimeJornada('2026-12-16').folgasSemanais).toBe(2);
    expect(cltRegimeJornada('2027-12-15').tetoSemanal).toBe(42);
    expect(cltRegimeJornada('2027-12-16').tetoSemanal).toBe(40);
    expect(cltRegimeJornada('2027-12-16').divisor).toBe(200);
    expect(cltRegimeJornada('2030-01-01').tetoSemanal).toBe(40);
  });
});

describe('fechamento CLT na escala 5x2 (salário R$ 2.000)', () => {
  it('canônico preservado: sem extra, líquido/custo/provisões não mudam', () => {
    const f = calcFechamentoCLT(maria, '2026-12', []);
    expect(f.liquido).toBe(1844.31);
    expect(f.custoMes).toBe(2736);
    expect(f.provisoes.total).toBe(388.89);
    // Dez/2026 fecha já na regra nova; jornada 44 cadastrada é sinalizada.
    expect(f.tetoSemanal).toBe(42);
    expect(f.divisor).toBe(210);
    expect(f.jornadaAcimaDoTeto).toBe(true);
  });

  it('período anterior (nov/2026): divisor 220, extra 50% = R$ 13,64', () => {
    const f = calcFechamentoCLT(maria, '2026-11', extra('2026-11-10'));
    expect(f.tetoSemanal).toBe(44);
    expect(f.divisor).toBe(220);
    expect(f.valorHora).toBe(9.09);
    expect(f.extraValor).toBe(13.64);
    expect(f.jornadaAcimaDoTeto).toBe(false);
  });

  it('regra nova (jan/2027): divisor 210, extra 50% = R$ 14,29', () => {
    const f = calcFechamentoCLT(maria, '2027-01', extra('2027-01-12'));
    expect(f.tetoSemanal).toBe(42);
    expect(f.folgasSemanais).toBe(2);
    expect(f.divisor).toBe(210);
    expect(f.valorHora).toBe(9.52);
    expect(f.extraValor).toBe(14.29);
    expect(f.remuneracao).toBe(2014.29);
    expect(f.jornadaAcimaDoTeto).toBe(true); // cadastro ainda em 44h
  });

  it('dez/2026 é mês misto: extra de 15/12 pela regra antiga, de 16/12 pela nova', () => {
    const ponto = [...extra('2026-12-15'), ...extra('2026-12-16')];
    const f = calcFechamentoCLT(maria, '2026-12', ponto);
    expect(f.horasExtra50).toBe(2);
    expect(f.extraValor).toBe(27.92); // 13,6363 + 14,2857
  });

  it('virada de 2027 preparada: jan/2028 teto 40h, divisor 200, extra = R$ 15,00', () => {
    const f = calcFechamentoCLT(maria, '2028-01', extra('2028-01-11'));
    expect(f.tetoSemanal).toBe(40);
    expect(f.divisor).toBe(200);
    expect(f.valorHora).toBe(10);
    expect(f.extraValor).toBe(15);
  });

  it('jornada menor que o teto é respeitada (40h em 2027: divisor 200)', () => {
    const f = calcFechamentoCLT(
      { ...maria, jornadaSemanal: 40 }, '2027-01', extra('2027-01-12'));
    expect(f.divisor).toBe(200);
    expect(f.extraValor).toBe(15);
    expect(f.jornadaAcimaDoTeto).toBe(false);
  });

  it('jornada 42h (5×8h24 na transição) é válida e não sinaliza', () => {
    const f = calcFechamentoCLT(
      { ...maria, jornadaSemanal: 42 }, '2027-01', extra('2027-01-12'));
    expect(f.divisor).toBe(210);
    expect(f.extraValor).toBe(14.29);
    expect(f.jornadaAcimaDoTeto).toBe(false);
  });

  it('sem jornada cadastrada, assume o teto vigente da competência', () => {
    const semJornada = { ...maria };
    delete semJornada.jornadaSemanal;
    expect(calcFechamentoCLT(semJornada, '2026-11', []).jornadaSemanal).toBe(44);
    expect(calcFechamentoCLT(semJornada, '2027-01', []).jornadaSemanal).toBe(42);
    expect(calcFechamentoCLT(semJornada, '2028-01', []).jornadaSemanal).toBe(40);
  });

  it('falta segue salário/30 e provisões não mudam com a escala nova', () => {
    const ponto = [{ data: '2027-01-12', trab: 'TR1', nome: 'Maria', presenca: 'Falta', hextra: 0 }];
    const f = calcFechamentoCLT(maria, '2027-01', ponto);
    expect(f.descontoFalta).toBe(66.67);
    expect(f.provisoes).toEqual({ ferias: 222.22, decimoTerceiro: 166.67, total: 388.89 });
  });
});

describe('UI sinaliza jornada acima do teto sem bloquear', () => {
  it('cadastro tem hint de jornada e o fechamento exibe o aviso', () => {
    const modal = read('public/modals/modal-trabalhador.html');
    expect(modal).toContain('id="tr-jornada-hint"');
    const app = read('public/js/app_core.js');
    expect(app).toContain('atualizarHintJornadaClt');
    expect(app).toContain('jornadaAcimaDoTeto');
    expect(app).toContain('acima do teto legal');
  });
});
