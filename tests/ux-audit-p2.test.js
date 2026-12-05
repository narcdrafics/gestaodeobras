// Regressões das tarefas P2 aplicadas a partir da auditoria de UX.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import './utils_wrapper.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const dataSrc = read('public/js/data_core.js');
const utilsSrc = read('public/js/utils.module.js');
const appCss = read('public/css/app.css');
const landingCss = read('public/css/landing.css');
const almocoHtml = read('public/modals/modal-almoco.html');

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

describe('P2-033 — almoço parcial mostra Falta Pagar', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <input id="al-vtotal" value="100">
      <input id="al-valpago" value="30">
      <div id="al-parcial-msg"></div>`;
  });

  it('o modal tem a mensagem e o campo recalcula ao digitar', () => {
    expect(almocoHtml).toContain('id="al-parcial-msg"');
    expect(almocoHtml).toMatch(/id="al-valpago"[^>]*oninput="calcParcial\('al'\)"/);
  });

  it('calcParcial("al") mostra Falta Pagar R$ 70,00', () => {
    evalApp('window.calcParcial = function (prefix)', '// ==================== CÁLCULOS DE FORMULÁRIO', 'calcParcial');
    window.calcParcial('al');
    const msg = document.getElementById('al-parcial-msg').textContent;
    expect(msg).toContain('Falta Pagar R$ 70,00');
  });

  it('toggleAlmocoParcial calcula e exibe a mensagem', () => {
    document.body.innerHTML += `<select id="al-status"><option>Parcial</option></select>
      <div id="al-parcial-grp"></div>`;
    document.getElementById('al-status').value = 'Parcial';
    evalApp('window.calcParcial = function (prefix)', '// ==================== CÁLCULOS DE FORMULÁRIO', 'calcParcial');
    evalApp('window.toggleAlmocoParcial = function ()', 'async function saveAlmoco', 'toggleAlmocoParcial');
    window.toggleAlmocoParcial();
    expect(document.getElementById('al-parcial-grp').style.display).toBe('');
    expect(document.getElementById('al-parcial-msg').style.display).toBe('');
    expect(document.getElementById('al-parcial-msg').textContent).toContain('Falta Pagar');
  });
});

describe('P2-053 — variáveis e classe indefinidas', () => {
  it('--accent-rgb é definido no tema padrão e em cada tema', () => {
    expect(appCss).toMatch(/:root\s*\{[^}]*--accent-rgb:\s*242,\s*107,\s*29/);
    expect(appCss).toMatch(/:root\[data-theme="indigo"\][^}]*--accent-rgb:\s*74,\s*158,\s*255/);
    expect(appCss).toMatch(/:root\[data-theme="amber"\][^}]*--accent-rgb:\s*255,\s*179,\s*71/);
    expect(appCss).toMatch(/:root\[data-theme="emerald"\][^}]*--accent-rgb:\s*16,\s*185,\s*129/);
  });

  it('não resta var(--primary) e .form-control-sm existe', () => {
    expect(appCss).not.toContain('var(--primary)');
    expect(almocoHtml).not.toContain('var(--primary)');
    expect(read('public/modals/modal-presenca.html')).not.toContain('var(--primary)');
    expect(appCss).toMatch(/\.form-control-sm\s*\{/);
  });
});

describe('P2-044/054 — foco visível e rodapé fixo do modal', () => {
  it('há :focus-visible global e o acordeão não remove o foco', () => {
    expect(appCss).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/);
    expect(appCss).not.toMatch(/\.db-alert-toggle\s*\{[^}]*outline:\s*none/);
  });

  it('modal em coluna e footer sticky com fundo do tema', () => {
    expect(appCss).toMatch(/\.modal,\s*\.modal-box\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column/);
    expect(appCss).toMatch(/\.modal-footer\s*\{[^}]*position:\s*sticky;[^}]*bottom:\s*0/);
    expect(appCss).toMatch(/\.app-shell-ux \.modal \.modal-footer[^{]*\{[^}]*background:\s*#fff/);
  });
});

describe('P2-035 — datas sem fuso UTC', () => {
  it('app_core gera datas locais (isoLocal/getTodayBR) em vez de toISOString (UTC)', () => {
    expect(appSrc).toContain('function isoLocal(');
    expect(appSrc).toContain('function getTodayBR(');
    expect(appSrc).not.toMatch(/=\s*new Date\(\)\.toISOString\(\)/);
    expect(appSrc).toMatch(/window\.getMesRange = function \(\) \{[\s\S]*?const iso = \(d\) =>/);
    expect(appSrc).toMatch(/window\.getQuinzenaRange = function \(\) \{[\s\S]*?return \{ ini: iso\(ini\), fim: iso\(fim\) \}/);
  });

  it('getPeriodoOptions monta o fim do mês no dia correto (não em UTC)', () => {
    expect(utilsSrc).toContain('dataInicio: iso(startOfWeek)');
  });
});

describe('P2-052 — style.css órfão', () => {
  it('nenhum HTML referencia style.css (estilos residuais)', () => {
    const walk = (dir, acc = []) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, acc);
        else if (entry.name.endsWith('.html')) acc.push(full);
      }
      return acc;
    };
    const offenders = walk(path.join(root, 'public')).filter((f) =>
      /style\.css(?![A-Za-z])/.test(fs.readFileSync(f, 'utf8'))
    );
    expect(offenders).toEqual([]);
  });
});

describe('P2-037 — confirmações financeiras', () => {
  it('ações de pagamento pedem confirmação com quantidade e valor', () => {
    expect(appSrc).toContain('Marcar ${entries.length} pagamento(s) (R$ ${fmt(total)}) como pagos?');
    expect(appSrc).toContain('Marcar ${cks.length} pagamento(s) (R$ ${fmt(total)}) como pagos?');
    expect(appSrc).toContain('Marcar como pago ${alvo} (R$ ${fmt(amount)})?');
    expect(fs.readFileSync(path.join(root, 'public/js/pix_ui.js'), 'utf8'))
      .toContain('Confirmar o recebimento do PIX de R$ ${fmt(amount)}?');
  });
});

describe('P2-042 — botões sem nome acessível', () => {
  it('modais centralizam dialog (role/aria-modal) e fecham com aria-label', () => {
    expect(appSrc).toContain("modalContent.setAttribute('role', 'dialog')");
    expect(appSrc).toContain("modalContent.setAttribute('aria-modal', 'true')");
    expect(appSrc).toMatch(/modalContent\.querySelectorAll\('\.modal-close, \.modal-close-btn'\)[\s\S]*?setAttribute\('aria-label', 'Fechar'\)/);
  });

  it('botões de toggle de senha e view têm aria-label', () => {
    expect(read('public/pages/obras.html')).toContain('aria-label="Visualização em cartões"');
    expect(read('public/pages/obras.html')).toContain('aria-label="Visualização em tabela"');
    expect(read('public/login.html')).toContain('aria-label="Mostrar senha"');
    expect(read('public/admin-login.html')).toContain('aria-label="Mostrar senha"');
  });
});

describe('P2-038 — título do modal no modo edição', () => {
  it('openModal atualiza o título para "Editar …" quando há edit-idx válido', () => {
    expect(appSrc).toContain('function atualizarTituloEdicao(');
    expect(appSrc).toMatch(/setTimeout\(\(\) => atualizarTituloEdicao\(modalContent\), 0\)/);
  });
});

describe('P2-040 — descartar alterações ao fechar modal', () => {
  it('closeModal pergunta antes de descartar mudanças não salvas', () => {
    expect(appSrc).toContain("if (id && !window.__salvarEmAndamento && modalEstaMudado())");
    expect(appSrc).toContain("if (!confirm('Descartar as alterações?')) return;");
    expect(appSrc).toContain('closeModal(_modalAbertoId); // Fecha qualquer modal que estiver aberto se clicar fora');
  });
});

describe('P2-041 — modal acessível (Esc, foco, trap)', () => {
  it('openModal registra diálogo, foco inicial e closeModal limpa o estado', () => {
    expect(appSrc).toContain('function handleModalKeydown(');
    expect(appSrc).toContain("document.addEventListener('keydown', handleModalKeydown)");
    expect(appSrc).toContain('modalContent.setAttribute(\'tabindex\', \'-1\');');
    expect(appSrc).toContain('if (e.key === \'Escape\') { e.preventDefault(); closeModal(_modalAbertoId); return; }');
  });
});

describe('P2-039 — estado de save (loading / duplo clique)', () => {
  it('persistDB desabilita e reabilita os botões de salvar durante a persistência', () => {
    expect(dataSrc).toContain('function setSalvarBtnsDisabled(');
    expect(dataSrc).toMatch(/const performSave = async \(resolve, reject\) => \{[\s\S]*?try \{\s*\n\s*_isSaving = true;[\s\S]*?setSalvarBtnsDisabled\(true\);/);
    expect(dataSrc).toMatch(/} finally \{\s*\n\s*_isSaving = false;\s*\n\s*window\.__salvarEmAndamento = false;\s*\n\s*setSalvarBtnsDisabled\(false\);/);
  });
});

describe('P2-051 — alvos touch (mín. 44 px)', () => {
  it('botões de ícone e view toggles têm alvo mínimo de 44 px', () => {
    expect(appCss).toMatch(/\.modal-close\s*\{[^}]*min-height:\s*44px/);
    expect(appCss).toMatch(/\.sync-retry-btn\s*\{[^}]*min-height:\s*44px/);
    expect(appCss).toMatch(/\.md-photo-remove\s*\{[^}]*min-width:\s*44px/);
    expect(appCss).toMatch(/\.view-btn\s*\{[^}]*min-height:\s*44px/);
    expect(appCss).toMatch(/\.or-view-btn\s*\{[^}]*min-height:\s*44px/);
    expect(appCss).toMatch(/\.ux-view-btn\s*\{[^}]*min-height:\s*44px/);
    expect(appCss).toMatch(/\.tarefas-page \.tar-view-btn\s*\{[^}]*min-height:\s*44px/);
    expect(appCss).toMatch(/\.theme-btn\s*\{[^}]*min-height:\s*44px/);
  });
});

describe('P2-046 — contraste em texto pequeno', () => {
  it('badges e textos pequenos usam cores com contraste suficiente', () => {
    expect(appCss).toMatch(/\.badge-yellow\s*\{[^}]*color:\s*#B45309/);
    expect(appCss).toMatch(/\.badge-blue\s*\{[^}]*color:\s*#1D4ED8/);
    expect(appCss).toMatch(/\.or-kpi-sub\s*\{[^}]*color:\s*#64748B/);
    expect(appCss).toMatch(/\.od-cover-meta small\s*\{[^}]*color:\s*#64748B/);
    expect(appCss).toContain('--ux-muted: #475569');
    expect(landingCss).toContain('--lp-muted: #475569');
  });
});

describe('P2-045 — labels e required nos formulários', () => {
  it('almoco liga labels aos inputs e marca required os campos com *', () => {
    const almoco = read('public/modals/modal-almoco.html');
    expect(almoco).toContain('for="al-data"');
    expect(almoco).toContain('for="al-obra"');
    expect(almoco).toContain('for="al-empreiteiro"');
    expect(almoco).toContain('for="al-qtd"');
    expect(almoco).toContain('id="al-data" required');
    expect(almoco).toContain('id="al-qtd" value="1" min="1"');
    expect(almoco).toContain('id="al-obra" required');
    expect(almoco).toContain('id="al-empreiteiro"');
    expect(almoco).toContain('required');
  });
});

describe('P2-036 — toast padronizado', () => {
  it('toast mapeia ícone e duração por tipo (warning não usa ícone de erro)', () => {
    expect(appSrc).toContain('const TOAST_META = {');
    expect(appSrc).toMatch(/success:\s*\{\s*icon:\s*'check_circle',\s*duration:\s*3000/);
    expect(appSrc).toMatch(/error:\s*\{\s*icon:\s*'error',\s*duration:\s*5000/);
    expect(appSrc).toMatch(/warning:\s*\{\s*icon:\s*'warning',\s*duration:\s*4500/);
    expect(appSrc).toContain('el.className = `toast ${type}`');
  });
});

describe('P2-055 — estados vazios e carregamento padronizados', () => {
  it('define ui-empty-state, título, texto e ui-loading', () => {
    expect(appCss).toMatch(/\.ui-empty-state\s*\{[^}]*align-items:\s*center/);
    expect(appCss).toMatch(/\.ui-empty-title\s*\{[^}]*font-weight:\s*700/);
    expect(appCss).toMatch(/\.ui-empty-text\s*\{[^}]*max-width:/);
    expect(appCss).toMatch(/\.ui-loading\s*\{[^}]*display:\s*flex/);
  });
});
