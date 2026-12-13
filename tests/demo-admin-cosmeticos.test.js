// tests/demo-admin-cosmeticos.test.js
// Cosméticos da tela de admin da demo (vídeo do Tony, 2026-12-09):
// 1) campo de adicionar número do WhatsApp não pode parecer preenchido;
// 2) tenant demo mostra "Demonstração" no plano, sem contagem de 30 dias;
// 3) caixas "Limite Obras"/"Acessos Internos" legíveis na página clara.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const adminHtml = read('public/pages/admin.html');
const dataCore = read('public/js/data_core.js');

const slice = (src, inicio, fim) => {
  const i = src.indexOf(inicio);
  const j = fim ? src.indexOf(fim, i) : src.length;
  if (i === -1 || j === -1) throw new Error('marcador não encontrado: ' + inicio);
  return src.slice(i, j);
};

describe('WhatsApp — campo de adicionar número vazio, sem parecer cadastrado', () => {
  it('o input não tem value e o placeholder é um formato genérico, não o número de suporte', () => {
    const tag = adminHtml.match(/<input[^>]*id="wa-numero-input"[^>]*>/);
    expect(tag, 'input wa-numero-input existe').not.toBeNull();
    expect(tag[0]).not.toContain('value=');
    expect(tag[0]).toContain('placeholder="(DDD) 99999-9999"');
    expect(adminHtml).not.toContain('placeholder="(98) 98526-2006"');
  });

  it('o exemplo acima do campo é genérico e o número do negócio não é publicado', () => {
    expect(adminHtml).toContain('por exemplo <b>(98) 99999-9999</b>');
    expect(adminHtml).not.toContain('98526-2006');
  });
});

describe('Plano e Faturamento — caixas de limite legíveis na página clara', () => {
  it('as duas caixas usam a superficie do tema com borda, nunca var(--bg2) escuro nem branco fixo', () => {
    const caixas = adminHtml.match(/background: var\(--ux-surface-2\); border: 1px solid var\(--ux-line\); padding: 8px; border-radius: 6px;/g);
    expect(caixas, 'duas caixas na superficie do tema').toHaveLength(2);
    const bloco = slice(adminHtml, 'Plano Atual:', 'id="billing-free"');
    expect(bloco).not.toContain('var(--bg2)');
    expect(bloco).toContain('id="limit-obras"');
    expect(bloco).toContain('id="limit-usr"');
  });
});

// Avalia só renderBillingSection (+ getPlanLimits), com document/window/DB mockados.
function makeBilling(db) {
  const src =
    'const PLAN_DEFAULTS = { obras: 1, usuarios: 1, trabalhadores: 9999 };\n' +
    slice(dataCore, 'function getPlanLimits()', '/**\n * Capacidades do plano atual') +
    slice(dataCore, '// ==================== CANCELAMENTO / RETENÇÃO DA ASSINATURA', '/**\n * Popula a seção de billing') +
    slice(dataCore, 'function renderBillingSection()', 'async function updateSubdomainSlug');
  const els = {};
  const documentMock = {
    getElementById: (id) => {
      if (!els[id]) els[id] = { style: {}, innerHTML: '', textContent: '' };
      return els[id];
    }
  };
  const windowMock = { OBRA_PLANOS: {} };
  const factory = new Function('window', 'document', 'DB', '_currentTenantId',
    'CURRENT_TENANT_ID', 'firebase', '_getBillingSessionUser', '_sessionRole', 'openModal',
    src + '\nreturn renderBillingSection;');
  const renderBillingSection = factory(windowMock, documentMock, db, db.tenantId || '',
    db.tenantId || '', undefined, () => ({ role: 'admin' }), (u) => u.role, async () => {});
  return { renderBillingSection, els };
}

const demoDb = () => ({
  demo: true,
  plano: 'free_trial',
  billingState: 'somente_leitura',
  tenantId: 'demonstracao',
  trialExpiracao: Date.now() + 30 * 86400000,
  config: { limiteObras: 1, limiteUsuarios: 1, slug: 'demonstracao' }
});

describe('renderBillingSection — rótulo do plano na demo', () => {
  it('tenant demo mostra "Demonstração", sem "Período de Teste" nem contagem de dias', () => {
    const { renderBillingSection, els } = makeBilling(demoDb());
    renderBillingSection();
    expect(els['plan-name'].innerHTML).toContain('Demonstração');
    expect(els['plan-name'].innerHTML).not.toContain('Período de Teste');
    expect(els['plan-name'].innerHTML).not.toContain('30 dias');
    // textContent recebe número no mock (no DOM vira string); normaliza aqui.
    expect(String(els['limit-obras'].textContent)).toBe('1');
    expect(String(els['limit-usr'].textContent)).toBe('1');
  });

  it('tenant demo continua "Demonstração" mesmo com outro plano base', () => {
    const db = demoDb();
    db.plano = 'pro';
    db.config = { limiteObras: 5, limiteUsuarios: 5 };
    const { renderBillingSection, els } = makeBilling(db);
    renderBillingSection();
    expect(els['plan-name'].innerHTML).toContain('Demonstração');
    expect(els['plan-name'].innerHTML).not.toContain('Pro');
  });

  it('tenant normal em teste grátis mantém "Período de Teste (30 dias)"', () => {
    const db = {
      plano: 'free_trial',
      tenantId: 'teste1',
      trialExpiracao: Date.now() + 30 * 86400000,
      config: {}
    };
    const { renderBillingSection, els } = makeBilling(db);
    renderBillingSection();
    expect(els['plan-name'].innerHTML).toContain('Período de Teste (30 dias)');
    expect(els['plan-name'].innerHTML).not.toContain('Demonstração');
  });
});
