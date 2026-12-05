// Regressões das tarefas P1 aplicadas a partir da auditoria de UX.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const appHtml = read('public/app.html');
const authSrc = read('public/js/auth_core.js');
const appCss = read('public/css/app.css');
const hojeHtml = read('public/pages/hoje.html');
const usuarioHtml = read('public/modals/modal-usuario.html');

describe('P1-011 — guarda central de páginas por papel', () => {
  it('showPage redireciona páginas bloqueadas e auth_core expõe o mapa', () => {
    expect(authSrc).toMatch(/function paginasBloqueadasParaRole/);
    expect(authSrc).toContain('window.paginasBloqueadasParaRole');
    expect(appSrc).toMatch(/window\.paginasBloqueadasParaRole[\s\S]*?bloqueadas\.includes\(id\)/);
  });
});

describe('P1-012 — detalhe da obra só pelo card', () => {
  it('não há item de menu abrindo obra-detalhe sem obra escolhida', () => {
    expect(appHtml).not.toContain("onclick=\"showPage('obra-detalhe')\"");
    expect(appSrc).toContain("'obra-detalhe': renderObraDetalhe");
  });
});

describe('P1-014 — resumo do lançamento de almoço em massa', () => {
  it('saveAlmoco informa salvos e ignorados', () => {
    expect(appSrc).toMatch(/async function saveAlmoco[\s\S]*?ignorado\(s\)/);
    expect(appSrc).toMatch(/async function saveAlmoco[\s\S]*?toast\(resumo/);
  });
});

describe('P1-016 — aba Visão geral da obra tem destino', () => {
  it('visao-geral rola para o cabeçalho da obra', () => {
    expect(appSrc).toMatch(/tab === 'visao-geral'\s*\?\s*'od-cover'/);
  });
});

describe('P1-020 — typos visíveis', () => {
  it('Hoje usa Presença e Presentes; usuário usa Obrigatório', () => {
    expect(hojeHtml).toContain('Presença por obra');
    expect(hojeHtml).not.toContain('Presança');
    expect(hojeHtml).toContain('<th>Presentes</th>');
    expect(usuarioHtml).toContain('Obrigatório');
    expect(usuarioHtml).not.toContain('Obligatório');
  });
});

describe('P1-024/027/028/029 — responsivo a 360 px', () => {
  it('toast, KPI e banners não estouram a viewport', () => {
    expect(appCss).toMatch(/@media \(max-width: 768px\)[\s\S]*?\.toast-container[\s\S]*?left: 12px/);
    expect(appCss).toMatch(/\.kpi-val\s*\{[^}]*clamp\(/);
    expect(appCss).toMatch(/\.trial-banner,[\s\S]*?\.billing-banner\s*\{[^}]*flex-wrap: wrap/);
    expect(appHtml).toContain('viewport-fit=cover');
    expect(read('public/login.html')).toContain('viewport-fit=cover');
    expect(read('public/admin-login.html')).toContain('viewport-fit=cover');
  });
});

describe('P1-030 — backdrop do menu mobile', () => {
  it('menu aberto bloqueia o conteúdo atrás', () => {
    expect(appHtml).toContain('id="sidebar-backdrop"');
    expect(appCss).toContain('body.sidebar-open .sidebar-backdrop');
    expect(read('public/js/data_core.js')).toContain("classList.toggle('sidebar-open'");
  });
});
