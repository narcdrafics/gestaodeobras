// Regressão: valores monetários usam o separador decimal pt-BR (vírgula) em
// todos os campos e nunca são lidos com parseFloat de texto formatado.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseMoney, formatMoneyBR } from './utils_wrapper.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const pixSrc = read('public/js/pix_ui.js');

const MONEY_IDS = [
  'al-vunit', 'al-vtotal', 'al-valpago',
  'cp-vunit', 'cp-vtotal', 'cp-vorc',
  'es-custo',
  'fn-prev', 'fn-real', 'fn-diff', 'fn-valpago',
  'md-vunit', 'md-vtotal', 'md-valpago',
  'mv-vunit', 'mv-vtotal',
  'ob-orc',
  'oc-vunit', 'oc-vtotal',
  'pr-diaria', 'pr-total', 'pr-valpago',
  'tr-diaria', 'ent-vunit'
];

describe('formatMoneyBR — exibição pt-BR', () => {
  it('formata com vírgula decimal e ponto de milhar', () => {
    expect(formatMoneyBR(1234.56)).toBe('1.234,56');
    expect(formatMoneyBR('1.234,56')).toBe('1.234,56'); // idempotente
    expect(formatMoneyBR(70)).toBe('70,00');
    expect(formatMoneyBR(0)).toBe('0,00');
    expect(formatMoneyBR('')).toBe('0,00');
  });

  it('ida e volta preserva o valor', () => {
    for (const v of ['1.234,56', '12.345,60', '0,05', '999,99']) {
      expect(parseMoney(formatMoneyBR(v))).toBeCloseTo(parseMoney(v), 2);
    }
  });
});

describe('inputs monetários dos modais', () => {
  it('nenhum campo de dinheiro usa type="number" (rejeita vírgula)', () => {
    const dir = path.join(root, 'public/modals');
    for (const arquivo of fs.readdirSync(dir).filter(f => f.endsWith('.html'))) {
      const html = read('public/modals/' + arquivo);
      for (const id of MONEY_IDS) {
        const tag = (html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`)) || [''])[0];
        if (tag) expect(tag, `${arquivo}#${id}`).not.toMatch(/type="number"/);
      }
    }
  });
});

describe('app_core — preenchimento e leitura dos campos de dinheiro', () => {
  it('setMoneyInput existe e usa formatMoneyBR', () => {
    expect(appSrc).toMatch(/function setMoneyInput\(id, value\)/);
    expect(appSrc).toMatch(/function setMoneyInput[\s\S]*?formatMoneyBR\(raw\)/);
    expect(appSrc).toContain('window.setMoneyInput = setMoneyInput;');
  });

  it('valores vindos do banco entram nos inputs via setMoneyInput', () => {
    for (const id of MONEY_IDS.filter(id => !['ent-vunit', 'fn-diff', 'md-vtotal'].includes(id))) {
      expect(appSrc, id).toContain(`setMoneyInput('${id}'`);
    }
  });

  it('nenhum valor cru é atribuído diretamente a um campo de dinheiro', () => {
    const atribuicoes = [...appSrc.matchAll(
      /getElementById\('((?:al|cp|es|fn|mv|ob|oc|pr|tr|md)-(?:vunit|vtotal|valpago|orc|custo|prev|real|diaria|total|diff))'\)\.value\s*=\s*([^;\n]*)/g
    )];
    expect(atribuicoes.length).toBeGreaterThan(0);
    for (const [, id, valor] of atribuicoes) {
      const ok = valor.startsWith('formatMoneyBR') || valor.trim() === "''";
      expect(ok, `${id} recebeu: ${valor}`).toBe(true);
    }
    for (const [, id, valor] of appSrc.matchAll(/set\('((?:md|oc)-(?:vunit|vtotal|valpago))',\s*([^;]*)/g)) {
      const ok = valor.trim().startsWith("''") || valor.includes('formatMoneyBR');
      expect(ok, `${id} recebeu: ${valor}`).toBe(true);
    }
  });

  it('saveMedicao lê dinheiro com parseMoney, não parseFloat', () => {
    expect(appSrc).toMatch(/async function saveMedicao[\s\S]*?const vunit = parseMoney\(val\('md-vunit'\)\)/);
    expect(appSrc).toMatch(/async function saveMedicao[\s\S]*?let valPago = parseMoney\(val\('md-valpago'\)\)/);
  });

  it('totais calculados aparecem formatados em pt-BR', () => {
    expect(appSrc).toMatch(/document\.getElementById\('pr-total'\)\.value = formatMoneyBR/);
    expect(appSrc).not.toMatch(/R\$ \$\{[^}]*\.toFixed\(2\)/);
  });
});

describe('pix_ui.js — valores monetários', () => {
  it('não converte dinheiro com parseFloat', () => {
    expect(pixSrc).not.toMatch(/parseFloat\((?:p|m|f|a|item)\.(?:total|valpago|vtotal|valor|real|prev)\)/);
    expect(pixSrc).toMatch(/parseMoney\(p\.valpago\)/);
    expect(pixSrc).toMatch(/parseMoney\(f\.real\)/);
  });
});
