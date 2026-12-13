// Prévia do relatório de vistoria no app (13/12/2026): tabelas cortadas e
// texto lavado no mobile/tema escuro. Correção só de tela — a impressão/PDF
// (@media print) não pode mudar.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const css = fs.readFileSync(path.join(root, 'public/css/app.css'), 'utf8');

function bloco(desde, ate) {
  const ini = css.indexOf(desde);
  expect(ini).toBeGreaterThan(-1);
  const fim = css.indexOf(ate, ini);
  expect(fim).toBeGreaterThan(ini);
  return css.slice(ini, fim);
}

describe('prévia do relatório de vistoria em tela', () => {
  const tela = bloco('/* Previa do relatorio de vistoria em tela', '@media (max-width: 1400px)');

  it('regras novas vivem só em @media screen', () => {
    expect(tela).toContain('@media screen {');
    expect(tela).toContain('@media screen and (max-width: 768px)');
    expect(tela).not.toContain('@media print {');
  });

  it('texto das tabelas volta à tinta do documento (papel branco nos dois temas)', () => {
    expect(tela).toContain('.relatorio-page .audit-report .audit-table td');
    expect(tela).toContain('color: #1e293b');
    expect(tela).toContain('.relatorio-page .audit-report .audit-table th');
    expect(tela).toContain('background: #f1f5f9; color: #475569');
    // Cinzas secundários mais escuros em tela que os de impressão.
    expect(tela).toContain('.audit-muted { color: #64748b; }');
  });

  it('tabelas largas rolam dentro da prévia no mobile', () => {
    expect(tela).toContain('.relatorio-page .audit-table-wrap');
    expect(tela).toContain('overflow-x: auto');
    expect(tela).toContain('overscroll-behavior-x: contain');
    expect(tela).toContain('.relatorio-page .audit-table { min-width: 560px; }');
  });

  it('@media print do relatório permanece intacto', () => {
    const print = bloco('@media print {\n  body.audit-print', '/* ==================== ORÇAMENTO');
    expect(print).toContain('.audit-table-wrap { overflow: visible !important; }');
    expect(print).toContain('.audit-table { font-size: 9px; }');
    expect(print).toContain('.audit-table th { font-size: 8px; }');
    expect(print).toContain('@page { margin: 10mm; }');
    // Nenhuma regra da prévia em tela vazou para a impressão.
    expect(print).not.toContain('min-width: 560px');
    expect(print).not.toContain('overscroll-behavior-x');
  });

  it('tons de impressão do documento não mudaram fora da tela', () => {
    // Regras base do documento (valem para impressão) seguem como estavam.
    expect(css).toContain('.audit-muted { color: #94a3b8; font-size: 11px; }');
    expect(css).toContain('.audit-note { margin: 8px 0 0; font-size: 11.5px; color: #64748b; }');
  });
});
