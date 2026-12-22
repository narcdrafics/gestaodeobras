// tests/formularios-ux-modo-condicional.test.js
// Print do Tony (22/12/2026): modal Nova Presença com radios crus, formulário
// individual visível no modo em massa e botão flutuante de e-mail sobre os
// campos. Correção: controle segmentado compartilhado, painel por modo
// (só os campos do modo selecionado), parâmetros compartilhados do lote
// nomeados, e varredura dos demais formulários com a mesma classe.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const css = read('public/css/app.css');
const presenca = read('public/modals/modal-presenca.html');
const almoco = read('public/modals/modal-almoco.html');

function trecho(inicio, fim) {
  const a = appSrc.indexOf(inicio);
  const b = appSrc.indexOf(fim, a);
  expect(a).toBeGreaterThanOrEqual(0);
  expect(b).toBeGreaterThan(a);
  return appSrc.slice(a, b);
}
function el(value = '') {
  return { value, style: {}, disabled: false, placeholder: '', innerHTML: '' };
}

describe('presença — visibilidade condicional por modo', () => {
  function carregar(modo) {
    const els = {
      'pr-indiv-panel': el(), 'pr-massa-grp': el(), 'pr-hextra-grp': el(),
      'pr-dados-hint': el(), 'pr-total': el('150,00'), 'pr-diaria': el('100,00'),
      'pr-funcao': el('Pedreiro')
    };
    const document = {
      querySelector: (sel) => (sel.includes('pr-modo') ? { value: modo } : null),
      getElementById: (id) => els[id] || null
    };
    const codigo = trecho('function togglePresencaModo()', 'function selectAllTrabs(check)');
    const fn = new Function('document', 'filterTrabByObra', 'fillTrabInfo',
      codigo + '\nreturn togglePresencaModo;')(document, () => {}, () => {});
    return { fn, els };
  }

  it('em massa: painel individual some, lista aparece, total/diária/função limpos', () => {
    const { fn, els } = carregar('massa');
    fn();
    expect(els['pr-indiv-panel'].style.display).toBe('none');
    expect(els['pr-massa-grp'].style.display).toBe('');
    expect(els['pr-dados-hint'].style.display).toBe('');
    // H. Extra é parâmetro do lote: visível, sem valor fantasma escondido.
    expect(els['pr-hextra-grp'].style.display).toBe('');
    expect(els['pr-total'].disabled).toBe(true);
    expect(els['pr-total'].value).toBe('');
    expect(els['pr-diaria'].value).toBe('');
    expect(els['pr-funcao'].value).toBe('');
  });

  it('individual: painel individual volta, lista some, total reabilita', () => {
    const { fn, els } = carregar('individual');
    els['pr-indiv-panel'].style.display = 'none';
    els['pr-total'].disabled = true;
    fn();
    expect(els['pr-indiv-panel'].style.display).toBe('');
    expect(els['pr-massa-grp'].style.display).toBe('none');
    expect(els['pr-dados-hint'].style.display).toBe('none');
    expect(els['pr-total'].disabled).toBe(false);
  });

  it('modal usa controle segmentado e painéis nomeados, sem radio cru inline', () => {
    expect(presenca).toContain('class="form-mode-toggle"');
    expect(presenca).toContain('id="pr-indiv-panel"');
    expect(presenca).toContain('id="pr-massa-grp"');
    expect(presenca).toContain('class="form-check-list"');
    expect(presenca).not.toContain('justify-content: center; gap: 12px 20px');
    // Campos individuais dentro do painel individual; data/obra fora dele.
    const painel = presenca.slice(presenca.indexOf('id="pr-indiv-panel"'), presenca.indexOf('id="pr-massa-grp"'));
    for (const id of ['pr-trab', 'pr-funcao', 'pr-diaria', 'pr-total']) {
      expect(painel).toContain(`id="${id}"`);
    }
    expect(painel).not.toContain('id="pr-data"');
    expect(painel).not.toContain('id="pr-entrada"');
  });
});

describe('almoço — visibilidade condicional por modo', () => {
  function carregar(modo) {
    const els = {
      'al-indiv-panel': el(), 'al-massa-grp': el(), 'al-lista-massa': el(),
      'al-dados-hint': el(), 'al-obra': el('OB1')
    };
    const document = {
      querySelector: (sel) => (sel.includes('al-modo') ? { value: modo } : null),
      getElementById: (id) => els[id] || null
    };
    const window = { trabalhadoresDaObra: () => [], trabNaObra: () => true };
    const codigo = trecho('function toggleAlmocoModo()', 'function selectAllAlmoco(check)');
    const fn = new Function('document', 'window', 'DB', 'atualizarDatalistEquipesAlmoco', 'trabNoEscopoAtual',
      codigo + '\nreturn toggleAlmocoModo;')(document, window, { trabalhadores: [] }, () => {}, () => true);
    return { fn, els };
  }

  it('em lote: painel individual some e lista aparece', () => {
    const { fn, els } = carregar('massa');
    fn();
    expect(els['al-indiv-panel'].style.display).toBe('none');
    expect(els['al-massa-grp'].style.display).toBe('');
    expect(els['al-dados-hint'].style.display).toBe('');
  });

  it('individual: painel individual volta e lista some', () => {
    const { fn, els } = carregar('individual');
    fn();
    expect(els['al-indiv-panel'].style.display).toBe('');
    expect(els['al-massa-grp'].style.display).toBe('none');
    expect(els['al-dados-hint'].style.display).toBe('none');
  });

  it('modal usa o mesmo controle segmentado e painéis', () => {
    expect(almoco).toContain('class="form-mode-toggle"');
    expect(almoco).toContain('id="al-indiv-panel"');
    expect(almoco).toContain('class="form-check-list"');
  });
});

describe('trabalhador — diária some no CLT', () => {
  it('toggleTrabCltFields alterna bloco CLT e grupo da diária', () => {
    const els = { 'tr-clt-fields': el(), 'tr-vinculo': el('CLT'), 'tr-diaria-grp': el() };
    const document = { getElementById: (id) => els[id] || null };
    const window = { atualizarHintJornadaClt: () => {} };
    const codigo = trecho('window.toggleTrabCltFields = function ()', '// Escala 5x2');
    new Function('document', 'window', codigo)(document, window);
    window.toggleTrabCltFields();
    expect(els['tr-clt-fields'].style.display).toBe('');
    expect(els['tr-diaria-grp'].style.display).toBe('none');
    els['tr-vinculo'].value = 'Diarista';
    window.toggleTrabCltFields();
    expect(els['tr-clt-fields'].style.display).toBe('none');
    expect(els['tr-diaria-grp'].style.display).toBe('');
  });
});

describe('padrão visual compartilhado e botão flutuante', () => {
  it('CSS define segmentado, check-list, choice e parcial só com tokens', () => {
    for (const trechoCss of ['.form-mode-toggle', '.form-mode-option:has(input:checked)',
      '.form-check-list', '.form-check-item:has(input:checked)', '.form-choice',
      '.form-parcial-msg', 'accent-color: var(--accent)']) {
      expect(css).toContain(trechoCss);
    }
  });

  it('suporte flutuante e cookies somem com modal aberto', () => {
    expect(css).toContain('body:has(.modal-overlay.open) .suporte-float');
    expect(css).toContain('body:has(.modal-overlay.open) .obrareal-cookie-prefs--fixed');
  });

  it('varredura: usuário, cancelamento, lote, upgrade e movimentação no padrão', () => {
    const usuario = read('public/modals/modal-usuario.html');
    expect(usuario).toContain('class="form-check-list"');
    expect(usuario).toContain('class="form-check-item"');
    const cancelar = read('public/modals/modal-cancelar-assinatura.html');
    expect(cancelar).toContain('class="form-choice-list"');
    expect(cancelar).toContain('class="form-choice"');
    const lote = read('public/modals/modal-lote.html');
    expect(lote).toContain('class="form-control"');
    expect(lote).not.toContain('transform:scale(1.2)');
    const upgrade = read('public/modals/modal-upgrade.html');
    expect(upgrade).not.toContain('#10b981');
    expect(upgrade).not.toContain('#0ea5e9');
    const mov = read('public/modals/modal-movimentacao-estoque.html');
    for (const corFixa of ['#333', '#222', '#555', '#1a1a1a', '#6b7280', 'rgba(255,255,255,0.03)']) {
      expect(mov).not.toContain(corFixa);
    }
    for (const f of ['modal-financeiro.html', 'modal-medicao.html']) {
      expect(read('public/modals/' + f)).toContain('form-parcial-msg');
    }
  });

  it('listas geradas por JS usam as classes, sem estilo inline de item', () => {
    expect(appSrc).toContain('class="form-check-item"');
    expect(appSrc).not.toContain('background: rgba(var(--accent-rgb),0.03);padding:4px 8px');
    expect(appSrc).not.toContain('border: 1px solid rgba(255,255,255,0.05);">');
  });
});
