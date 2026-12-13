// Registros de Presenca: contraste dos grupos e cabecalho do quadro.
//
// Video do Tony em 13/12/2026 13:39, depois dos pacotes de UX: os grupos
// dos Registros (ABREU, ALAN, ANDREY...) estavam pretos com o nome quase
// invisivel, enquanto o resto da pagina estava claro. Causa: o cabecalho
// do grupo pintava o fundo inline com var(--bg3), variavel da casca
// generica. Sem escolha de tema e com a empresa em dark, --bg3 vale
// #161616; ja o texto da pagina clara e --ux-ink-800 (#1D2128). Preto
// sobre preto. Almocos/Financeiro ja usam a paleta --ux-* nos grupos;
// Presenca ficou para tras.
//
// O mesmo video mostrava "TRABALHA..." no cabecalho fixo do quadro: o
// thead generico (11px, letter-spacing .07em) nao cabe nos 112px da
// coluna sticky. E a grade mobile tinha width:100% + min-width:582px;
// travar a largura real evita redistribuicao das colunas ao deslizar.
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

function renderPresenca() {
  const inicio = appCore.indexOf("function renderPresenca()");
  const fim = appCore.indexOf("function filterPresenca(", inicio);
  expect(inicio).toBeGreaterThan(-1);
  expect(fim).toBeGreaterThan(inicio);
  return appCore.slice(inicio, fim);
}

describe("registros de presenca — contraste dos grupos", () => {
  it("cabecalho do grupo usa a paleta ux, nao var(--bg3) da casca escura", () => {
    const grupo = bloco(".presenca-page .group-header td {");
    expect(grupo).toMatch(/background:\s*var\(--ux-surface-2\)/);
    expect(grupo).toMatch(/color:\s*var\(--ux-ink-800\)/);
    expect(grupo).not.toMatch(/--bg3/);
    expect(bloco(".presenca-page .group-header:hover td {"))
      .toMatch(/background:\s*var\(--ux-surface-3\)/);
  });

  it("total do grupo usa o verde ux, que acompanha claro/escuro", () => {
    expect(bloco(".presenca-page .pres-group-total {"))
      .toMatch(/color:\s*var\(--ux-green\)/);
  });

  it("render nao pinta fundo inline no grupo e mantem nome/badge/total", () => {
    const render = renderPresenca();
    expect(render).toContain('class="group-header"');
    expect(render).not.toContain("background:var(--bg3)");
    expect(render).toContain('class="pres-group-name"');
    expect(render).toContain('class="badge badge-blue"');
    expect(render).toContain('class="pres-group-total"');
    expect(render).toContain("toggleGroup('${cls}', '${icn}')");
  });

  it("tema escuro remapeia as superficies usadas pelo grupo", () => {
    const escuro = bloco("body.tema-escuro .ux-light-page {");
    expect(escuro).toMatch(/--ux-surface-2:\s*#15181F/);
    expect(escuro).toMatch(/--ux-surface-3:\s*#22262F/);
    expect(escuro).toMatch(/--ux-ink-800:\s*#E2E8F0/);
    expect(escuro).toMatch(/--ux-green:\s*#34D399/);
  });
});

describe("quadro de presenca — cabecalho ao deslizar", () => {
  it("grade mobile com largura real travada de 582px", () => {
    const iMobile = css.indexOf(".presenca-page .pres-quadro { padding: 10px 0; }");
    expect(iMobile).toBeGreaterThan(-1);
    const board = bloco(".presenca-page .presence-board {", iMobile);
    expect(board).toMatch(/width:\s*582px/);
    expect(board).toMatch(/min-width:\s*582px/);
    expect(board).toMatch(/max-width:\s*none/);
    expect(board).toMatch(/table-layout:\s*fixed/);
  });

  it("rotulo TRABALHADOR cabe inteiro na coluna fixa de 112px", () => {
    const iMobile = css.indexOf(".presenca-page .pres-quadro { padding: 10px 0; }");
    const rotulo = bloco(".presenca-page .presence-board thead th.worker-info {", iMobile);
    expect(rotulo).toMatch(/font-size:\s*10px/);
    expect(rotulo).toMatch(/letter-spacing:\s*\.02em/);
    expect(rotulo).toMatch(/white-space:\s*nowrap/);
    expect(rotulo).toMatch(/overflow:\s*visible/);
    expect(appCore).toContain('<th class="worker-info">Trabalhador</th>');
  });

  it("dias e TOTAL nao vazam para a coluna vizinha", () => {
    const iMobile = css.indexOf(".presenca-page .pres-quadro { padding: 10px 0; }");
    expect(bloco(".presenca-page .presence-board thead th:not(.worker-info) {", iMobile))
      .toMatch(/overflow:\s*hidden/);
    const dia = bloco(".presenca-page .presence-board .day-header {", iMobile);
    expect(dia).toMatch(/min-width:\s*0/);
    expect(dia).toMatch(/max-width:\s*100%/);
    expect(dia).toMatch(/overflow:\s*hidden/);
  });
});
