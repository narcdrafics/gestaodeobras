// Lote 3 do redesign: APROVAÇÕES, CONFIGURAÇÕES e PAINEL MASTER.
// UX Pilot é referência de layout; nenhum dado do export entra no app.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('public/css/app.css');

const paginas = {
  aprovacoes: read('public/pages/aprovacoes.html'),
  admin: read('public/pages/admin.html'),
  superAdmin: read('public/pages/super_admin.html')
};

describe('LOTE 3 — shells escopados e contratos preservados', () => {
  it('usa .ux-light-page com classe própria, sem Tailwind CDN nem <style> embutido', () => {
    const classes = {
      aprovacoes: 'ux-light-page aprovacoes-page',
      admin: 'ux-light-page config-page',
      superAdmin: 'ux-light-page master-page'
    };
    for (const [nome, html] of Object.entries(paginas)) {
      expect(html, nome).toContain(`class="${classes[nome]}"`);
      expect(html, nome).not.toContain('cdn.tailwindcss.com');
      expect(html, nome).not.toContain('<style');
    }
    for (const trecho of [
      '.aprovacoes-page, .config-page, .master-page {',
      '.aprovacoes-page .ap-table-wrap',
      '.config-page .kpi-card',
      '.master-page .ma-kpis'
    ]) {
      expect(css, trecho).toContain(trecho);
    }
  });

  it('aprovações: preserva filtros, total e tbody', () => {
    const html = paginas.aprovacoes;
    for (const trecho of [
      'id="aprov-total"', 'id="aprov-status-filter"', 'id="aprov-tipo-filter"',
      'filtrarAprovacoes()', 'id="aprov-tbody"',
      'value="movimentacao_estoque"', 'value="medicao_fechamento"',
      'Toda solicitação expira em <b>15 dias</b>'
    ]) {
      expect(html, trecho).toContain(trecho);
    }
  });

  it('configurações: preserva identidade, plano, subdomínio e usuários', () => {
    const html = paginas.admin;
    for (const trecho of [
      'data-feature="relatorio.marca"', 'data-feature="subdominio"',
      'id="cfg-empresa"', 'id="cfg-slug"',
      "onchange=\"handleFileUpload(this, 'cfg-logo-preview', 'cfg-logo-url')\"",
      'id="cfg-esquema"', 'id="cfg-tema"', 'id="cfg-marca-app"',
      'id="cfg-marca-relatorios"', 'saveConfig()',
      'id="billing-section"', 'id="plan-name"', 'R$ 299,90',
      "startKiwifyCheckout('ilimitado')", 'id="billing-free" style="display:none',
      'id="billing-subdomain" data-feature="subdominio" style="display:none',
      'id="slug-trial-notice"', 'id="subdomain-slug-input"',
      'updateSubdomainSlug()', 'id="usuarios-tbody"',
      "openModal('modal-usuario')"
    ]) {
      expect(html, trecho).toContain(trecho);
    }
  });

  it('configurações: mostra situação da assinatura e ação de gerenciamento', () => {
    const html = paginas.admin;
    for (const trecho of [
      'id="billing-status-text"', 'id="billing-manage"',
      'Gerenciar / cancelar pelo suporte', 'photo_camera'
    ]) {
      expect(html, trecho).toContain(trecho);
    }
    expect(html).not.toContain('shopping_cart');
  });

  it('painel master: preserva Kiwify, auditoria, modais e ações', () => {
    const html = paginas.superAdmin;
    for (const trecho of [
      'id="master-total-tenants"', 'id="master-total-users"',
      'id="master-kiwify-status"', 'changeMasterPassword()',
      'id="master-admins-tbody"', 'addMasterUser()',
      'id="master-tenants-tbody"', 'openNewTenantModal()',
      'id="master-users-tbody"', 'id="webhook-logs-tbody"',
      'renderWebhookLogs()', 'id="master-kiwify-data"',
      "loadKiwifyData('products')", 'id="admin-audit-tbody"',
      'loadAdminAudit()', 'id="modal-master-tenant"',
      'id="modal-create-tenant"', 'id="modal-master-upgrade"',
      'id="modal-master-reset"', 'id="mr-link"', 'id="mu-plano"',
      'masterApplyPlan()', 'masterOpenCheckout()'
    ]) {
      expect(html, trecho).toContain(trecho);
    }
  });

  it('mantém os modais do painel master fora do papel claro', () => {
    document.body.innerHTML = paginas.superAdmin;
    expect(document.querySelectorAll('.master-page')).toHaveLength(2);
    for (const id of [
      'modal-master-tenant', 'modal-create-tenant',
      'modal-master-upgrade', 'modal-master-reset'
    ]) {
      expect(document.getElementById(id), id).not.toBeNull();
      expect(document.querySelector(`.ux-light-page #${id}`), id).toBeNull();
    }
  });

  it('não traz dados fictícios do export para o app', () => {
    const todos = Object.values(paginas).join('\n');
    for (const trecho of [
      'Residencial Vista Serra', 'Galpão Logístico', 'Construtora Horizonte',
      'Ricardo Almeida', '214 fotos', 'R$ 4,82M'
    ]) {
      expect(todos, trecho).not.toContain(trecho);
    }
  });
});

describe('LOTE 3 — montagem no DOM', () => {
  it('todas as páginas montam com seus elementos de dados', () => {
    const esperados = {
      aprovacoes: ['aprov-tbody', 'aprov-status-filter', 'aprov-tipo-filter', 'aprov-total'],
      admin: ['cfg-empresa', 'cfg-slug', 'billing-section', 'usuarios-tbody', 'slug-trial-notice'],
      superAdmin: [
        'master-tenants-tbody', 'master-users-tbody', 'webhook-logs-tbody',
        'admin-audit-tbody', 'mr-link'
      ]
    };
    for (const [nome, ids] of Object.entries(esperados)) {
      document.body.innerHTML = paginas[nome];
      for (const id of ids) {
        expect(document.getElementById(id), `[${nome}] ${id}`).not.toBeNull();
      }
    }
  });
});
