// Quadro semanal de Almoços no celular.
//
// O Tony gravou em 13/12/2026 (~360px): a coluna do trabalhador ocupava
// metade da tela, os dias ficavam cortados a direita, as datas do
// cabecalho se sobrepunham ("QUI10/12 SEX11/12...") e uma linha laranja
// parecia flutuar sobre a grade.
//
// Causas: (1) .day-header/.day-name/.day-date so tinham estilo na pagina
// de Presenca — em Almocos nome e data ficavam inline e espremiam nas
// colunas estreitas; (2) a coluna do trabalhador tinha min-width 140px
// (110px no mobile) sem largura fixa e a grade min-width 600px, entao
// sobravam ~2 dias visiveis; (3) o padding lateral do contêiner rolavel
// deixava uma faixa por onde os dias apareciam ao lado da coluna sticky;
// (4) a borda direita laranja de 2px da coluna fixa era a "linha
// flutuante"; (5) nao havia destaque para a coluna de hoje.
//
// Correcao: cabecalho de dia em duas linhas (como Presenca), trabalhador
// fixo em 112px no mobile com nome/equipe empilhados e reticencias, dias
// com minimo de 54px (grade 490px, ~4 dias visiveis), contêiner sem
// padding lateral no mobile, divisor discreto com sombra e coluna de
// hoje destacada (classe alm-hoje no th/td). Desktop inalterado.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const appCore = read("public/js/app_core.js");

function bloco(seletor, desde = 0) {
  const i = css.indexOf(seletor, desde);
  expect(i, seletor + " existe no CSS").toBeGreaterThan(-1);
  const j = css.indexOf("}", i);
  return css.slice(i, j);
}

describe("quadro semanal de almocos — mobile", () => {
  it("coluna do trabalhador continua sticky a esquerda, com fundo opaco", () => {
    const worker = bloco(".almocos-page .almoco-board th.worker-info, .almocos-page .almoco-board td.worker-info {");
    expect(worker).toMatch(/position:\s*sticky/);
    expect(worker).toMatch(/left:\s*0/);
    expect(worker).toMatch(/background:\s*var\(--ux-surface\)/);
    expect(worker).not.toMatch(/border-right:\s*2px solid var\(--ux-safety\)/);
  });

  it("cabecalho do dia em duas linhas, sem sobreposicao de nome e data", () => {
    const header = bloco(".almocos-page .almoco-board .day-header {");
    expect(header).toMatch(/display:\s*flex/);
    expect(header).toMatch(/flex-direction:\s*column/);
    expect(bloco(".almocos-page .almoco-board .day-name {")).toMatch(/font-size:\s*10px/);
    expect(bloco(".almocos-page .almoco-board .day-date {")).toMatch(/font-size:\s*10px/);
  });

  it("nome e equipe empilhados com reticencias na coluna fixa", () => {
    const nome = bloco(".almocos-page .almoco-board .worker-info b,");
    expect(nome).toMatch(/display:\s*block/);
    expect(nome).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("mobile: trabalhador estreito e fixo, dias tocaveis, grade mais curta", () => {
    const iPag = css.indexOf(".almocos-page, .fotos-page, .movestoque-page { padding: 18px");
    const iMobile = css.lastIndexOf("@media (max-width: 768px)", iPag);
    const quadro = bloco(".almocos-page .alm-quadro {", iMobile);
    expect(quadro).toMatch(/padding:\s*12px 0 16px/);
    const board = bloco(".almocos-page .almoco-board {", iMobile);
    expect(board).toMatch(/min-width:\s*490px/);
    const dias = bloco(".almocos-page .almoco-board th:not(.worker-info)", iMobile);
    expect(dias).toMatch(/min-width:\s*54px/);
    const worker = bloco(".almocos-page .almoco-board th.worker-info, .almocos-page .almoco-board td.worker-info {", iMobile);
    expect(worker).toMatch(/width:\s*112px/);
    expect(worker).toMatch(/min-width:\s*112px/);
    expect(worker).toMatch(/max-width:\s*112px/);
  });

  it("contêiner rola por toque sem vazar para a pagina", () => {
    const quadro = bloco(".almocos-page .alm-quadro {");
    expect(quadro).toMatch(/overflow-x:\s*auto/);
    expect(quadro).toMatch(/-webkit-overflow-scrolling:\s*touch/);
    expect(quadro).toMatch(/overscroll-behavior-x:\s*contain/);
  });

  it("coluna de hoje destacada no cabecalho e nas celulas", () => {
    expect(bloco(".almocos-page .almoco-board th.alm-hoje {")).toMatch(/background:/);
    expect(bloco(".almocos-page .almoco-board td.alm-hoje {")).toMatch(/background:/);
    const inicio = appCore.indexOf("function renderQuadroAlmocos()");
    const fim = appCore.indexOf("window.renderQuadroAlmocos", inicio);
    const render = appCore.slice(inicio, fim);
    expect(render).toMatch(/hojeStr/);
    expect(render).toMatch(/<th\$\{d\.date === hojeStr \? ' class="alm-hoje"'/);
    expect(render).toMatch(/<td\$\{d\.date === hojeStr \? ' class="alm-hoje"'/);
  });

  it("celula continua clicavel com alvo de toque decente", () => {
    const cell = bloco(".almocos-page .almoco-cell {");
    expect(cell).toMatch(/min-height:\s*44px/);
    expect(cell).toMatch(/cursor:\s*pointer/);
    expect(appCore).toMatch(/onclick="openAlmocoModal\(/);
  });
});
