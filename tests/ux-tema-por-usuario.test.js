// Pacote 5 da auditoria de UX (13/12/2026), parte 2 — tema interno
// definido pelo USUARIO do tenant (decisao do Tony). Antes so a empresa
// definia (DB.config.tema) e o tema so mudava casca/modais/toast: as 19
// paginas ux-light continuavam claras. Agora cada usuario escolhe
// claro/escuro/automatico, salvo no perfil com copia local anti-flash;
// sem escolha, comportamento antigo (padrao da empresa).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const dataCore = read("public/js/data_core.js");
const appHtml = read("public/app.html");
const admin = read("public/pages/admin.html");
const rules = JSON.parse(read("database.rules.json"));

describe("ux pacote 5 — preferencia por usuario (data_core)", () => {
  it("valores aceitos e leitura perfil > copia local por uid", () => {
    expect(dataCore).toContain("const TEMAS_USUARIO = ['claro', 'escuro', 'automatico'];");
    expect(dataCore).toContain("sessao.temaPreferido");
    expect(dataCore).toContain("localStorage.getItem(_chaveTemaLocal(sessao.uid))");
    expect(dataCore).toContain("'obrareal_tema_' + (uid || 'anon')");
  });

  it("automatico segue o sistema; sem preferencia nao resolve (padrao da empresa)", () => {
    expect(dataCore).toContain("window.matchMedia('(prefers-color-scheme: dark)')");
    expect(dataCore).toContain("_temaSistemaMql.addEventListener('change', aoMudar)");
  });

  it("definirTemaUsuario aplica, guarda local/sessao e persiste no proprio perfil", () => {
    expect(dataCore).toContain("async function definirTemaUsuario(pref)");
    expect(dataCore).toContain("update({ temaPreferido: pref })");
    expect(dataCore).toContain("window.definirTemaUsuario = definirTemaUsuario;");
  });

  it("loadTheme: escolha do usuario manda, cfg.tema so e o padrao inicial", () => {
    expect(dataCore).toContain(
      "aplicarTemaEfetivo(resolverTemaEfetivo(temaPreferidoUsuario()), cfg.tema);"
    );
    expect(dataCore).not.toContain("if (cfg.tema === 'light')");
  });

  it("aplicarTemaEfetivo sem escolha mantem o comportamento antigo", () => {
    expect(dataCore).toContain("body.classList.toggle('tema-claro', efetivo === 'claro');");
    expect(dataCore).toContain("body.classList.toggle('tema-escuro', efetivo === 'escuro');");
    expect(dataCore).toContain("else body.classList.toggle('light-mode', cfgTema === 'light');");
  });
});

describe("ux pacote 5 — seletor e anti-flash (app.html)", () => {
  it("seletor Claro/Escuro/Automatico na sidebar, acima de Sair", () => {
    expect(appHtml).toContain('data-tema-usuario="claro"');
    expect(appHtml).toContain('data-tema-usuario="escuro"');
    expect(appHtml).toContain('data-tema-usuario="automatico"');
    expect(appHtml).toContain("definirTemaUsuario('automatico')");
    expect(appHtml.indexOf("tema-usuario")).toBeLessThan(appHtml.indexOf("Sair do Sistema"));
  });

  it("script anti-flash le sessao/copia local antes de pintar", () => {
    expect(appHtml).toContain("obrareal_tema_");
    expect(appHtml).toContain("document.body.classList.add('tema-escuro')");
    expect(appHtml).toContain("document.body.classList.add('tema-claro', 'light-mode')");
  });
});

describe("ux pacote 5 — tema escuro cobre o conteudo (app.css)", () => {
  it("superficies claras viraram variaveis na secao ux", () => {
    expect(css).toContain("--ux-surface: #fff;");
    expect(css).toContain("--ux-surface-2: #F8FAFC;");
    expect(css).toContain("--ux-surface-3: #F1F5F9;");
    const secaoUx = css.slice(css.indexOf(".ux-light-page {"));
    expect(secaoUx).not.toMatch(/background:\s*#fff[;\s}]/);
    expect(secaoUx).not.toMatch(/background:\s*#F8FAFC/);
    expect(secaoUx).not.toMatch(/background:\s*#F1F5F9/);
  });

  it("body.tema-escuro remapeia a paleta ux das paginas e da casca", () => {
    expect(css).toContain("body.tema-escuro .ux-light-page {");
    expect(css).toContain("body.tema-escuro.app-shell-ux {");
    expect(css).toContain("--ux-paper: #111318;");
    expect(css).toContain("--ux-surface: #1A1D24;");
    expect(css).toContain("color-scheme: dark;");
  });

  it("body.tema-claro clareia a sidebar (era escura fixa)", () => {
    expect(css).toContain("body.tema-claro.app-shell-ux .sidebar {");
  });
});

describe("ux pacote 5 — admin e rules", () => {
  it("cfg-tema vira tema padrao da empresa, sem forcar quem escolheu", () => {
    expect(admin).toContain("Tema padrão da empresa");
    expect(admin).toContain('id="cfg-tema"');
    expect(admin).toContain("quem ainda não escolheu o próprio tema");
  });

  it("rule valida temaPreferido no perfil sem abrir campos protegidos", () => {
    const perfil = rules.rules.profiles["$uid"];
    expect(perfil.temaPreferido[".validate"]).toContain("'automatico'");
    expect(perfil[".write"]).toContain("newData.child('role').val() === data.child('role').val()");
    expect(perfil[".write"]).toContain("newData.child('tenantId').val() === data.child('tenantId').val()");
  });
});
