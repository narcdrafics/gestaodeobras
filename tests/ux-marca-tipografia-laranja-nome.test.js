// Pacote 5 da auditoria de UX (13/12/2026), parte 1 — marca.
// Decisoes do Tony: tipografia da landing, laranja unico, nome ObraReal.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const css = read("public/css/app.css");
const landing = read("public/css/landing.css");

function arquivos(dir, exts) {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...arquivos(rel, exts));
    else if (exts.some((x) => e.name.endsWith(x))) out.push(rel);
  }
  return out;
}
const publicos = arquivos("public", [".html", ".js", ".css"]);
const funcoes = arquivos("functions", [".js"]);

describe("ux pacote 5 — tipografia da landing em tudo", () => {
  it("app usa Inter (texto) + Manrope (display), sem DM Sans/DM Serif", () => {
    expect(css).toContain("--font-main: 'Inter', system-ui");
    expect(css).toContain("--font-display: 'Manrope', 'Inter', system-ui, sans-serif;");
    for (const rel of publicos) {
      const t = read(rel);
      // comentario de aposentadoria no app.css e a unica mencao permitida
      const semComentario = t.replace("DM Sans/DM Serif aposentadas", "");
      expect(semComentario, rel).not.toContain("DM Sans");
      expect(semComentario, rel).not.toContain("DM Serif");
      expect(semComentario, rel).not.toContain("DM+Sans");
      expect(semComentario, rel).not.toContain("DM+Serif");
    }
  });
  it("carregamento de fonte do app = landing (Inter/Manrope) + mono de codigo", () => {
    for (const rel of ["public/app.html", "public/admin-login.html"]) {
      expect(read(rel), rel).toContain("family=Inter:wght@400;500;600;700;800&family=Manrope:wght@600;700;800");
    }
    expect(landing).toContain("--lp-font: 'Inter', system-ui, sans-serif;");
    expect(landing).toContain("--lp-display: 'Manrope', 'Inter', sans-serif;");
  });
  it("numeros tabulares em tabelas e valores", () => {
    expect(css).toContain("table, .ux-kpi-val, .kpi-val, .fin-card-val { font-variant-numeric: tabular-nums; }");
  });
});

describe("ux pacote 5 — um laranja so", () => {
  it("token unico --brand e o safety da landing; derivados apontam para ele", () => {
    expect(landing).toContain("--lp-safety: #F26B1D; --lp-safety-dark: #D9560C;");
    expect(css).toContain("--brand: #F26B1D;");
    expect(css).toContain("--brand-dark: #D9560C;");
    expect(css).toContain("--accent: var(--brand);");
    expect(css).toContain("--accent-hover: var(--brand-dark);");
    expect(css).toContain("--ux-safety: var(--brand);");
    expect(css).not.toContain("--ux-safety: #");
  });
  it("laranja antigo aposentado em public/ e functions/", () => {
    for (const rel of [...publicos, ...funcoes]) {
      const t = read(rel).toUpperCase();
      expect(t, rel).not.toContain("#FF6B35");
      expect(t, rel).not.toContain("#E55A25");
      expect(t, rel).not.toContain("255,107,53");
      expect(t, rel).not.toContain("255, 107, 53");
    }
  });
});

describe("ux pacote 5 — nome ObraReal", () => {
  it("zero 'Obra Real' visivel em public/ e functions/ (mensagens)", () => {
    for (const rel of [...publicos, ...funcoes]) {
      expect(read(rel), rel).not.toContain("Obra Real");
      expect(read(rel), rel).not.toContain("Obra%20Real");
    }
  });
  it("titulos e marca usam ObraReal", () => {
    expect(read("public/index.html")).toContain("<title>ObraReal — Gestão profissional de obras</title>");
    expect(read("public/app.html")).toContain("<title>ObraReal - Gestão Profissional de Obras</title>");
    expect(read("public/login.html")).toContain("<title>Entrar — ObraReal</title>");
  });
});
