// Regressões da auditoria de UX (docs/auditoria-ux-gestaodeobras-antigravity.md).
// Cada bloco cobre um P0: medição parcial, total ao digitar, presença em massa,
// regra única de presença, rotas, menu aberto, dinheiro pt-BR, teclado e tema.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseMoney, calcularTotalPresenca } from './utils_wrapper.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const appHtml = read('public/app.html');
const authSrc = read('public/js/auth_core.js');
const css = read('public/css/app.css');
const medicaoHtml = read('public/modals/modal-medicao.html');
const presencaHtml = read('public/modals/modal-presenca.html');
const slugOnboarding = read('public/js/slug_onboarding.js');

function evalApp(sliceStart, sliceEnd, name) {
  const start = appSrc.indexOf(sliceStart);
  const end = appSrc.indexOf(sliceEnd, start);
  expect(start, `trecho não encontrado: ${sliceStart}`).toBeGreaterThan(-1);
  expect(end, `fim do trecho não encontrado: ${sliceEnd}`).toBeGreaterThan(start);
  new Function(appSrc.slice(start, end))();
  if (name && typeof window[name] !== 'function') {
    throw new Error(`função ${name} não foi definida`);
  }
}

describe('P0-001/002 — medição parcial e total ao digitar', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <input id="md-qprev" value="10">
      <input id="md-qant" value="0">
      <input id="md-qreal" value="10">
      <input id="md-vunit" value="50">
      <input id="md-qacum">
      <input id="md-qsaldo">
      <input id="md-avanco">
      <input id="md-vtotal">
      <input id="md-valpago" value="100">
      <div id="md-parcial-msg"></div>`;
  });

  it('o modal tem os campos readonly de total e saldo', () => {
    expect(medicaoHtml).toContain('id="md-vtotal"');
    expect(medicaoHtml).toContain('id="md-qsaldo"');
    expect(medicaoHtml).toMatch(/id="md-vtotal"[^>]*readonly|readonly[^>]*id="md-vtotal"/);
    expect(medicaoHtml).toMatch(/id="md-qsaldo"[^>]*readonly|readonly[^>]*id="md-qsaldo"/);
  });

  it('recalcMedicao mostra R$ 500,00 para 10 × R$ 50', () => {
    evalApp('function recalcMedicao()', 'function syncMedicaoRetrabalho()', 'recalcMedicao');
    window.recalcMedicao();
    expect(document.getElementById('md-vtotal').value).toBe('500,00');
  });

  it('R$ 100 pagos em R$ 500 mostram Falta Pagar R$ 400,00 (sem falso quitado/excesso)', () => {
    evalApp('window.calcParcial = function (prefix)', '// ==================== CÁLCULOS DE FORMULÁRIO', 'calcParcial');
    window.calcParcial('md');
    const msg = document.getElementById('md-parcial-msg').textContent;
    expect(msg).toContain('Falta Pagar R$ 400,00');
    expect(msg).not.toContain('quitado');
    expect(msg).not.toContain('excede');
  });
});

describe('P0-003/004 — presença em massa e regra única de presença', () => {
  it('a regra única paga pro-rata, metade no meio período e não paga extra ao informal', () => {
    expect(calcularTotalPresenca(70, 'Falta', 8, 0, '')).toBe(0);
    expect(calcularTotalPresenca(70, 'Presente', 4, 0, '')).toBe(35);
    expect(calcularTotalPresenca(70, 'Presente', 8, 2, '')).toBeCloseTo(96.25, 2);
    expect(calcularTotalPresenca(70, 'Meio período', 4, 2, '')).toBe(35);
    expect(calcularTotalPresenca(70, 'Presente', 8, 2, 'Informal')).toBe(70);
    expect(calcularTotalPresenca(120, 'Presente', 8, 0, '')).toBe(120);
  });

  it('o modo massa mostra função e diária de cada trabalhador', () => {
    expect(appSrc).toContain('t.diaria');
    expect(appSrc).toContain('pr-massa-check');
    expect(appSrc).toMatch(/filterTrabByObra[\s\S]*?t\.diaria/);
  });

  it('savePresenca e a normalização usam a mesma regra', () => {
    expect(appSrc).toMatch(/async function savePresenca[\s\S]*?calcularTotalPresenca/);
    expect(appSrc).toMatch(/function renderPresenca[\s\S]*?calcularTotalPresenca/);
    expect(appSrc).toMatch(/function calcPresenca[\s\S]*?calcularTotalPresenca/);
    expect(appSrc).toMatch(/function calcTotalManual[\s\S]*?calcularTotalPresenca/);
  });

  it('a regra está escrita no formulário', () => {
    expect(presencaHtml).toContain('8h');
    expect(presencaHtml).toMatch(/metade da diária/i);
  });
});

describe('P0-005 — rotas, deep link e histórico', () => {
  it('showPage sincroniza o hash e restaura no popstate', () => {
    expect(appSrc).toContain('history.pushState');
    expect(appSrc).toContain("addEventListener('popstate'");
    expect(appSrc).toMatch(/function pageFromHash/);
  });

  it('auth_core restaura o hash antes da página inicial do papel', () => {
    expect(authSrc).toMatch(/function paginasBloqueadasParaRole/);
    expect(authSrc).toMatch(/window\.paginasBloqueadasParaRole/);
    expect(authSrc).toMatch(/location\.hash[\s\S]*?showPage/);
  });
});

describe('P0-006 — menu aberto na primeira visita', () => {
  it('abre todos os grupos quando ainda não há escolha salva', () => {
    expect(appSrc).toMatch(/localStorage\.getItem\(NAV_GROUP_STORAGE_KEY\)/);
    expect(appSrc).toMatch(/!stored[\s\S]*?setNavGroupState\(cls, true, false\)/);
  });

  it('não depende de style="display:none" no HTML para decidir o estado', () => {
    for (const cls of ['grp-op', 'grp-prod', 'grp-sup', 'grp-fin']) {
      expect(appHtml).toContain(`class="nav-item ${cls}"`);
    }
  });
});

describe('P0-007 — dinheiro pt-BR', () => {
  it('parseMoney entende milhar sem vírgula (2.020 = 2020)', () => {
    expect(parseMoney('2.020')).toBe(2020);
    expect(parseMoney('1.234.567')).toBe(1234567);
    expect(parseMoney('1234.56')).toBe(1234.56);
  });

  it('campos de dinheiro são texto com teclado decimal e máscara', () => {
    for (const id of ['ob-orc', 'tr-diaria', 'fn-prev', 'fn-real', 'es-custo', 'mv-vunit', 'cp-vunit', 'cp-vorc', 'md-vunit', 'pr-diaria', 'al-vunit']) {
      const file = fs.readdirSync(path.join(root, 'public/modals'))
        .map(f => read(`public/modals/${f}`))
        .find(html => html.includes(`id="${id}"`));
      expect(file, id).toBeTruthy();
      const tag = file.slice(file.indexOf(`id="${id}"`) - 220, file.indexOf(`id="${id}"`) + 40);
      expect(tag, id).toMatch(/type="text"/);
      expect(tag, id).toContain('inputmode="decimal"');
      expect(tag, id).toContain('data-money="1"');
    }
  });

  it('os save* usam parseMoney nos valores monetários', () => {
    expect(appSrc).toMatch(/async function saveObra[\s\S]*?parseMoney\(document\.getElementById\('ob-orc'\)/);
    expect(appSrc).toMatch(/async function saveTrabalhador[\s\S]*?parseMoney\(document\.getElementById\('tr-diaria'\)/);
    expect(appSrc).toMatch(/async function saveFinanceiro[\s\S]*?parseMoney\(document\.getElementById\('fn-real'\)/);
    expect(appSrc).toMatch(/async function saveCompra[\s\S]*?parseMoney\(document\.getElementById\('cp-vunit'\)/);
    expect(appSrc).toMatch(/async function saveOrcamento[\s\S]*?parseMoney\(document\.getElementById\('oc-vunit'\)/);
  });
});

describe('P0-008 — navegação por teclado', () => {
  it('itens e grupos do menu são botões com estado acessível', () => {
    expect(appHtml).toContain('<button type="button" class="nav-item"');
    expect(appHtml).toContain('<button type="button" class="nav-section"');
    expect(appHtml).toContain('aria-expanded="true"');
    expect(appSrc).toContain('aria-expanded');
  });
});

describe('P0-009 — um só produto visual', () => {
  it('o acento padrão é #F26B1D e o tema inicial não é esmeralda', () => {
    expect(css).toContain('--accent: #F26B1D;');
    expect(appHtml).not.toContain("current = 'emerald'");
    expect(appHtml).toContain("current = 'orange'");
  });

  it('o modal do app autenticado é claro', () => {
    expect(css).toMatch(/\.app-shell-ux \.modal[^{]*\{[^}]*background:\s*#fff/i);
  });

  it('--text3 existe no tema escuro', () => {
    expect(css).toMatch(/:root\s*\{[\s\S]*?--text3:\s*#888888/);
  });
});

describe('P0-010 — segundo login avisado antes do cadastro', () => {
  it('o modal de slug avisa que o login será repetido no novo endereço', () => {
    expect(slugOnboarding).toMatch(/novo endereço[\s\S]*?(mesmo e-mail|entrar novamente)/i);
  });

  it('o banner de boas-vindas explica o passo a passo', () => {
    expect(slugOnboarding).toMatch(/1\.\s*Anote/i);
    expect(slugOnboarding).toMatch(/2\.\s*Entre/i);
  });
});
