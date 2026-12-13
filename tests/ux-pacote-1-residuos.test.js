// Pacote 1 da auditoria de UX (13/12/2026) — residuos e confianca.
// Login sem depoimento/estatisticas inventadas, GA antigo fora do
// admin-login, arquivos mortos apagados, billing-manage no padrao
// claro, padding inferior global unico e toast acima do flutuante.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const login = read("public/login.html");
const adminLogin = read("public/admin-login.html");
const admin = read("public/pages/admin.html");
const css = read("public/css/app.css");

describe("ux pacote 1 — residuos e confianca", () => {
  it("login nao tem depoimento nem estatisticas inventadas", () => {
    for (const trecho of ["Camila Rocha", "Construtora Horizonte", "operários em campo", "obras ativas", "aprovação rápida", "id=\"testimonial\""]) {
      expect(login, trecho).not.toContain(trecho);
    }
  });

  it("login mostra recursos reais, trial e contato por e-mail", () => {
    expect(login).toContain("30 dias grátis");
    expect(login).toContain("sem cartão de crédito");
    expect(login).toContain("contato@obrareal.com");
    expect(login).toContain("WhatsApp");
  });

  it("admin-login nao carrega o GA antigo", () => {
    expect(adminLogin).not.toContain("G-G67ZEEZ6L3");
    expect(adminLogin).toContain("GTM-PRDC97BH");
  });

  it("arquivos mortos nao existem mais em public/", () => {
    expect(fs.existsSync(path.join(root, "public/css/style.css"))).toBe(false);
    const mortos = fs.readdirSync(path.join(root, "public/js")).filter((f) => f.endsWith(".bak-auth"));
    expect(mortos).toEqual([]);
  });

  it("billing-manage usa a superficie do tema da pagina (claro e escuro)", () => {
    const i = admin.indexOf("id=\"billing-manage\"");
    const bloco = admin.slice(i, admin.indexOf("billing-footer-text", i));
    expect(bloco).toContain("background:var(--ux-surface-2)");
    expect(bloco).toContain("var(--ux-line)");
    expect(bloco).not.toContain("var(--bg2)");
    expect(bloco).not.toContain("color:var(--text)");
  });

  it("padding inferior do flutuante e regra global unica no mobile", () => {
    expect(css).toContain(".app-shell-ux .main { padding: 16px 12px 96px; }");
    expect(css).not.toContain("padding-bottom: 96px");
  });

  it("toast fica acima do botao flutuante de suporte", () => {
    expect(css).toContain(".toast-container { position: fixed; bottom: 82px; right: 20px;");
  });
});
