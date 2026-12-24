// Pacote 4 da auditoria de UX (13/12/2026), parte 1 — cabeçalho, KPI
// e ação primária únicos. Obras/Estoque migraram de or-/est-heading
// para o ux-heading das páginas claras; os cinco sistemas de KPI
// (kpi-card, or-kpi, est-kpi, med-kpi, od-kpi, fin-kpi solto) viraram
// o componente único ux-kpi/ux-kpis; a ação primária de criação é
// "Nova/Novo X" com ícone add no canto do cabeçalho.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const appCore = read("public/js/app_core.js");
const pagina = (nome) => read(`public/pages/${nome}.html`);

describe("cabeçalho único (ux-heading)", () => {
  it("Obras e Estoque usam ux-heading, breadcrumb, ações e botões ux", () => {
    for (const nome of ["obras", "estoque"]) {
      const html = pagina(nome);
      expect(html).toContain('class="ux-light-page');
      expect(html).toContain('class="ux-heading"');
      expect(html).toContain('class="ux-breadcrumb"');
      expect(html).toContain('class="ux-heading-actions"');
      expect(html).toContain("ux-btn ux-btn-primary");
      expect(html).not.toMatch(/class="(or|est)-heading/);
      expect(html).not.toMatch(/class="(or|est)-btn/);
    }
  });

  it("CSS não tem mais as cópias or-/est- de cabeçalho e botão", () => {
    for (const seletor of [".or-heading", ".est-heading", ".or-breadcrumb", ".est-breadcrumb", ".or-btn {", ".est-btn {"]) {
      expect(css).not.toContain(seletor);
    }
    expect(css).toContain(".ux-heading {");
  });

  it("nenhuma ação/filtro/aba de Obras e Estoque se perdeu na migração", () => {
    const obras = pagina("obras");
    for (const trecho of ["openModal('modal-obra')", 'id="obras-tabs"', 'id="obras-filtro-nome"', 'id="obras-filtros-painel"', 'id="obras-view-grid"', 'id="obras-summary"']) {
      expect(obras).toContain(trecho);
    }
    const estoque = pagina("estoque");
    for (const trecho of ["abrirModalEntrada()", "abrirModalMovimentacao()", "openModal('modal-estoque')", 'id="est-tab-todos"', 'id="est-filtro-busca"', 'id="est-summary"']) {
      expect(estoque).toContain(trecho);
    }
  });
});

describe("KPI único (ux-kpi/ux-kpis)", () => {
  it("containers de KPI das páginas usam ux-kpis", () => {
    expect(pagina("obras")).toContain('class="ux-kpis" id="obras-summary"');
    expect(pagina("estoque")).toContain('class="ux-kpis" id="est-summary"');
    expect(pagina("dashboard")).toContain('class="ux-kpis db-kpis"');
    expect(pagina("hoje")).toContain('class="ux-kpis hj-kpis"');
    expect(pagina("tarefas")).toContain('class="ux-kpis tar-kpis"');
    expect(pagina("financeiro")).toContain('class="ux-kpis fin-kpi-grid"');
    expect(pagina("obra-detalhe")).toContain('class="ux-kpis"');
    expect(pagina("super_admin")).toContain('class="ux-kpis ma-kpis"');
  });

  it("app_core gera só ux-kpi (sem kpi-card/or-kpi/est-kpi/med-kpi/od-kpi)", () => {
    expect(appCore).not.toContain('class="kpi-card');
    expect(appCore).not.toMatch(/class="(or|est|med|od)-kpi/);
    expect(appCore).not.toContain('class="kpi-label"');
    expect(appCore).not.toContain('class="kpi-val');
    expect(appCore).toContain('class="ux-kpi fin-kpi'); // Financeiro mantém o gancho clicável
  });

  it("CSS define as variantes do componente único e aposenta as cópias", () => {
    for (const seletor of [".ux-kpi-val.green", ".ux-kpi-val.red", ".ux-kpi-icon", ".ux-kpi-top", ".ux-kpi-foot", ".ux-kpi-sub", ".ux-kpi-bar.is-dark"]) {
      expect(css).toContain(seletor);
    }
    for (const seletor of [".or-summary", ".est-summary", ".or-kpi", ".est-kpi", ".med-kpi {", ".od-kpi", ".od-bar", ".db-kpi-icon"]) {
      expect(css).not.toContain(seletor);
    }
  });
});

describe("ação primária padronizada", () => {
  it("criação é Nova/Novo X com ícone add nas páginas de lançamento", () => {
    const casos = [
      ["obras", "Nova Obra"], ["estoque", "Novo Material"], ["compras", "Nova Compra"],
      ["orcamento", "Novo Serviço"], ["tarefas", "Nova Tarefa"],
      ["trabalhadores", "Novo Trabalhador"], ["almocos", "Novo Almoço"],
      ["presenca", "Nova Presença"], ["financeiro", "Novo Lançamento"],
      ["movEstoque", "Nova Movimentação"],
    ];
    for (const [nome, rotulo] of casos) {
      const html = pagina(nome);
      expect(html, nome).toContain(`>add</span> ${rotulo}`);
    }
  });

  it("medições não tem botão de adicionar: medição nasce do orçamento", () => {
    expect(pagina("medicao")).not.toContain("Nova Medição");
    expect(pagina("medicao")).not.toContain("openModal('modal-medicao')");
  });

  it("rótulos confusos/antigos saíram", () => {
    expect(pagina("movEstoque")).not.toContain("Nova Mov. (Clássico)");
    expect(pagina("presenca")).not.toContain("Lançar Presença");
    expect(pagina("obras")).not.toContain("Nova obra");
    expect(appCore).not.toContain("Lançar Presença");
  });
});
