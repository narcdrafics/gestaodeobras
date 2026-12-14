// Filtros de data de Medicoes compactos (13/12/2026): o .form-control
// generico (width:100%) fazia De/Ate ocuparem a largura inteira no desktop.
// As datas ficam proporcionais ao conteudo, com rotulo visivel, e no mobile
// seguem no painel recolhivel com alvo de toque de 40px, sem estourar.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('public/css/app.css');
const html = read('public/pages/medicao.html');

describe('MEDICOES — filtros de data compactos', () => {
  it('De/Ate com rotulo visivel, ids e comportamento preservados', () => {
    document.body.innerHTML = html;
    for (const [id, rotulo, aria] of [
      ['med-filter-ini', 'De', 'Data inicial'],
      ['med-filter-fim', 'Até', 'Data final']
    ]) {
      const input = document.getElementById(id);
      expect(input, id).not.toBeNull();
      expect(input.type).toBe('date');
      expect(input.classList.contains('med-date-input')).toBe(true);
      expect(input.getAttribute('onchange')).toBe('renderMedicao()');
      expect(input.getAttribute('aria-label')).toBe(aria);
      const label = input.closest('label.med-date-filter');
      expect(label, id).not.toBeNull();
      expect(label.getAttribute('for')).toBe(id);
      expect(label.querySelector('span').textContent).toBe(rotulo);
      expect(document.getElementById('med-filtros-painel').contains(input)).toBe(true);
    }
  });

  it('desktop: largura proporcional ao conteudo, sem width:100%', () => {
    expect(css).toContain('.medicao-page .med-date-filter { display: inline-flex;');
    expect(css).toContain('.medicao-page .med-date-input { width: 150px; flex: 0 0 150px; min-width: 0;');
  });

  it('mobile: painel recolhivel, toque de 40px e sem overflow', () => {
    const bloco = css.slice(css.indexOf('/* Filtros recolhiveis no mobile'));
    expect(bloco).toContain('.medicao-page .med-date-filter { width: 100%; min-width: 0;');
    expect(bloco).toContain('.medicao-page .med-date-input { width: auto; flex: 1 1 auto; min-width: 0; min-height: 40px;');
  });
});
