// Defeito 17/12/2026 (tenant QA): item de estoque sem entrada/saida
// renderizava "undefined" em QTD. ENTRADA/SAIDA e saldo 0/SEM ESTOQUE.
// Campo ausente tem que virar 0 na tela, e o status deriva do saldo real.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { calcSaldo, estoqueStatus } from "./utils_wrapper.js";

const root = path.resolve(import.meta.dirname, "..");
const js = fs.readFileSync(path.join(root, "public/js/app_core.js"), "utf8");

describe("estoque — sem undefined, saldo e status do saldo real", () => {
  it("item sem entrada/saida: saldo 0 e SEM ESTOQUE, sem NaN", () => {
    const item = { cod: "ESTQA3", mat: "Aco QA 10mm", min: 5, unid: "kg", obra: "OBQA2" };
    expect(calcSaldo(item)).toBe(0);
    expect(estoqueStatus(item)).toBe("SEM ESTOQUE");
  });

  it("saldo acima do minimo e NORMAL; abaixo e CRITICO", () => {
    expect(estoqueStatus({ entrada: 50, saida: 0, min: 10 })).toBe("NORMAL");
    expect(calcSaldo({ entrada: 50, saida: 0, min: 10 })).toBe(50);
    expect(estoqueStatus({ entrada: 3, saida: 0, min: 10 })).toBe("CRÍTICO");
    expect(calcSaldo({ entrada: 3, saida: 0, min: 10 })).toBe(3);
  });

  it("renderEstoque nao imprime campo bruto: entrada/saida/minimo com fallback 0", () => {
    expect(js).toContain("const entrada = parseFloat(e.entrada) || 0;");
    expect(js).toContain("const saida = parseFloat(e.saida) || 0;");
    expect(js).toContain("<td data-label=\"Estq. Mín.\">${minimo}</td><td data-label=\"Qtd. Entrada\">${entrada}</td><td data-label=\"Qtd. Saída\">${saida}</td>");
    expect(js).not.toContain("<td>${e.min}</td><td>${e.entrada}</td><td>${e.saida}</td>");
  });

  it("movimentacao sobre item sem entrada/saida nao gera NaN", () => {
    expect(js).not.toContain("e.entrada += qtd");
    expect(js).not.toContain("e.saida += qtd");
    expect(js).toContain("e.entrada = (parseFloat(e.entrada) || 0) + qtd;");
    expect(js).toContain("e.saida = (parseFloat(e.saida) || 0) + qtd;");
  });
});
