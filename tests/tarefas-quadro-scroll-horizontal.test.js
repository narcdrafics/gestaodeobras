// Scroll horizontal do quadro de tarefas (kanban) no celular.
//
// O Tony gravou em 13/12/2026: no celular, as colunas PARA FAZER /
// EM ANDAMENTO ficam lado a lado com a segunda cortada e o quadro nao
// desliza para o lado; a pagina so rola na vertical.
//
// Causa: .tarefas-page .tar-board tinha min-width: 840px junto com
// overflow-x: auto. O contêiner forcado a 840px nunca transborda por
// dentro, entao o overflow dele nunca dispara; quem cortava o excedente
// era o .main (overflow-x: hidden). Colunas alem da primeira ficavam
// inalcancaveis no mobile.
//
// Correcao: sem min-width no quadro (max-width: 100%), colunas mantem o
// minimo de 260px e o excedente rola dentro do proprio quadro, com
// rolagem por toque e snap suave por coluna. Desktop largo inalterado
// (colunas 1fr preenchem). O drag de cartoes e HTML5 draggable, sem
// handler de toque que capture o gesto de scroll.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const appCore = read("public/js/app_core.js");

function bloco(seletor) {
  const i = css.indexOf(seletor);
  expect(i, seletor + " existe no CSS").toBeGreaterThan(-1);
  const j = css.indexOf("}", i);
  return css.slice(i, j);
}

describe("quadro de tarefas — scroll horizontal no mobile", () => {
  it("o quadro nao tem min-width forcando largura maior que a tela", () => {
    const board = bloco(".tarefas-page .tar-board {");
    expect(board).not.toMatch(/min-width:\s*840px/);
    expect(board).toMatch(/max-width:\s*100%/);
    expect(board).toMatch(/overflow-x:\s*auto/);
  });

  it("colunas mantem largura minima legivel e o excedente rola", () => {
    const board = bloco(".tarefas-page .tar-board {");
    expect(board).toMatch(/grid-template-columns:\s*repeat\(3,\s*minmax\(260px,\s*1fr\)\)/);
  });

  it("rolagem por toque suave, sem vazar para a pagina, com snap por coluna", () => {
    const board = bloco(".tarefas-page .tar-board {");
    expect(board).toMatch(/-webkit-overflow-scrolling:\s*touch/);
    expect(board).toMatch(/overscroll-behavior-x:\s*contain/);
    expect(board).toMatch(/scroll-snap-type:\s*x proximity/);
    const col = bloco(".tarefas-page .tar-board .kanban-col {");
    expect(col).toMatch(/scroll-snap-align:\s*start/);
  });

  it("breakpoint mobile mantem colunas de 260px (uma visivel + espiada da proxima)", () => {
    expect(css).toMatch(/@media \(max-width: 720px\) \{[\s\S]*?\.tarefas-page \.tar-board \{ grid-template-columns: repeat\(3, 260px\); \}/);
  });

  it("drag de cartoes continua HTML5 draggable, sem capturar o gesto de toque", () => {
    expect(appCore).toMatch(/draggable="true" ondragstart="onTaskDragStart/);
  });
});
