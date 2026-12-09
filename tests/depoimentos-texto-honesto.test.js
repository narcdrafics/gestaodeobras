// tests/depoimentos-texto-honesto.test.js
// Landing: seção de depoimentos virou "Na prática" com texto honesto —
// sem pessoas inventadas (nomes e aspas de depoimento removidos).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const landing = read('public/index.html');

const slice = (src, inicio, fim) => {
  const i = src.indexOf(inicio);
  const j = fim ? src.indexOf(fim, i) : src.length;
  if (i === -1 || j === -1) throw new Error('marcador não encontrado: ' + inicio);
  return src.slice(i, j);
};

const secao = slice(landing, '<section id="depoimentos"', '<!-- Planos e Preços -->');

const BENEFICIOS = [
  'Folha fechada em 5 minutos pelo celular, ainda no canteiro, sem horas perdidas com cálculo manual.',
  'O controle de estoque avisa que o cimento está acabando antes de faltar, sem obra parada.',
  'Seu cliente acompanha fotos datadas e o progresso direto pelo link, sem ligação para saber o andamento.',
];

describe('landing — seção "Na prática" sem depoimentos inventados', () => {
  it('não traz nenhum dos 3 nomes fictícios', () => {
    for (const nome of ['Ricardo Almeida', 'Fernanda Matos', 'Jorge Tavares']) {
      expect(landing).not.toContain(nome);
    }
    expect(landing).not.toContain('Empreiteiro · São Luís, MA');
    expect(landing).not.toContain('Engenheira civil · Fortaleza, CE');
    expect(landing).not.toContain('Construtor · Teresina, PI');
  });

  it('não traz as frases antigas entre aspas na seção', () => {
    expect(secao).not.toContain('&quot;');
    expect(secao).not.toContain('Antes eu perdia horas fechando a folha de pagamento');
    expect(secao).not.toContain('O controle de estoque me salvou de obra parada');
    expect(secao).not.toContain('Meu cliente parou de me ligar para saber o andamento');
  });

  it('tem o novo rótulo, o novo título e os 3 benefícios aprovados', () => {
    expect(secao).toContain('>Na prática</p>');
    expect(secao).toContain('O que muda quando você sai do caderno e das planilhas.');
    for (const beneficio of BENEFICIOS) expect(secao).toContain(beneficio);
  });

  it('mantém os 3 cartões no mesmo layout', () => {
    const cartoes = secao.match(/bg-paper rounded-2xl border border-slate-200\/80 p-7 flex flex-col justify-between/g);
    expect(cartoes).toHaveLength(3);
  });

  it('o link do menu aponta para a seção com o novo texto', () => {
    expect(landing).toContain('<a href="#depoimentos" class="hover:text-white transition-colors">Na prática</a>');
    expect(landing).toContain('<section id="depoimentos"');
  });
});
