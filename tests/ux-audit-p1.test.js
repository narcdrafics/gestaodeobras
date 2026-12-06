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

describe('P1-013 — validação dos campos obrigatórios', () => {
  it('exigir() marca o campo e os save* validam os campos com *', () => {
    const utilsSrc = read('public/js/utils.module.js');
    expect(utilsSrc).toMatch(/const exigir = function/);
    expect(utilsSrc).toContain("el.setAttribute('aria-invalid', 'true')");
    for (const id of ['ob-cod', 'ob-nome', 'tr-cod', 'tr-nome', 'oc-obra', 'oc-etapa', 'oc-desc', 'tf-obra', 'tf-desc', 'cp-obra', 'cp-mat', 'fn-data', 'fn-obra', 'fn-desc']) {
      expect(appSrc).toContain(`exigir('${id}'`);
    }
  });
});

describe('P1-015 — ações rápidas em Hoje', () => {
  it('renderHoje popula #hoje-actions respeitando o papel', () => {
    expect(hojeHtml).toContain('id="hoje-actions"');
    expect(appSrc).toMatch(/const hojeActions = document\.getElementById\('hoje-actions'\)/);
    expect(appSrc).toMatch(/hojeActions\.innerHTML/);
    expect(appSrc).toMatch(/hojeActions[\s\S]{0,400}modal-presenca/);
  });
});

describe('P1-021 — marca do header leva para o início', () => {
  it('brand-container é um botão com destino por papel', () => {
    expect(appHtml).toMatch(/<button[^>]*id="brand-container"[^>]*onclick="showPage\(homePageForRole\(role\)\)"/);
  });
});

describe('P1-022/023 — tabelas no mobile com rótulo', () => {
  it('Aprovações e Master não forçam largura mínima no celular', () => {
    expect(appCss).toMatch(/@media \(max-width: 768px\)[\s\S]*?\.aprovacoes-page \.ap-table-wrap table,[\s\S]*?\.master-page table,[\s\S]*?min-width: 0/);
  });
  it('toda tabela ganha data-label, inclusive via innerHTML direto', () => {
    const utilsSrc = read('public/js/utils.module.js');
    expect(utilsSrc).toContain('new MutationObserver');
    expect(utilsSrc).toMatch(/_labelObserver\.observe\(document\.body, \{ childList: true, subtree: true \}\)/);
  });
});

describe('P1-031 — kanban acessível no toque', () => {
  it('cada cartão oferece "Mover para…" além do arrastar', () => {
    expect(appCss).toContain('.kanban-card-actions .kanban-move-select');
    expect(appSrc).toContain('kanban-move-select');
    expect(appSrc).toMatch(/onchange="moverTarefaStatus\(\$\{t\._idx\}, this\.value\)"/);
  });
});

describe('P1-034 — valor pago não é descartado em silêncio', () => {
  it('Almoço e Financeiro avisam quando o status ajusta o valor pago', () => {
    expect(appSrc).toMatch(/const valpagoDigitado = valpago/);
    expect(appSrc).toMatch(/Valor pago informado \(\$\{fmt\(valpagoDigitado\)\}\) ajustado para/);
  });
});

describe('P1-019 — um nome por tela', () => {
  it('h1 acompanha o rótulo do menu', () => {
    const h1 = (file) => (read(file).match(/<h1>(.*?)<\/h1>/) || [])[1];
    expect(h1('public/pages/hoje.html')).toBe('Hoje');
    expect(h1('public/pages/dashboard.html')).toBe('Dashboard');
    expect(h1('public/pages/almocos.html')).toBe('Almoços');
    expect(h1('public/pages/fotos.html')).toBe('Galeria de Fotos');
    expect(h1('public/pages/movEstoque.html')).toBe('Movimentações');
    expect(h1('public/pages/relatorios.html')).toBe('Relatórios');
    expect(h1('public/pages/admin.html')).toBe('Administração');
    expect(appHtml).toContain('<span>Presença</span>');
    expect(appHtml).not.toContain('Presença (Ponto)');
  });
  it('breadcrumbs usam o mesmo separador e o grupo do menu como pai', () => {
    const paginas = ['admin', 'almocos', 'aprovacoes', 'compras', 'dashboard', 'estoque', 'fotos', 'hoje', 'medicao', 'movEstoque', 'obras', 'orcamento', 'presenca', 'relatorios', 'super_admin', 'tarefas', 'trabalhadores'];
    for (const p of paginas) {
      const linhaBreadcrumb = (read(`public/pages/${p}.html`).match(/.*breadcrumb.*/) || [''])[0];
      expect(linhaBreadcrumb, p).not.toContain('›');
    }
    expect(read('public/pages/hoje.html')).toContain('Principal <span>/</span> <b>Hoje</b>');
    expect(read('public/pages/obras.html')).toContain('Operação <span>/</span> <b>Obras</b>');
    expect(read('public/pages/super_admin.html')).toContain('SaaS Master <span>/</span> <b>Painel Master</b>');
  });
});
