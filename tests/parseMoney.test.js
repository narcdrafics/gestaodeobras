// tests/parseMoney.test.js
// parseMoney: valores em pt-BR ("1.234,56") devem ser lidos como 1234.56.
// Regressão: antes da correção, o ponto de milhar não era removido e
// "1.234,56" virava 1,234 — erro de ~1.000x em todo valor acima de R$ 999
// (confirmado ao vivo no painel: total R$ 12,35 em vez de R$ 12.345,60).
import { describe, it, expect } from 'vitest';
import { parseMoney } from './utils_wrapper.js';

describe('parseMoney — formato pt-BR', () => {
  it('lê "1.234,56" como 1234.56', () => {
    expect(parseMoney('1.234,56')).toBe(1234.56);
  });

  it('lê "12.500,00" como 12500', () => {
    expect(parseMoney('12.500,00')).toBe(12500);
  });

  it('lê "1234,56" como 1234.56', () => {
    expect(parseMoney('1234,56')).toBe(1234.56);
  });

  it('mantém "1234.56" (decimal americano) como 1234.56', () => {
    expect(parseMoney('1234.56')).toBe(1234.56);
  });

  it('lê "R$ 1.234,56" como 1234.56', () => {
    expect(parseMoney('R$ 1.234,56')).toBe(1234.56);
  });

  it('lê "R$ 70" como 70', () => {
    expect(parseMoney('R$ 70')).toBe(70);
  });

  it('devolve números como estão', () => {
    expect(parseMoney(100)).toBe(100);
  });

  it('devolve 0 para vazio ou nulo', () => {
    expect(parseMoney('')).toBe(0);
    expect(parseMoney(null)).toBe(0);
  });

  it('arredonda para centavos (sem vazar float para a tela)', () => {
    // 10 x 1234.56 não pode virar 12345.600000000001 etc.
    expect(parseMoney('1.234,56') * 10).toBeCloseTo(12345.6, 2);
  });
});
