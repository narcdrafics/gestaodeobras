// Quadro de Presença Semanal no celular.
//
// O Tony gravou em 13/12/2026 (~360px): a coluna TOTAL mostrava
// "6d · R$ 420,00" na vertical, letra por letra; cada trabalhador
// ocupava ~1/4 da tela de altura; a coluna do nome tomava ~45% da
// largura, os dias ficavam espremidos e o cabecalho se sobrepunha ao
// deslizar.
//
// Causa: no mobile a grade era forcada a caber na tela
// (min-width: 0 + width: 100% + celulas min-width: 0), entao as 9
// colunas dividiam ~330px e o TOTAL sobrava com poucos pixels — a
// quebra vertical dele e que esticava a altura da linha. A regra
// generica ".presenca-page .table-wrap table { min-width: 0 }" ainda
// anulava qualquer largura propria do quadro.
//
// Correcao (padrao do quadro de Almocos): grade com largura real de
// 582px rolando dentro do container, trabalhador sticky de 112px com
// nome/funcao empilhados e reticencias, dias de 54px com cabecalho em
// duas linhas, TOTAL de 92px em duas linhas (dias e valor), celula de
// 44px e coluna de hoje destacada. Desktop inalterado.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const appCore = read("public/js/app_core.js");
const presencaHtml = read("public/pages/presenca.html");

function bloco(seletor, desde = 0) {
  const i = css.indexOf(seletor, desde);
  expect(i, seletor + " existe no CSS").toBeGreaterThan(-1);
  const j = css.indexOf("}", i);
  return css.slice(i, j);
}

function blocoMobileQuadro() {
  const i = css.indexOf(".presenca-page .pres-quadro { padding: 10px 0; }");
  expect(i, "bloco mobile do quadro de presenca existe").toBeGreaterThan(-1);
  return css.lastIndexOf("@media (max-width: 768px)", i);
}

describe("quadro de presenca semanal — mobile", () => {
  it("container rola por toque sem vazar para a pagina e sem padding lateral no mobile", () => {
    expect(presencaHtml).toContain('id="pres-quadro-semanal" class="pres-quadro"');
    const quadro = bloco(".presenca-page .pres-quadro {");
    expect(quadro).toMatch(/overflow-x:\s*auto/);
    expect(quadro).toMatch(/-webkit-overflow-scrolling:\s*touch/);
    expect(quadro).toMatch(/overscroll-behavior-x:\s*contain/);
    expect(bloco(".presenca-page .pres-quadro {", blocoMobileQuadro())).toMatch(/padding:\s*10px 0/);
  });

  it("trabalhador sticky a esquerda, fundo opaco, nome/funcao empilhados com reticencias", () => {
    const worker = bloco(".presenca-page .presence-board th.worker-info, .presenca-page .presence-board td.worker-info {");
    expect(worker).toMatch(/position:\s*sticky/);
    expect(worker).toMatch(/left:\s*0/);
    expect(worker).toMatch(/background:\s*var\(--ux-surface\)/);
    const nome = bloco(".presenca-page .presence-board .worker-info b,");
    expect(nome).toMatch(/display:\s*block/);
    expect(nome).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("mobile: grade de 582px, trabalhador 112px, dias 54px, TOTAL 92px", () => {
    const iMobile = blocoMobileQuadro();
    const board = bloco(".presenca-page .presence-board {", iMobile);
    expect(board).toMatch(/min-width:\s*582px/);
    expect(board).toMatch(/table-layout:\s*fixed/);
    const dias = bloco(".presenca-page .presence-board th:not(.worker-info):not(.worker-total),", iMobile);
    expect(dias).toMatch(/width:\s*54px/);
    expect(dias).toMatch(/min-width:\s*54px/);
    const worker = bloco(".presenca-page .presence-board th.worker-info, .presenca-page .presence-board td.worker-info {", iMobile);
    expect(worker).toMatch(/width:\s*112px/);
    expect(worker).toMatch(/min-width:\s*112px/);
    expect(worker).toMatch(/max-width:\s*112px/);
    const total = bloco(".presenca-page .presence-board th.worker-total, .presenca-page .presence-board td.worker-total,", iMobile);
    expect(total).toMatch(/display:\s*table-cell/);
    expect(total).toMatch(/width:\s*92px/);
    expect(total).toMatch(/min-width:\s*92px/);
  });

  it("TOTAL em duas linhas (dias e valor), sem quebra vertical", () => {
    const iMobile = blocoMobileQuadro();
    const total = bloco(".presenca-page .presence-board th.worker-total, .presenca-page .presence-board td.worker-total,", iMobile);
    expect(total).toMatch(/word-break:\s*normal/);
    expect(total).toMatch(/overflow-wrap:\s*normal/);
    const partes = bloco(".presenca-page .presence-board .worker-total-days,", iMobile);
    expect(partes).toMatch(/display:\s*block/);
    expect(partes).toMatch(/white-space:\s*nowrap/);
    expect(appCore).toContain('<span class="worker-total-days">${formatarDiasPresenca(workedDays)}d</span><span class="worker-total-value">${fmt(workedValue)}</span>');
  });

  it("a regra generica de cards nao anula a largura do quadro", () => {
    expect(css).toContain(".presenca-page .table-wrap table:not(.presence-board)");
  });

  it("cabecalho do dia em duas linhas e coluna de hoje destacada", () => {
    const header = bloco(".presenca-page .presence-board .day-header {");
    expect(header).toMatch(/flex-direction:\s*column/);
    expect(header).toMatch(/white-space:\s*nowrap/);
    expect(bloco(".presenca-page .presence-board th.pres-hoje {")).toMatch(/background:/);
    expect(bloco(".presenca-page .presence-board tbody td.pres-hoje {")).toMatch(/background:/);
    const inicio = appCore.indexOf("function renderQuadroSemanal()");
    const fim = appCore.indexOf("function openPresenceModal(", inicio);
    const render = appCore.slice(inicio, fim);
    expect(render).toMatch(/hojeStr/);
    expect(render).toMatch(/<th\$\{d\.date === hojeStr \? ' class="pres-hoje"'/);
    expect(render).toMatch(/<td\$\{d\.date === hojeStr \? ' class="pres-hoje"'/);
  });

  it("linha compacta e celula clicavel com alvo de toque de 44px", () => {
    const iMobile = blocoMobileQuadro();
    expect(bloco(".presenca-page .presence-board .presence-cell {", iMobile)).toMatch(/min-height:\s*44px/);
    const celulas = bloco(".presenca-page .presence-board th, .presenca-page .presence-board td {", iMobile);
    expect(celulas).toMatch(/padding:\s*2px/);
    expect(celulas).toMatch(/min-height:\s*0/);
    expect(appCore).toMatch(/onclick="openPresenceModal\('/);
  });
});
