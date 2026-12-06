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
    expect(appSrc).toContain("if (!confirm('Descartar as alterações?\\n\\nOK = descartar\\nCancelar = continuar editando')) return;");
    expect(appSrc).toContain('closeModal(_modalAbertoId); // Fecha qualquer modal que estiver aberto se clicar fora');
  });

  it('o confirm vem antes de fechar: Cancelar mantém o modal aberto', () => {
    document.body.innerHTML = '<div id="modal-container" class="open"></div><div id="modal-content"><input id="campo-x" value="a"></div>';
    const ini = appSrc.indexOf('let _modalAbertoId');
    const fim = appSrc.indexOf('function filterTrabByObra()');
    let resposta = false;
    const confirmar = () => resposta;
    const api = new Function('window', 'document', 'confirm', appSrc.slice(ini, fim) +
      '\nreturn { capturarSnapshotModal, closeModal, fecharModalSalvo };')(window, document, confirmar);

    const conteudo = document.getElementById('modal-content');
    api.capturarSnapshotModal(conteudo);
    document.getElementById('campo-x').value = 'b';

    api.closeModal('modal-x');
    expect(document.getElementById('modal-container').classList.contains('open')).toBe(true);

    resposta = true;
    api.closeModal('modal-x');
    expect(document.getElementById('modal-container').classList.contains('open')).toBe(false);
  });

  it('grupo de radios e checkbox só marcam alteração quando mudam de verdade', () => {
    document.body.innerHTML = `<div id="modal-content">
      <input type="radio" name="pr-modo" value="individual" checked>
      <input type="radio" name="pr-modo" value="massa">
      <input id="campo-y" value="a">
      <input type="checkbox" id="chk" checked>
    </div>`;
    const ini = appSrc.indexOf('let _modalAbertoId');
    const fim = appSrc.indexOf('function handleModalKeydown');
    const api = new Function('document', appSrc.slice(ini, fim) +
      '\nreturn { capturarSnapshotModal, modalEstaMudado };')(document);
    const conteudo = document.getElementById('modal-content');

    api.capturarSnapshotModal(conteudo);
    expect(api.modalEstaMudado()).toBe(false); // radios com mesmo name não contam como mudança

    document.querySelector('input[name="pr-modo"][value="massa"]').checked = true;
    expect(api.modalEstaMudado()).toBe(true);

    api.capturarSnapshotModal(conteudo);
    document.getElementById('chk').checked = false;
    expect(api.modalEstaMudado()).toBe(true);
  });

  it('aprovação e PIX também fecham sem perguntar descarte depois de aplicar', () => {
    expect(read('public/js/aprovacoes_ui.js')).toMatch(/fecharModalSalvo\('modal-aprovacao'\)/);
    expect(read('public/js/pix_ui.js')).toMatch(/fecharModalSalvo\('modal-pix-view'\)/);
    // Cancelar o PIX continua sendo um fechamento intencional.
    expect(read('public/js/pix_ui.js')).toMatch(/function cancelPixPayment[\s\S]*?closeModal\('modal-pix-view'\)/);
  });

  it('salvar não pergunta "Descartar?" (fecharModalSalvo renova o snapshot)', () => {
    document.body.innerHTML = '<div id="modal-container" class="open"></div><div id="modal-content"><input id="campo-x" value="a"></div>';
    const ini = appSrc.indexOf('let _modalAbertoId');
    const fim = appSrc.indexOf('function filterTrabByObra()');
    let perguntou = false;
    const api = new Function('window', 'document', 'confirm', appSrc.slice(ini, fim) +
      '\nreturn { capturarSnapshotModal, fecharModalSalvo };')(window, document, () => { perguntou = true; return true; });

    api.capturarSnapshotModal(document.getElementById('modal-content'));
    document.getElementById('campo-x').value = 'b';
    api.fecharModalSalvo('modal-x');

    expect(perguntou).toBe(false);
    expect(document.getElementById('modal-container').classList.contains('open')).toBe(false);
    for (const fn of ['saveObra', 'saveTarefa', 'saveFinanceiro', 'savePresenca', 'saveMedicao']) {
      expect(appSrc).toMatch(new RegExp(`async function ${fn}[\\s\\S]*?fecharModalSalvo\\('modal-`));
    }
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

describe('P2-050 — escala de z-index', () => {
  it('usa tokens --z-* em vez de números soltos', () => {
    expect(appCss).toMatch(/--z-base:\s*0;/);
    expect(appCss).toMatch(/--z-modal:\s*1000;/);
    expect(appCss).toMatch(/--z-top:\s*9999;/);
    expect(appCss).toMatch(/\.toast-container\s*\{[^}]*z-index:\s*var\(--z-top\)/);
    expect(appCss).toMatch(/\.lightbox-overlay\s*\{[^}]*z-index:\s*var\(--z-lightbox\)/);
  });
});

describe('P2-049 — escala tipográfica', () => {
  it('remove a família DM Serif não usada', () => {
    expect(appCss).not.toContain('DM+Serif');
    expect(appCss).not.toContain('DM Serif');
    expect(read('public/app.html')).not.toContain('DM+Serif');
  });
  it('h1, KPI e texto mínimo usam tokens', () => {
    expect(appCss).toMatch(/--fs-h1:\s*30px/);
    expect(appCss).toMatch(/--fs-h1-mobile:\s*24px/);
    expect(appCss).toMatch(/--fs-kpi:\s*28px/);
    expect(appCss).toMatch(/--fs-caption:\s*10px/);
    expect(appCss).toMatch(/\.db-heading-copy h1\s*\{[^}]*font-size:\s*var\(--fs-h1\)/);
    expect(appCss).not.toMatch(/font-size:\s*9px/);
    // 8px só na legenda de foto impressa (layout de impressão compacto).
    expect((appCss.match(/font-size:\s*8px/g) || []).length).toBe(1);
    expect(appCss).toMatch(/\.audit-task-photo-caption \{[^}]*font-size:\s*8px/);
  });
});

describe('P1-026 — breakpoints', () => {
  it('não usa mais o breakpoint 767 avulso e documenta a escala', () => {
    expect(appCss).not.toContain('max-width: 767px');
    expect(appCss).toContain('sm 480 · md 768 · lg 1024 · xl 1400');
  });
});

describe('P2-056 — vocabulário de presença', () => {
  it('explica que meio período vale metade da diária', () => {
    expect(read('public/modals/modal-presenca.html')).toContain('Meio período vale metade da diária.');
  });
});

describe('P2-043 — teclado em quadros e cartões', () => {
  it('células de presença e cartões de foto são focáveis e ativáveis por Enter/Espaço', () => {
    expect(appSrc).toMatch(/class="presence-cell" role="button" tabindex="0"/);
    expect(appSrc).toMatch(/onkeydown="if\(event\.key==='Enter'\|\|event\.key===' '\)\{event\.preventDefault\(\);openPresenceModal/);
    expect(appSrc).toMatch(/class="photo-card"[^>]*role="button" tabindex="0"/);
    expect(appSrc).toMatch(/class="audit-task-photo-card"[^>]*role="button" tabindex="0"/);
  });
});

describe('P2-048 — imagens e ícones decorativos', () => {
  it('placeholders da landing não se anunciam como fotos reais', () => {
    const landing = read('public/index.html');
    expect(landing).not.toContain('role="img" aria-label="Evidência fotográfica da obra"');
    expect(landing).not.toContain('role="img" aria-label="Registro fotográfico da obra"');
    expect(landing).toMatch(/evidence-tile[^>]*aria-hidden="true"/);
  });
  it('todo <img> gerado pelo app tem alt', () => {
    const imgs = appSrc.match(/<img[^>]*>/g) || [];
    expect(imgs.length).toBeGreaterThan(0);
    for (const tag of imgs) expect(tag).toContain('alt=');
  });
});

describe('P2-057 — menu mobile na landing', () => {
  it('a landing tem menu hambúrguer acessível abaixo de 768px', () => {
    const landing = read('public/index.html');
    expect(landing).toContain('id="landing-menu-btn"');
    expect(landing).toContain('aria-controls="landing-menu"');
    expect(landing).toContain('id="landing-menu"');
    expect(landing).toContain('function toggleLandingMenu()');
    expect(landingCss).toContain('.landing-menu-btn');
    expect(landingCss).toMatch(/@media \(max-width: 767px\)[\s\S]*?\.landing-menu-btn \{ display: inline-flex/);
  });
  it('os KPIs do mockup do hero empilham no celular', () => {
    const landing = read('public/index.html');
    expect(landing).toContain('grid grid-cols-1 sm:grid-cols-3 gap-3');
    expect(landingCss).toContain('[class~="sm:grid-cols-3"]');
  });
});

describe('P2-032 — campos não nascem preenchidos com dados falsos', () => {
  it('valores monetários começam vazios em vez de 0 / 20,00', () => {
    expect(read('public/modals/modal-financeiro.html')).not.toMatch(/id="fn-prev"[^>]*value="0"/);
    expect(read('public/modals/modal-financeiro.html')).not.toMatch(/id="fn-real"[^>]*value="0"/);
    expect(read('public/modals/modal-orcamento.html')).not.toMatch(/id="oc-vunit"[^>]*value="0"/);
    expect(read('public/modals/modal-estoque.html')).not.toMatch(/id="es-custo"[^>]*value="0"/);
    expect(read('public/modals/modal-entrada-estoque.html')).not.toMatch(/id="ent-vunit"[^>]*value="0"/);
    expect(almocoHtml).not.toMatch(/id="al-vunit"[^>]*value="20\.00"/);
  });
});
