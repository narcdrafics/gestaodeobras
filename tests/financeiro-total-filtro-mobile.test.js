// Total do filtro no mobile (14/12/2026): a linha explicativa
// "Ja adiantado, a compensar na proxima medicao: R$ X" vazava a direita
// do banner porque o small do total herdava white-space: nowrap (pensado
// para o "A pagar R$ X" curto). A frase longa quebra dentro do card, em
// linha propria; o KPI "A pagar" com a mesma frase tambem nao transborda.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('public/css/app.css');
const app = read('public/js/app_core.js');

describe('FINANCEIRO — total do filtro sem transbordo no mobile', () => {
  it('linha explicativa quebra dentro do banner, em linha propria', () => {
    const bloco = css.slice(css.indexOf('/* Banner de total do filtro */'));
    expect(bloco).toContain(
      '.financeiro-page .fin-table-wrap tfoot td:nth-child(2) small.fin-adiantado-compensar {\n' +
      '    flex: 1 1 100%; min-width: 0; white-space: normal; overflow-wrap: break-word;\n' +
      '  }');
  });

  it('"A pagar" curto continua sem quebra ao lado do total', () => {
    expect(css).toContain(
      '.financeiro-page .fin-table-wrap tfoot td:nth-child(2) small {\n' +
      '    font-size: 12px !important; font-weight: 700; white-space: nowrap;\n' +
      '  }');
  });

  it('KPI A pagar com a mesma frase nao transborda o card', () => {
    expect(css).toContain('.financeiro-page .fin-kpi small { min-width: 0; overflow-wrap: break-word; }');
    expect(app).toContain('Já adiantado, a compensar na próxima medição:');
  });
});
