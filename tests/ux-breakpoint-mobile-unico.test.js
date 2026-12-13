// Pacote 2 da auditoria de UX (13/12/2026), parte 1: breakpoint mobile unico.
// 720px (9 blocos), 767px (2) e 760px (legal.html) eram o mesmo conceito de
// "celular" que o 768px estrutural; entre 721-768px paginas vizinhas ficavam
// em modos diferentes. Unificado em max-width: 768px. Ajustes finos
// (480/520/640) e grades intermediarias (1024+) tem proposito distinto e
// ficam; a landing e mobile-first (min-width) e nao muda.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const appCss = read("public/css/app.css");
const landingCss = read("public/css/landing.css");
const legal = read("public/legal.html");

describe("breakpoint mobile unico (768px)", () => {
  it("app.css nao usa mais 720/767 como breakpoint", () => {
    expect(appCss).not.toMatch(/@media[^{]*max-width:\s*72[0-9]px/);
    expect(appCss).not.toMatch(/@media[^{]*max-width:\s*767px/);
    expect(appCss).not.toMatch(/@media[^{]*max-width:\s*760px/);
  });

  it("legal.html acompanha o mesmo breakpoint", () => {
    expect(legal).not.toContain("max-width:760px");
    expect(legal).toContain("@media(max-width:768px)");
  });

  it("768px e o breakpoint mobile dominante do app", () => {
    const blocos = appCss.match(/@media\s*\(max-width:\s*768px\)/g) || [];
    expect(blocos.length).toBeGreaterThanOrEqual(25);
  });

  it("ajustes finos e grades intermediarias ficam (proposito distinto)", () => {
    for (const bp of ["480px", "1024px", "1180px"]) {
      expect(appCss).toContain("max-width: " + bp);
    }
  });

  it("landing continua mobile-first, sem max-width de celular", () => {
    expect(landingCss).toContain("@media (min-width: 768px)");
    expect(landingCss).not.toMatch(/@media[^{]*max-width:\s*(720|767|768)px/);
  });
});
