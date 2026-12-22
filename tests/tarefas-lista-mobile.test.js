// Lista de tarefas no celular: cards, nao tabela de 980px rolada.
//
// O Tony gravou em 13/12/2026: na visao Tabela, cada linha mostrava so
// os botoes de acao (Iniciar/Concluir/Editar/Excluir), sem descricao,
// obra nem responsavel. A tabela tem min-width de 980px e, no celular,
// abria rolada ate a coluna Acoes; o conteudo ficava fora da tela.
//
// Correcao: Tarefas saiu do bloco "tabela + scroll horizontal" e segue o
// padrao de cards (movestoque/super admin/trabalhadores sairam em 22/12)
// mobile das outras paginas claras (Presenca/Compras): cada tarefa e um
// card com rotulos (data-label ja existia em todas as celulas de
// conteudo) e as acoes no rodape do card. Desktop inalterado.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const appCore = read("public/js/app_core.js");

const blocoCards = (() => {
  const i = css.indexOf("Lista de tarefas no celular: cards");
  expect(i, "bloco de cards da lista de tarefas existe no CSS").toBeGreaterThan(-1);
  return css.slice(i);
})();

describe("lista de tarefas — cards no mobile", () => {
  it("a tabela perde o min-width de 980px no mobile (card de 100%)", () => {
    expect(blocoCards).toMatch(/@media \(max-width: 768px\)/);
    expect(blocoCards).toMatch(/\.tarefas-page \.tar-table-wrap table \{ min-width: 0; \}/);
  });

  it("tarefas nao esta no bloco de cards das outras tabelas largas", () => {
    const i = css.indexOf("Trabalhadores, Movimentacao de estoque e Super admin no celular: cards");
    const blocoCardsOutras = css.slice(i, css.indexOf("Lista de tarefas no celular: cards"));
    expect(blocoCardsOutras).not.toMatch(/\.tarefas-page \.tar-table-wrap/);
    expect(blocoCardsOutras).toMatch(/\.movestoque-page \.mv-table-wrap table/);
    expect(blocoCardsOutras).toMatch(/\.master-page \.table-wrap table/);
  });

  it("acoes quebram linha dentro do card (nao vazam da tela)", () => {
    expect(blocoCards).toMatch(/\.tarefas-page \.tar-table-wrap \.tarefa-acoes \{ flex-wrap: wrap; \}/);
  });

  it("descricao em destaque e urgencia visivel no card", () => {
    expect(blocoCards).toMatch(/td\[data-label="Descrição"\] b/);
    expect(blocoCards).toMatch(/tr\.tarefa-atrasada \{ border-left: 3px solid var\(--ux-red\); \}/);
  });

  it("render traz data-labels de conteudo (descricao, obra, responsavel, prazo, status)", () => {
    for (const label of ["Obra", "Etapa / Frente", "Descrição", "Responsável", "Status", "Prazo"]) {
      expect(appCore).toContain("data-label=\"" + label + "\"");
    }
  });

  it("desktop mantem a tabela de 980px com scroll no wrapper", () => {
    expect(css).toMatch(/\.tarefas-page \.tar-table-wrap table \{ min-width: 980px; \}/);
  });
});
