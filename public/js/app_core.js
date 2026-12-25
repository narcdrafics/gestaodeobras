// ==================== HELPERS ====================
let currentEditIdx = -1; // Global variable to identify if we are creating new (-1) or editing an existing record.

// ==================== ESCOPO DE OBRAS DA SESSÃO ====================
// Presença, Almoços e Funcionários só mostram dados das obras do usuário logado
// e dos trabalhadores vinculados a elas. null = acesso a todas as obras.
function escopoObrasDaSessao() {
  let sessao = {};
  try { sessao = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}') || {}; } catch (e) { }
  const role = sessao.role === 'mestre' ? 'encarregado' : (sessao.role || 'admin');
  if (typeof window.getObrasPermitidas !== 'function') return null;
  const usuarios = (typeof DB !== 'undefined' && DB && DB.usuarios) || [];
  return window.getObrasPermitidas(usuarios, sessao.email || sessao.username, role);
}
window.escopoObrasDaSessao = escopoObrasDaSessao;

function obraNoEscopoAtual(obra) {
  return typeof window.obraNoEscopo === 'function'
    ? window.obraNoEscopo(obra, escopoObrasDaSessao())
    : true;
}

function trabNoEscopoAtual(trabalhador) {
  return typeof window.trabNoEscopo === 'function'
    ? window.trabNoEscopo(trabalhador, escopoObrasDaSessao())
    : true;
}

function trabsNoEscopoAtual(lista) {
  const itens = (lista || []).filter(Boolean);
  return typeof window.trabalhadoresNoEscopo === 'function'
    ? window.trabalhadoresNoEscopo(itens, escopoObrasDaSessao())
    : itens;
}

/**
 * Popula os selects de obra de um modal. Admin vê o dropdown com todos os códigos;
 * quem tem uma única obra permitida já recebe o código selecionado e o campo travado.
 */
function prepararSelectsDeObra(modalContent) {
  if (!modalContent) return null;
  const escopo = escopoObrasDaSessao();
  const obrasVisiveis = (DB.obras || []).filter(o => obraNoEscopoAtual(o.cod));
  const codigoUnico = Array.isArray(escopo) && escopo.length === 1 ? String(escopo[0]) : null;
  if (codigoUnico && !obrasVisiveis.some(o => String(o.cod) === codigoUnico)) {
    obrasVisiveis.push({ cod: codigoUnico, nome: codigoUnico });
  }
  const opcoesObra = obrasVisiveis
    .map(o => `<option value="${o.cod}">${o.cod} — ${o.nome}</option>`).join('');

  const obraSelects = modalContent.querySelectorAll('select[id$="-obra"], select[id^="pr-obra"], select[id^="fn-obra"], select[id^="cp-obra"], select[id^="md-obra"], select[id^="tf-obra"], select[id^="es-obra"], select[id^="mv-obra"], select[id^="oc-obra"]');
  obraSelects.forEach(sel => {
    sel.innerHTML = opcoesObra;
    if (codigoUnico && [...(sel.options || [])].some(o => o.value === codigoUnico)) {
      sel.value = codigoUnico;
      if (typeof sel.dispatchEvent === 'function' && typeof Event === 'function') {
        sel.dispatchEvent(new Event('change'));
      }
      sel.disabled = true;
    }
  });

  const trObrasEl = document.getElementById('tr-obras');
  if (trObrasEl) {
    trObrasEl.innerHTML = opcoesObra;
    if (codigoUnico) {
      Array.from(trObrasEl.options || []).forEach(o => { o.selected = o.value === codigoUnico; });
      trObrasEl.disabled = true;
    }
    if (typeof syncTrabObrasHint === 'function') syncTrabObrasHint();
  }
  return codigoUnico;
}
window.prepararSelectsDeObra = prepararSelectsDeObra;

/** Lê as obras do formulário de trabalhador (multi-select; texto legado como fallback). */
function lerObrasDoFormTrabalhador() {
  const el = document.getElementById('tr-obras');
  if (!el) return '';
  if (el.multiple && el.selectedOptions) {
    return Array.from(el.selectedOptions).map(o => o.value).filter(Boolean).join(', ');
  }
  return el.value || '';
}
window.lerObrasDoFormTrabalhador = lerObrasDoFormTrabalhador;

function syncTrabObrasHint() {
  const el = document.getElementById('tr-obras');
  const hint = document.getElementById('tr-obras-hint');
  if (!hint) return;
  const qtd = el && el.selectedOptions ? el.selectedOptions.length : 0;
  hint.textContent = qtd
    ? `${qtd} obra(s) selecionada(s).`
    : 'Selecione uma ou mais obras (Ctrl/Cmd + clique).';
}
window.syncTrabObrasHint = syncTrabObrasHint;

// Filtro de obra por tela. `DB` já chega filtrado pelo escopo do usuário; este
// seletor adicional garante que, mesmo para admin, uma tela aberta para a obra A
// nunca liste trabalhadores/registros da obra B. Sem seleção = "Todas" (o escopo
// do usuário continua valendo). Vazio nunca significa "todas as obras" em vínculo
// de trabalhador: só um registro explicitamente vinculado aparece.
function popularFiltroObra(id, opcoes = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  const esc = (v) => window.escHtml ? window.escHtml(String(v == null ? '' : v)) : String(v == null ? '' : v);
  const selecionada = String(el.value || '');
  const placeholder = opcoes.placeholder || 'Todas as obras';
  const comNome = opcoes.comNome !== false;
  el.innerHTML = `<option value="">${esc(placeholder)}</option>` +
    (DB.obras || []).map(o => {
      const cod = esc(o && o.cod);
      const nome = esc(o && o.nome);
      return `<option value="${cod}">${comNome && nome ? `${cod} — ${nome}` : cod}</option>`;
    }).join('');
  // Repopular não pode resetar a obra escolhida pelo usuário ao trocar o filtro.
  if (selecionada && [...el.options].some(o => o.value === selecionada)) el.value = selecionada;
}

function obraFiltroTela(id) {
  const el = document.getElementById(id);
  return el ? String(el.value || '').trim() : '';
}

function trabalhadoresDaObraTela(codigo) {
  if (!codigo) return DB.trabalhadores || [];
  if (typeof window.trabalhadoresDaObra === 'function') return window.trabalhadoresDaObra(DB, codigo);
  return (DB.trabalhadores || []).filter(t => codigosObraSimples(t && t.obras).includes(String(codigo)));
}

function codigosObraSimples(valor) {
  if (Array.isArray(valor)) return valor.flatMap(codigosObraSimples);
  if (valor && typeof valor === 'object') return codigosObraSimples(valor.cod || valor.obra || valor.obraDestino);
  return String(valor == null ? '' : valor).split(/[,;|]/).map(s => s.trim()).filter(Boolean);
}

/** Fotos de um registro, aceitando o formato antigo (photoUrl) e o novo (photos). */
function fotosDeRegistro(registro) {
  if (!registro) return [];
  const lista = Array.isArray(registro.photos) ? registro.photos : (registro.photoUrl ? [registro.photoUrl] : []);
  const vistas = new Set();
  return lista.map(u => String(u == null ? '' : u).trim()).filter(u => {
    if (!u || vistas.has(u)) return false;
    vistas.add(u);
    return true;
  });
}

/** Abre a foto do cartão sem interpolar a URL dentro do atributo onclick. */
function abrirFotoCard(card) {
  const alvo = card && card.querySelector('[data-photo]');
  if (alvo && alvo.dataset.photo) openLightbox(alvo.dataset.photo);
}

/** Substitui uma miniatura quebrada por um aviso, sem deixar espaço em branco. */
function fotoErro(img) {
  if (!img || img.dataset.erro === '1') return;
  img.dataset.erro = '1';
  const aviso = document.createElement('div');
  aviso.className = 'photo-card-erro';
  aviso.textContent = 'Imagem indisponível';
  img.replaceWith(aviso);
}

/** Datalist de equipes do almoço: apenas trabalhadores da obra selecionada. */
function atualizarDatalistEquipesAlmoco() {
  const dlist = document.getElementById('list-equipes');
  if (!dlist) return;
  const osel = document.getElementById('al-obra');
  const trabalhadores = trabalhadoresDaObraTela(osel ? osel.value : '');
  const equipes = [...new Set(trabalhadores.map(t => t.equipe).filter(e => e && e !== 'Própria'))];
  const nomes = trabalhadores.map(t => t.nome).filter(Boolean);
  dlist.innerHTML = [...new Set([...equipes, ...nomes])].map(e => `<option value="${window.escHtml ? window.escHtml(String(e)) : e}">`).join('');
}

window.popularFiltroObra = popularFiltroObra;
window.fotosDeRegistro = fotosDeRegistro;
window.abrirFotoCard = abrirFotoCard;
window.fotoErro = fotoErro;
window.obraFiltroTela = obraFiltroTela;
window.trabalhadoresDaObraTela = trabalhadoresDaObraTela;
window.atualizarDatalistEquipesAlmoco = atualizarDatalistEquipesAlmoco;



// ==================== SYSTEM GLOBALS (ANTI-REFERENCE ERROR) ====================
// Cria 'stubs' para evitar que saves de uma página "crachem" tentando dar reload em UI de outra página
window.renderDashboard = window.renderDashboard || function () {
  // Os números vêm prontos de calcDashboardResumo (utils.module.js); aqui só desenhamos.
  let role = 'admin';
  try { role = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}').role || 'admin'; } catch (e) { }
  // Sessões antigas podem ainda carregar o alias `mestre`.
  if (role === 'mestre') role = 'encarregado';

  // Módulos pela matriz editável (override do RH vence); sem catálogo,
  // volta à regra antiga (RH só vê o que o admin habilitou no cadastro).
  let modulosRhSessao = null;
  try { modulosRhSessao = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}').modulosPermitidos || null; } catch (e) { }
  const catalogoPerm = window.PERMISSOES_ROLES;
  const configPerm = (typeof DB !== 'undefined' && DB && DB.config
    && DB.config.permissoesRoles) || null;
  const podeModulo = (modulo) => catalogoPerm
    ? catalogoPerm.moduloEfetivo(role, modulo, {
        config: configPerm,
        modulosRh: role === 'rh' ? modulosRhSessao : null
      })
    : (modulo === 'presenca' || modulo === 'tarefas')
      ? (['admin', 'super_admin', 'engenheiro', 'encarregado'].includes(role)
        || (role === 'rh' && !!(modulosRhSessao && modulosRhSessao[modulo] === true)))
      : role !== 'rh' || !!(modulosRhSessao && modulosRhSessao[modulo] === true);
  // Leitura do dashboard preserva o histórico sem config (F3): engenheiro
  // e comprador viam custos/compras mesmo sem escrever nesses módulos.
  // Boolean explícito na matriz manda: revogar esconde, conceder mostra.
  const configModulo = (modulo) => (configPerm && configPerm[role]
    && typeof configPerm[role][modulo] === 'boolean')
    ? configPerm[role][modulo] : undefined;
  const podeCustos = catalogoPerm
    ? (podeModulo('financeiro')
      || ((role === 'engenheiro' || role === 'comprador')
        && configModulo('financeiro') !== false))
    : role !== 'encarregado' && podeModulo('financeiro');
  const podeCompras = catalogoPerm
    ? catalogoPerm.menuVisivel(role, 'compras', {
        config: configPerm,
        modulosRh: role === 'rh' ? modulosRhSessao : null
      })
    : role !== 'encarregado' && podeModulo('compras');

  const { hoje, kpis, linhas, alertas, tarefas: resumoTarefas } =
    window.calcDashboardResumo(DB, null, role, modulosRhSessao);
  const esc = window.escHtml;

  // Helpers locais: este trecho é isolado nos testes, então nada pode vir de
  // outras funções do app_core.js além dos utilitários já expostos no window.
  const num = (v) => {
    if (typeof window.parseMoney === 'function') return window.parseMoney(v);
    const n = parseFloat(String(v == null ? '' : v).replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  };
  const pctWidth = (v) => Math.max(0, Math.min(100, Number(v) || 0)).toFixed(1) + '%';
  const urlSegura = (v) => {
    const s = String(v == null ? '' : v);
    if (typeof window.auditSafeImage === 'function') return window.auditSafeImage(s);
    return /^(https?:\/\/|data:image\/)/i.test(s) ? s : '';
  };
  const fotosDoRegistro = (reg) => {
    if (!reg) return [];
    const brutos = Array.isArray(reg.photos) && reg.photos.length
      ? reg.photos
      : [reg.photoUrl, reg.foto];
    return brutos.map(urlSegura).filter(Boolean);
  };
  const nomeObra = (cod) => ((DB.obras || []).find(o => o && o.cod === cod) || {}).nome || cod || 'Obra';

  // Ações rápidas pelos módulos efetivos da matriz.
  const actionsEl = document.getElementById('dash-actions');
  if (actionsEl) {
    const acoes = [];
    if (podeModulo('presenca')) acoes.push(['modal-presenca', '+ Nova Presença']);
    if (podeModulo('tarefas')) acoes.push(['modal-tarefa', '+ Nova Tarefa']);
    // Nova Compra segue a visibilidade de compras: engenheiro solicita
    // (aprovação) mesmo sem escrita direta no módulo.
    if (podeCompras) acoes.push(['modal-compra', '+ Nova Compra']);
    actionsEl.innerHTML = acoes
      .map(([modal, label]) => `<button class="btn btn-primary btn-sm" onclick="openModal('${modal}')">${label}</button>`)
      .join('');
  }

  // Alertas (do mais grave ao menos grave; o overflow fica recolhido no accordion).
  const MAX_ALERTAS = 8;
  const alertasTarefa = alertas.filter(a => a.tipo.startsWith('TAREFA'));
  const demais = alertas.filter(a => !a.tipo.startsWith('TAREFA'));
  const combinados = [...alertasTarefa, ...demais];
  const visiveis = combinados.slice(0, MAX_ALERTAS);
  const ocultos = combinados.slice(MAX_ALERTAS);
  const alertaCard = (a) => `<div class="alert-card ${a.prior}"><div class="alert-body"><h4>${esc(a.tipo)}</h4><p><b>${esc(a.obra)}</b> — ${esc(a.desc)}</p></div></div>`;

  const subtitleEl = document.getElementById('dash-subtitle');
  if (subtitleEl) {
    subtitleEl.textContent = `${kpis.obrasAtivas} obra(s) ativa(s) · ${resumoTarefas.atrasadas} tarefa(s) atrasada(s) · ${visiveis.length} alerta(s) hoje.`;
  }

  // KPIs
  const kpiGrid = document.getElementById('kpi-grid');
  if (kpiGrid) {
    kpiGrid.innerHTML = `
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Obras Ativas</div><span class="ux-kpi-icon is-safety"><span class="material-symbols-outlined">apartment</span></span></div>
        <div class="ux-kpi-val yellow">${kpis.obrasAtivas}</div>
        <div class="ux-kpi-foot">Em andamento no banco</div>
      </div>
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Presentes</div><span class="ux-kpi-icon is-green"><span class="material-symbols-outlined">how_to_reg</span></span></div>
        <div class="ux-kpi-val green">${kpis.presentes}</div>
        <div class="ux-kpi-foot">Presença lançada hoje</div>
      </div>
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Faltas</div><span class="ux-kpi-icon ${kpis.faltas > 0 ? 'is-red' : ''}"><span class="material-symbols-outlined">person_off</span></span></div>
        <div class="ux-kpi-val ${kpis.faltas > 0 ? 'red' : 'green'}">${kpis.faltas}</div>
        <div class="ux-kpi-foot">Registradas hoje</div>
      </div>
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Diárias Hoje</div><span class="ux-kpi-icon is-blue"><span class="material-symbols-outlined">payments</span></span></div>
        <div class="ux-kpi-val blue">${fmt(kpis.diariasHoje)}</div>
        <div class="ux-kpi-foot">Valor das diárias do dia</div>
      </div>
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Tarefas Abertas</div><span class="ux-kpi-icon is-blue"><span class="material-symbols-outlined">checklist</span></span></div>
        <div class="ux-kpi-val blue">${resumoTarefas.abertas}</div>
        <div class="ux-kpi-foot">Pendentes no prazo ou sem prazo</div>
      </div>
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Tarefas Atrasadas</div><span class="ux-kpi-icon ${resumoTarefas.atrasadas > 0 ? 'is-red' : ''}"><span class="material-symbols-outlined">schedule</span></span></div>
        <div class="ux-kpi-val ${resumoTarefas.atrasadas > 0 ? 'red' : 'green'}">${resumoTarefas.atrasadas}</div>
        <div class="ux-kpi-foot">Fora do prazo</div>
      </div>
    `;
  }

  // Ativação obrigatória do admin no bot: banner persistente enquanto
  // houver admin sem WhatsApp ou pendente de ATIVAR <codigo>. O status vem
  // do servidor (whatsapp_admin.js); sem ele, o passo fica pendente.
  if (typeof window.renderWhatsappAtivacaoBanner === 'function') {
    window.renderWhatsappAtivacaoBanner();
  }
  const ativacaoAdmin = window.WA_ATIVACAO_ADMIN || null;
  const whatsappAtivado = !!(ativacaoAdmin && ativacaoAdmin.completo === true);

  // Primeiros passos: apenas para o admin enquanto a conta está sendo montada.
  // A seção some assim que as três ações estiverem concluídas.
  const onboardingEl = document.getElementById('dash-onboarding');
  if (onboardingEl) {
    const temWhatsapp = whatsappAtivado;
    const passos = [
      {
        titulo: 'Criar a primeira obra',
        desc: 'Cadastre uma obra para liberar equipe, presença e custos.',
        icone: 'apartment',
        feito: (DB.obras || []).length > 0,
        acao: "openModal('modal-obra')",
        botao: 'Criar obra'
      },
      {
        titulo: 'Cadastrar a equipe',
        desc: 'Adicione trabalhadores e vincule à obra criada.',
        icone: 'group_add',
        feito: (DB.trabalhadores || []).length > 0,
        acao: "openModal('modal-trabalhador')",
        botao: 'Cadastrar equipe'
      },
      {
        titulo: 'Ativar o WhatsApp do admin',
        desc: 'Vincule o número do administrador e envie o código ATIVAR ao bot pelo próprio WhatsApp.',
        icone: 'chat',
        feito: temWhatsapp,
        acao: "showPage('admin')",
        botao: 'Ativar WhatsApp'
      }
    ];
    const pendentes = passos.filter(p => !p.feito);
    // Ativação pendente não some com o fim do onboarding: enquanto o admin
    // não ativar, o checklist continua visível (e o banner acima também).
    const ativacaoPendente = !!(ativacaoAdmin && ativacaoAdmin.completo === false);
    const mostrar = role === 'admin' && pendentes.length > 0 &&
      (DB.plano === 'free_trial' || (DB.obras || []).length === 0 || ativacaoPendente);
    onboardingEl.style.display = mostrar ? 'block' : 'none';
    const stepsEl = document.getElementById('dash-onboarding-steps');
    if (stepsEl && mostrar) {
      stepsEl.innerHTML = passos.map(p => `
        <div class="db-onboarding-step ${p.feito ? 'is-done' : ''}">
          <span class="db-step-icon material-symbols-outlined">${p.feito ? 'check_circle' : p.icone}</span>
          <div class="db-step-copy">
            <strong>${p.titulo}</strong>
            <small>${p.desc}</small>
          </div>
          ${p.feito
            ? '<span class="db-step-done">Concluído</span>'
            : `<button type="button" class="ux-btn ux-btn-primary btn-sm" onclick="${p.acao}">${p.botao}</button>`}
        </div>`).join('');
    }
  }

  // Alertas (agora já computadas acima; o overflow fica recolhido no accordion).
  const alertsGrid = document.getElementById('alerts-grid');
  if (alertsGrid) {
    alertsGrid.innerHTML = visiveis.length
      ? visiveis.map(alertaCard).join('')
        + (ocultos.length ? `
          <details class="db-alert-accordion">
            <summary class="db-alert-toggle">+ Ver ${ocultos.length} alerta(s) <span class="db-alert-toggle-count">${ocultos.length}</span></summary>
            <div class="db-alerts-extra">${ocultos.map(alertaCard).join('')}</div>
          </details>` : '')
      : '<div class="db-empty db-empty-inline">Nenhuma pendência hoje.</div>';
  }

  // Painel de tarefas do dia/atrasadas — antes só existiam os alertas, que
  // competiam por espaço e faziam as tarefas "desaparecerem" do dashboard.
  const tarefasPanel = document.getElementById('dash-tarefas-grid');
  if (tarefasPanel) {
    const itens = resumoTarefas.itens.slice(0, 5);
    tarefasPanel.innerHTML = itens.length
      ? itens.map(t => `
        <div class="dash-tarefa-item ${t.atrasada ? 'atrasada' : 'hoje'}">
          <div class="dash-tarefa-info">
            <b>${esc(t.desc)}<span class="db-task-badge ${t.atrasada ? '' : 'is-today'}">${t.atrasada ? 'Atrasada' : 'Hoje'}</span></b>
            <small>${esc(t.obraNome)} · ${esc(t.resp || 'Sem responsável')} · ${fmtDate(t.prazo)}</small>
          </div>
          <button type="button" class="btn btn-primary btn-sm" onclick="concluirTarefaRapida(${t._idx})" title="Concluir tarefa">Concluir</button>
        </div>`).join('')
        + (resumoTarefas.itens.length > 5 ? `<div class="db-alert-mais">+ ${resumoTarefas.itens.length - 5} tarefa(s)</div>` : '')
      : '<div class="db-empty db-empty-inline">Nenhuma tarefa atrasada ou com prazo para hoje.</div>';
  }

  // Resumo por Obra (concluídas ficam recolhidas, a menos que o usuário peça)
  const mostrarConcluidas = !!(document.getElementById('dash-show-done') || {}).checked;
  const concluidas = linhas.filter(l => l.obra.status === 'Concluída').length;
  const doneCount = document.getElementById('dash-done-count');
  if (doneCount) doneCount.textContent = concluidas ? `(${concluidas})` : '';

  const dashObrasTbody = document.getElementById('dash-obras-tbody');
  if (dashObrasTbody) {
    const visiveis = linhas.filter(l => mostrarConcluidas || l.obra.status !== 'Concluída');
    dashObrasTbody.innerHTML = visiveis.map(l => {
      const o = l.obra;
      const idx = (DB.obras || []).indexOf(o);
      const pct = l.pctCusto;
      const pctCell = pct === null
        ? '<span class="db-pct-is-empty" title="Defina o orçamento da obra para acompanhar este indicador">—</span>'
        : `<span class="db-pct ${pct > 100 ? 'is-over' : pct >= 80 ? 'is-warn' : 'is-ok'}">${pct.toFixed(1)}%</span>`;
      const mestreCell = o.mestre
        ? esc(o.mestre)
        : (role !== 'encarregado' && role !== 'mestre' && podeModulo('obras') && idx >= 0 ? `<button class="btn btn-secondary btn-sm" onclick="editObra(${idx})">Atribuir</button>` : '-');
      const pctTarefas = l.tarefasTotal ? Math.round((l.tarefasFeitas / l.tarefasTotal) * 100) : 0;
      const codSeguro = String(o.cod || '').replace(/'/g, "\\'");
      const tarefasCell = l.tarefasTotal
        ? `<button type="button" class="link-btn" onclick="verTarefasDaObra('${codSeguro}')" title="Ver tarefas desta obra">${l.tarefasFeitas}/${l.tarefasTotal} <span class="db-mini-progress"><i style="width:${pctTarefas}%"></i></span></button>`
        : '<span class="db-pct-is-empty">—</span>';

      return `<tr class="${pct !== null && pct > 100 ? 'is-over' : ''}">
        <td data-label="Obra"><b>${esc(o.nome)}</b><span class="db-work-code">${esc(o.cod || '—')}</span></td>
        <td data-label="Status">${statusBadge(o.status)}</td>
        <td data-label="Mestre">${mestreCell}</td>
        <td data-label="Orç. Prev.">${Number(o.orc) > 0 ? fmt(o.orc) : '<span class="db-pct-is-empty" title="Orçamento não definido">—</span>'}</td>
        <td data-label="Diárias (Sem.)" class="db-diarias">${formatarDiasPresenca(l.diariasSem)}</td>
        <td data-label="Custo Sem.">${fmt(l.custoSem)}</td>
        <td data-label="Custo Mês">${fmt(l.custoMes)}</td>
        <td data-label="Total Real."><b>${fmt(l.totalReal)}</b></td>
        <td data-label="% Custo">${pctCell}</td>
        <td data-label="Tarefas">${tarefasCell}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="10" class="db-empty-row">Nenhuma obra em andamento</td></tr>';
  }

  // Gráfico: previsto × realizado, uma linha por obra com orçamento definido.
  const chartBudget = document.getElementById('chart-budget');
  if (chartBudget && !podeCustos) {
    chartBudget.innerHTML = '<div class="db-empty db-empty-inline">Indicadores financeiros não disponíveis para este perfil.</div>';
  } else if (chartBudget) {
    const comparaveis = linhas
      .filter(l => l.obra.status === 'Em andamento' && num(l.obra.orc) > 0)
      .slice(0, 6);
    const maior = Math.max(1, ...comparaveis.map(l => Math.max(num(l.obra.orc), l.totalReal)));
    chartBudget.innerHTML = comparaveis.length
      ? comparaveis.map(l => {
        const previsto = num(l.obra.orc);
        const realizado = l.totalReal;
        const classe = realizado > previsto ? 'is-over' : '';
        return `
          <div class="db-chart-row">
            <div class="db-chart-row-head">
              <span>${esc(l.obra.nome)}</span>
              <span>${esc(fmt(realizado))} / ${esc(fmt(previsto))}</span>
            </div>
            <div class="db-chart-bars">
              <div class="db-bar db-bar-prev" title="Previsto"><i style="width:${pctWidth((previsto / maior) * 100)}"></i></div>
              <div class="db-bar db-bar-real ${classe}" title="Realizado"><i style="width:${pctWidth((realizado / maior) * 100)}"></i></div>
            </div>
          </div>`;
      }).join('')
      : '<div class="db-empty db-empty-inline">Cadastre o orçamento das obras para comparar previsto e realizado.</div>';
  }

  // Gráfico de custos por categoria, somando o relatório real de cada obra.
  const chartCosts = document.getElementById('chart-costs');
  if (chartCosts && !podeCustos) {
    chartCosts.innerHTML = '<div class="db-empty db-empty-inline">Indicadores financeiros não disponíveis para este perfil.</div>';
  } else if (chartCosts) {
    const porCategoria = new Map();
    if (typeof window.buildObraReport === 'function') {
      linhas.forEach(l => {
        let relatorio;
        try { relatorio = window.buildObraReport(DB, l.obra.cod, { hoje }); } catch (e) { relatorio = null; }
        (relatorio && relatorio.categorias ? relatorio.categorias : []).forEach(c => {
          const valor = num(c.realizado);
          if (valor > 0) porCategoria.set(c.label, (porCategoria.get(c.label) || 0) + valor);
        });
      });
    }
    const categorias = [...porCategoria.entries()]
      .filter(([, valor]) => valor > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    const totalCategorias = categorias.reduce((soma, [, valor]) => soma + valor, 0);
    chartCosts.innerHTML = categorias.length
      ? `<div class="db-cost-total">${esc(fmt(totalCategorias))}<small>custo realizado acumulado</small></div>`
        + categorias.map(([label, valor]) => `
          <div class="db-cost-row">
            <div class="db-cost-row-head"><span>${esc(label)}</span><b>${esc(fmt(valor))}</b></div>
            <div class="db-cost-fill" style="width:${pctWidth((valor / totalCategorias) * 100)}"></div>
          </div>`).join('')
      : '<div class="db-empty db-empty-inline">Ainda não há custos realizados lançados nas obras.</div>';
  }

  // Evidências: fotos anexadas de verdade em tarefas e medições.
  const fotos = [];
  (DB.tarefas || []).forEach(t => {
    fotosDoRegistro(t).forEach((url, i) => fotos.push({
      url,
      titulo: (t.desc || 'Tarefa') + (fotosDoRegistro(t).length > 1 ? ` (${i + 1})` : ''),
      meta: `${nomeObra(t.obra)} · ${String(t.conclusao || t.prazo || t.criacao || '')}`,
      origem: 'Tarefa',
      data: String(t.conclusao || t.prazo || t.criacao || '')
    }));
  });
  (DB.medicao || []).forEach(m => {
    fotosDoRegistro(m).forEach((url, i) => fotos.push({
      url,
      titulo: (m.etapa || m.desc || 'Medição') + (fotosDoRegistro(m).length > 1 ? ` (${i + 1})` : ''),
      meta: `${nomeObra(m.obra)} · ${String(m.semana || m.data || '')}`,
      origem: 'Medição',
      data: String(m.semana || m.data || '')
    }));
  });
  fotos.sort((a, b) => String(b.data).localeCompare(String(a.data)));

  const evidenceGrid = document.getElementById('db-evidence-grid');
  if (evidenceGrid) {
    const dataFmt = (d) => (typeof fmtDate === 'function' ? fmtDate(d) : String(d || '—'));
    evidenceGrid.innerHTML = fotos.length
      ? fotos.slice(0, 4).map(f => `
        <figure class="db-evidence-item">
          <img class="db-evidence-photo" src="${esc(f.url)}" alt="${esc(f.titulo)}" data-photo="${esc(f.url)}" onclick="openLightbox(this.dataset.photo)" loading="lazy">
          <figcaption class="db-evidence-caption"><b>${esc(f.titulo)}</b><small>${esc(f.origem)} · ${esc(dataFmt(f.data))}</small></figcaption>
        </figure>`).join('')
      : '<div class="db-empty db-empty-inline">Nenhuma evidência fotográfica. Anexe fotos em tarefas ou medições para vê-las aqui.</div>';
  }

  const evidenceSummary = document.getElementById('evidence-summary');
  if (evidenceSummary) {
    const porObra = new Map();
    (DB.tarefas || []).forEach(t => {
      const n = fotosDoRegistro(t).length;
      if (n) porObra.set(t.obra, (porObra.get(t.obra) || 0) + n);
    });
    (DB.medicao || []).forEach(m => {
      const n = fotosDoRegistro(m).length;
      if (n) porObra.set(m.obra, (porObra.get(m.obra) || 0) + n);
    });
    const linhasFotos = [...porObra.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const maiorFotos = Math.max(1, ...linhasFotos.map(([, n]) => n));
    evidenceSummary.innerHTML = `
      <div class="db-evidence-summary-head"><b>Registros por obra</b><span>${fotos.length} ${fotos.length === 1 ? 'foto' : 'fotos'}</span></div>
      ${linhasFotos.length
        ? linhasFotos.map(([cod, n]) => `
          <div class="db-evidence-row">
            <span title="${esc(nomeObra(cod))}">${esc(nomeObra(cod))}</span><span>${n}</span>
            <div class="db-evidence-bar"><i style="width:${pctWidth((n / maiorFotos) * 100)}"></i></div>
          </div>`).join('')
        : '<div class="db-empty db-empty-inline">Sem registros fotográficos no banco.</div>'}
    `;
  }

  // Atividade do dia: eventos reais (tarefas, medições, presença e compras).
  const feed = document.getElementById('db-activity-feed');
  if (feed) {
    const eventos = [];
    const nomeTrab = (cod) => ((DB.trabalhadores || []).find(t => t && String(t.cod) === String(cod)) || {}).nome || cod || '—';
    (DB.presenca || []).filter(p => p && p.data === hoje && p.presenca === 'Presente')
      .forEach(p => {
        const horas = ((parseFloat(p.hnorm) || 0) + (parseFloat(p.hextra) || 0)).toFixed(1);
        eventos.push({
          sigla: 'PR',
          texto: `Presença registrada: ${nomeTrab(p.trab)} em ${nomeObra(p.obra)}`,
          detalhe: `Obra · às ${horas.replace('.', ',')}h · Hoje`
        });
      });
    (DB.tarefas || []).filter(t => t && String(t.conclusao || '') === hoje)
      .forEach(t => eventos.push({ sigla: 'OK', texto: `Tarefa concluída: ${t.desc || 'Tarefa'}`, detalhe: nomeObra(t.obra) }));
    (DB.tarefas || []).filter(t => t && t.status !== 'Concluída' && t.prazo && t.prazo <= hoje)
      .slice(0, 2)
      .forEach(t => eventos.push({ sigla: 'TF', texto: `Tarefa pendente: ${t.desc || 'Tarefa'}`, detalhe: `${nomeObra(t.obra)} · ${esc(fmtDate(t.prazo))}` }));
    (DB.medicao || []).slice(-2).reverse()
      .forEach(m => eventos.push({ sigla: 'MD', texto: `Medição: ${m.etapa || m.desc || 'Serviço'}`, detalhe: `${nomeObra(m.obra)} · ${esc(fmtDate(m.semana || m.data))}` }));
    if (podeCompras) {
      (DB.compras || []).filter(c => c && c.status === 'Aguardando').slice(0, 2)
        .forEach(c => eventos.push({ sigla: 'CP', texto: `Compra aguardando: ${c.mat || 'Material'}`, detalhe: nomeObra(c.obra) }));
    }

    feed.innerHTML = eventos.length
      ? eventos.slice(0, 5).map(e => `
        <li class="db-feed-item">
          <span class="db-feed-avatar">${esc(e.sigla)}</span>
          <div><p>${esc(e.texto)}</p><small>${esc(e.detalhe)}</small></div>
        </li>`).join('')
      : '<li class="db-empty db-empty-inline">Nenhum evento registrado hoje.</li>';
  }

  // Estoque crítico: saldo real (entrada - saída) contra o mínimo cadastrado.
  const stockList = document.getElementById('db-stock-alerts');
  if (stockList) {
    const criticos = (DB.estoque || []).map(e => {
      const saldo = typeof window.calcSaldo === 'function' ? window.calcSaldo(e) : num(e.entrada) - num(e.saida);
      const minimo = parseFloat(e.min) || 0;
      const status = typeof window.estoqueStatus === 'function'
        ? window.estoqueStatus(e)
        : (saldo <= 0 ? 'SEM ESTOQUE' : minimo > 0 && saldo <= minimo ? 'CRÍTICO' : saldo <= minimo * 1.5 ? 'BAIXO' : 'NORMAL');
      return { item: e, saldo, minimo, status };
    }).filter(x => x.status === 'SEM ESTOQUE' || x.status === 'CRÍTICO' || x.status === 'BAIXO')
      .sort((a, b) => (a.saldo / Math.max(1, a.minimo)) - (b.saldo / Math.max(1, b.minimo)))
      .slice(0, 3);

    stockList.innerHTML = criticos.length
      ? criticos.map(x => {
        const classe = x.status === 'BAIXO' ? 'is-low' : 'is-critical';
        return `
          <div class="db-stock-row ${classe}">
            <div class="db-stock-row-head"><span>${esc(x.item.mat || x.item.cod || 'Material')}</span><b>${x.saldo} ${esc(x.item.unid || '')}</b></div>
            <div class="db-stock-bar"><i style="width:${pctWidth((x.saldo / Math.max(1, x.minimo)) * 100)}"></i></div>
            <small>${x.minimo > 0 ? `Mínimo: ${x.minimo}` : 'Sem mínimo'} · ${esc(nomeObra(x.item.obra))} · ${esc(x.status)}</small>
          </div>`;
      }).join('')
      : '<div class="db-empty db-empty-inline">Nenhum item abaixo do mínimo.</div>';
  }

  // Update timestamp
  const dashUpdated = document.getElementById('dash-updated');
  if (dashUpdated) {
    dashUpdated.textContent = 'Atualizado: ' + new Date().toLocaleTimeString('pt-BR');
  }
};
window.renderObras = window.renderObras || function () { };
window.renderTrabalhadores = window.renderTrabalhadores || function () { };


window.renderPresenca = window.renderPresenca || function () { };
window.renderTarefas = window.renderTarefas || function () { };
window.renderEstoque = window.renderEstoque || function () { };
window.renderMovEstoque = window.renderMovEstoque || function () { };
window.renderCompras = window.renderCompras || function () { };
window.renderFinanceiro = window.renderFinanceiro || function () { };
window.renderOrcamento = window.renderOrcamento || function () { };
window.renderMedicao = window.renderMedicao || function () { };
window.renderAdmin = window.renderAdmin || function () { };
window.renderFotos = window.renderFotos || function () { };
window.renderSuperAdmin = window.renderSuperAdmin || function () { };
window.renderAlmocos = window.renderAlmocos || function () { };
window.renderRelatorios = window.renderRelatorios || function () { };

// Funções de formatação - fornecidas pelo utils.module.js via window
// NOTA: fmt, fmtPct, fmtDate são declarados em utils.module.js e atribuídos ao window
const cleanText = (v) => (!v || v === 'undefined' || v === 'indefinido') ? '—' : v;
const cleanInput = (v) => (!v || v === 'undefined' || v === 'indefinido') ? '' : v;

// Data atual no fuso horário brasileiro (America/Sao_Paulo)
function getTodayBR() {
  const now = new Date();
  const tz = new Date(now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  return tz.getFullYear() + '-' + String(tz.getMonth() + 1).padStart(2, '0') + '-' + String(tz.getDate()).padStart(2, '0');
}

const today = getTodayBR();





// (Removido do topo para evitar conflito de redeclare)



// ==================== PAGE NAVIGATION (DYNAMIC FETCH) ====================
const cachePaginas = {};
const MAX_CACHE_SIZE = 10;

// Use a mesma versão dos scripts base para renovar o cache do HTML
const HTML_CACHE_VERSION = '20261224002';

function clearPageCache() {
  const keys = Object.keys(cachePaginas);
  if (keys.length > MAX_CACHE_SIZE) {
    keys.slice(0, keys.length - MAX_CACHE_SIZE).forEach(k => delete cachePaginas[k]);
  }
}

async function carregarHTML(caminho) {
  clearPageCache();
  const cacheKey = `${caminho}?v=${HTML_CACHE_VERSION}`;
  if (cachePaginas[cacheKey]) return cachePaginas[cacheKey];
  try {
    const urlComVersionamento = `${caminho}?v=${HTML_CACHE_VERSION}`;
    const res = await fetch(urlComVersionamento);
    if (!res.ok) throw new Error(`Erro HTTP: ${res.status}`);
    const html = await res.text();
    cachePaginas[cacheKey] = html;
    return html;
  } catch (err) {
    console.error('Falha ao buscar:', caminho, err);
    return `<div style="padding: 20px; color: var(--red)">Erro ao carregar o componente: ${caminho}</div>`;
  }
}

// ==================== FEATURE GATES (CADEADO + UPGRADE) ====================
// Qualquer elemento com data-feature="nome" passa a exibir cadeado quando o
// plano atual não tem a capacidade. O clique é interceptado em fase de captura para
// que onclick legados não executem a ação bloqueada (fase de captura).
function applyFeatureGates(root) {
  const escopo = root || document;
  if (!escopo || typeof escopo.querySelectorAll !== 'function') return;

  escopo.querySelectorAll('[data-feature]').forEach(el => {
    const nome = el.getAttribute('data-feature');
    const liberado = typeof window.hasFeature === 'function' && window.hasFeature(nome);

    el.classList.toggle('feature-locked', !liberado);
    if (liberado) {
      el.removeAttribute('data-feature-locked');
      el.removeAttribute('aria-disabled');
      return;
    }

    const info = typeof window.featureInfo === 'function' ? window.featureInfo(nome) : null;
    const rotulo = (info && info.nome) || nome;
    const plano = (info && info.plano) || 'superior';
    el.setAttribute('data-feature-locked', '1');
    el.setAttribute('aria-disabled', 'true');
    el.setAttribute('title', `${rotulo} — disponível no plano ${plano}.`);
  });
}
window.applyFeatureGates = applyFeatureGates;

document.addEventListener('click', (e) => {
  const alvo = e.target && e.target.closest ? e.target.closest('[data-feature-locked="1"]') : null;
  if (!alvo) return;
  e.preventDefault();
  e.stopPropagation();
  const nome = alvo.getAttribute('data-feature');
  if (typeof window.showUpgradeModal === 'function') window.showUpgradeModal(nome);
}, true);

window.showUpgradeModal = async function showUpgradeModal(nome) {
  window._upgradeFeature = nome;
  await openModal('modal-upgrade');
};

function populateUpgradeModal(container) {
  const nome = window._upgradeFeature;
  const info = typeof window.featureInfo === 'function' ? window.featureInfo(nome) : null;
  const rotulo = (info && info.nome) || nome || 'Este recurso';
  const plano = (info && info.plano) || 'superior';
  const descricao = (info && info.descricao) || 'Faça upgrade para liberar este módulo.';

  const titulo = container.querySelector('#upgrade-feature-name');
  if (titulo) titulo.textContent = rotulo;
  const desc = container.querySelector('#upgrade-feature-description');
  if (desc) desc.textContent = descricao;
  const req = container.querySelector('#upgrade-required-plan');
  if (req) req.textContent = plano;
}

const NAV_GROUPS = { 'grp-op': 'ic-op', 'grp-prod': 'ic-prod', 'grp-sup': 'ic-sup', 'grp-fin': 'ic-fin' };
const NAV_GROUP_STORAGE_KEY = 'obra_real_nav_groups';

function readNavGroupState() {
  try { return JSON.parse(localStorage.getItem(NAV_GROUP_STORAGE_KEY)) || {}; }
  catch { return {}; }
}

function setNavGroupState(cls, open, persist) {
  document.querySelectorAll('.' + cls).forEach(item => {
    if (item.dataset.hiddenByRole === '1') return;
    item.style.display = open ? '' : 'none';
  });
  const icon = document.getElementById(NAV_GROUPS[cls]);
  if (icon) icon.textContent = open ? 'expand_more' : 'chevron_right';
  if (persist) {
    const state = readNavGroupState();
    state[cls] = !!open;
    try { localStorage.setItem(NAV_GROUP_STORAGE_KEY, JSON.stringify(state)); } catch (e) { }
  }
}

window.toggleGroup = function (cls, icn) {
  const items = document.querySelectorAll('.' + cls);
  const sample = Array.from(items).find(item => item.dataset.hiddenByRole !== '1');
  const isOpen = sample ? sample.style.display !== 'none' : false;
  const nextOpen = !isOpen;

  if (NAV_GROUPS[cls]) {
    setNavGroupState(cls, nextOpen, true);
    return;
  }

  items.forEach(item => { item.style.display = nextOpen ? '' : 'none'; });
  const icon = document.getElementById(icn);
  if (icon) icon.textContent = nextOpen ? 'expand_more' : 'chevron_right';
};

document.addEventListener('DOMContentLoaded', () => {
  applyFeatureGates(document);
  const state = readNavGroupState();
  Object.keys(NAV_GROUPS).forEach(cls => {
    const icon = document.getElementById(NAV_GROUPS[cls]);
    if (state[cls]) {
      setNavGroupState(cls, true, false);
    } else if (icon) {
      icon.textContent = 'chevron_right';
    }
  });
});

// [inicio-historico-navegacao]
// Histórico de navegação (botão Voltar do Android/navegador): cada troca de
// tela empilha um estado no histórico do navegador e o Voltar restaura a tela
// anterior em vez de sair do app para o login. Sem isto o histórico só tinha
// /login → /app e o Voltar caía na tela de login.
const PAGINAS_APP = new Set(['hoje', 'dashboard', 'presenca', 'aprovacoes', 'obras', 'obra-detalhe', 'obra_detalhe', 'tarefas', 'trabalhadores', 'almocos', 'medicao', 'fotos', 'estoque', 'movEstoque', 'compras', 'orcamento', 'financeiro', 'relatorios', 'admin', 'super_admin']);

// Validador usado também por carregarPaginaInicial (auth_core.js).
window.paginaAppValida = function (id) { return PAGINAS_APP.has(id); };

// Dinheiro é exibido em pt-BR ao sair do campo; o valor numérico é lido com
// parseMoney() na gravação, então aceitar "1.234,56" e "1234.56" é seguro.
document.addEventListener('focusout', (e) => {
  const el = e.target;
  if (!el || typeof el.matches !== 'function' || !el.matches('[data-money="1"]')) return;
  const raw = String(el.value || '').trim();
  if (!raw) { return; }
  const value = parseMoney(raw);
  if (Number.isFinite(value)) el.value = formatMoneyBR(value);
});

// Preenche um campo de dinheiro já no padrão pt-BR (1.234,56). Use sempre que
// um valor vindo do banco for escrito em input monetário (edição, seleção etc.).
function setMoneyInput(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  const raw = value == null ? '' : String(value).trim();
  el.value = raw === '' ? '' : formatMoneyBR(raw);
}
window.setMoneyInput = setMoneyInput;

function paginaDaHash() {
  try {
    const m = (window.location.hash || '').match(/^#\/([\w-]+)/);
    return m && PAGINAS_APP.has(m[1]) ? m[1] : null;
  } catch (e) { return null; }
}

function registrarPaginaNoHistorico(id, substituir) {
  try {
    const url = '#/' + id;
    if (substituir) history.replaceState({ page: id }, '', url);
    else history.pushState({ page: id }, '', url);
  } catch (e) { /* histórico indisponível; a navegação continua normal */ }
}

// Expõe os auxiliares para testes (e depuração no console).
window.__historicoNavegacao = { PAGINAS_APP, paginaDaHash, registrarPaginaNoHistorico };

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('popstate', (e) => {
    const id = (e.state && e.state.page && PAGINAS_APP.has(e.state.page)) ? e.state.page : paginaDaHash();
    if (!id || id === window.__paginaAtual) return;
    if (typeof window.showPage === 'function') window.showPage(id, { doHistorico: true });
  });
}
// [fim-historico-navegacao]

window.showPage = async function (id, opts) {
  // Atualiza o menu lateral (Estilos)
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => { if (n.getAttribute('onclick')?.includes(id)) n.classList.add('active'); });
  document.querySelector('.sidebar').classList.remove('open');

  // Adiciona um loading simples enquanto busca
  const mainEl = document.getElementById("conteudo-principal");
  if (!mainEl) return;
  // Histórico do navegador (botão Voltar): empilha a tela, exceto quando a
  // navegação veio do próprio histórico (popstate) ou é a mesma tela. A
  // primeira tela usa replaceState (opts.substituir) para não duplicar a
  // entrada do /app. Só depois de mainEl existir: sem ele a tela não renderiza.
  if (!(opts && opts.doHistorico) && id !== window.__paginaAtual && PAGINAS_APP.has(id)) {
    registrarPaginaNoHistorico(id, !!(opts && opts.substituir));
  }
  window.__paginaAtual = id;
  mainEl.classList.toggle('rel-page-active', id === 'relatorios');
  document.body.classList.toggle('rel-page-active', id === 'relatorios');

  // O banner de cobrança vive dentro de #conteudo-principal. Preserve-o entre
  // navegações, senão a primeira troca de página apaga o aviso de bloqueio/leitura.
  const bannerNode = mainEl.querySelector('#billing-banner-container');
  const bannerHtml = bannerNode ? bannerNode.outerHTML : '';

  mainEl.innerHTML = '<div style="padding:30px;text-align:center;color:var(--text3)">Carregando tela...</div>';

  // Busca e injeta o HTML da pasta pages/
  const html = await carregarHTML(`pages/${id}.html`);
  mainEl.innerHTML = `${bannerHtml}<div class="page active" id="page-${id}">${html}</div>`;

  // Reaplica o estado atual ao banner recém-restaurado.
  if (typeof renderBillingEnforcement === 'function' && window.__lastBillingData) {
    renderBillingEnforcement(window.__lastBillingData);
  }

  // Chama a lógica de renderização e reaplica cadeados no HTML recém-injetado
  renderPage(id);
  applyFeatureGates(document);
}

function renderPage(id) {
  const r = {
    dashboard: renderDashboard, hoje: renderHoje, obras: renderObras, trabalhadores: renderTrabalhadores,
    presenca: renderPresenca, tarefas: renderTarefas, estoque: renderEstoque,
    movEstoque: renderMovEstoque,
    compras: () => {
      if (typeof window.iniciarCompras === 'function') window.iniciarCompras();
      renderCompras();
    },
    financeiro: renderFinanceiro,
    obra_detalhe: renderObraDetalhe,
    'obra-detalhe': renderObraDetalhe,
    orcamento: renderOrcamento, medicao: renderMedicao, admin: renderAdmin,
    fotos: renderFotos, super_admin: renderSuperAdmin, relatorios: renderRelatorios,
    almocos: renderAlmocos,
    aprovacoes: (...args) => {
      if (typeof window.iniciarAprovacoes === 'function') window.iniciarAprovacoes();
      if (typeof window.renderAprovacoes === 'function') window.renderAprovacoes(...args);
    }
  };
  if (r[id]) r[id]();
}
// Renderiza o banner de trial progressivo
function renderTrialBanner(daysLeft, planoPretendido) {
  let banner = document.getElementById('trial-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'trial-banner';
    banner.className = 'trial-banner';
    document.body.prepend(banner);
  }
  const msg = daysLeft <= 1 ? 'últimas 24 horas' : `${daysLeft} dias restantes`;
  // Oferece o plano escolhido no cadastro (planoPretendido); sem intenção
  // registrada, mantém o Pro como oferta padrão do fim do trial.
  const plano = ['start', 'pro', 'ilimitado'].includes(planoPretendido) ? planoPretendido : 'pro';
  const nomePlano = { start: 'Start', pro: 'Pro', ilimitado: 'Ilimitado' }[plano];
  banner.innerHTML = `
    <span>⏳ <b>${msg}</b> no seu teste grátis. No fim do teste, assine na Kiwify (renovação automática mensal, cancele sem multa) para continuar sem perder seus dados.</span>
    <div style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <button type="button" class="btn-pay" onclick="if(typeof startKiwifyCheckout==='function'){startKiwifyCheckout('${plano}')}else{showPage('admin')}">Assinar ${nomePlano} <span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">arrow_forward</span></button>
      <button type="button" onclick="openModal('modal-upgrade')" style="background:transparent;border:1px solid currentColor;color:inherit;padding:4px 10px;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;">Ver planos</button>
    </div>
  `;
}

// Aviso de que o slug personalizado é uma prévia do teste grátis (30 dias).
function renderSlugTrialBanner(data) {
  const id = 'slug-trial-banner';
  let banner = document.getElementById(id);
  const slug = String(data.subdominioSlug || (data.config && data.config.slug) || '');
  const tenantId = String(data.tenantId || data.slug || '');
  const personalizado = data.plano === 'free_trial' && slug && slug !== tenantId;

  if (!personalizado) {
    if (banner) banner.remove();
    return;
  }

  if (!banner) {
    banner = document.createElement('div');
    banner.id = id;
    banner.style.cssText = 'padding:12px 20px;background:rgba(245,158,11,.14);border-bottom:1px solid #f59e0b;color:#fcd34d;font-size:13px;text-align:center;';
    document.body.prepend(banner);
  }
  banner.textContent = '⏳ Seu endereço personalizado é válido durante os 30 dias de teste grátis. Para continuar usando-o depois, assine o plano Pro.';
}

// Escuta atualizações do Firebase para gerenciar o banner de Trial e Atualizar a UI Autonamente
window.addEventListener('firebaseSync', e => {
  const data = e.detail;

  renderSlugTrialBanner(data);

  // 1. Atualiza Banner de Trial
  if (data.plano === 'free_trial' && data.daysLeftTrial !== undefined && data.daysLeftTrial <= 14 && data.daysLeftTrial > 0) {
    renderTrialBanner(data.daysLeftTrial, data.planoPretendido);
  } else {
    const existing = document.getElementById('trial-banner');
    if (existing) existing.remove();
  }

  // 2. ATUALIZAÇÃO AUTOMÁTICA DE INTERFACE (Fix Dashboard/Financeiro vazio no load)
  // Identifica qual página está ativa e força o re-render
  const activePage = document.querySelector('.page.active');
  if (activePage) {
    const id = activePage.id.replace('page-', '');
    console.log(`[Sync] Atualizando interface da página: ${id}`);
    renderPage(id);
    applyFeatureGates(document);
  }
});


// ==================== HOJE ====================
function renderHoje(targetDate) {
  const picker = document.getElementById('hoje-date-picker');
  const hoje = targetDate || (picker ? picker.value : '') || getTodayBR();

  // Atualiza o input de data para manter sincronia
  if (picker) {
    picker.value = hoje;
    picker.max = getTodayBR(); // Não permite datas futuras
  }

  const dataEl = document.getElementById('hoje-data');
  if (dataEl) dataEl.textContent = fmtDate(hoje);

  const esc = window.escHtml || ((v) => String(v == null ? '' : v));
  const nomeObra = (cod) => {
    const obra = (DB.obras || []).find(o => o && String(o.cod) === String(cod));
    return esc(obra ? obra.nome : (cod || '—'));
  };
  const setCount = (id, texto) => {
    const el = document.getElementById(id);
    if (el) el.textContent = texto;
  };

  const custosDiariasHoje = window.calcCustosDiarias(DB.presenca, { dataInicio: hoje, dataFim: hoje, trabalhadores: DB.trabalhadores || [] });
  // Fonte única de custos/pendências da semana (diárias + medições + manuais + almoços)
  const resumoSemana = window.summarizeFinanceCosts
    ? window.summarizeFinanceCosts(DB.financeiro, DB.presenca, DB.medicao, DB.almocos, {
      tipo: 'semana', baseDate: hoje,
      orcamento: DB.orcamento || [], trabalhadores: DB.trabalhadores || []
    })
    : { all: [] };
  const pendentesSemana = (resumoSemana.all || []).filter(e => e.status !== 'Pago' && e.pendente > 0);

  // Busca TODOS os registros de presença do dia, independente de ter valor diária configurado
  const allPresencaHoje = (DB.presenca || []).filter(p => p.data === hoje);
  const presencaHoje = custosDiariasHoje.porObra ? Object.values(custosDiariasHoje.porObra).flat() : [];
  const obras = DB.obras || [];

  // Conta presentes e faltas de TODOS os registros (incluindo sem valor diária)
  const presentes = allPresencaHoje.filter(p => p.presenca === 'Presente').length;
  const faltas = allPresencaHoje.filter(p => p.presenca === 'Falta').length;

  const tarefasPendentes = (DB.tarefas || []).filter(t => t && t.status !== 'Concluída');
  const tarefasAtrasadas = tarefasPendentes.filter(t => t.prazo && t.prazo < getTodayBR());
  const tarefasHoje = tarefasPendentes.filter(t => t.prazo === hoje);

  const kpiGrid = document.getElementById('kpi-grid');
  if (kpiGrid) {
    kpiGrid.innerHTML = `
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Presentes</div><span class="ux-kpi-icon is-green"><span class="material-symbols-outlined">how_to_reg</span></span></div>
        <div class="ux-kpi-val green">${presentes}</div><div class="ux-kpi-foot">Registros do dia</div>
      </div>
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Faltas</div><span class="ux-kpi-icon ${faltas > 0 ? 'is-red' : ''}"><span class="material-symbols-outlined">person_off</span></span></div>
        <div class="ux-kpi-val ${faltas > 0 ? 'red' : 'green'}">${faltas}</div><div class="ux-kpi-foot">Registradas no dia</div>
      </div>
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Obras Ativas</div><span class="ux-kpi-icon is-safety"><span class="material-symbols-outlined">apartment</span></span></div>
        <div class="ux-kpi-val yellow">${obras.filter(o => o.status === 'Em andamento').length}</div><div class="ux-kpi-foot">Em andamento</div>
      </div>
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Diárias Hoje</div><span class="ux-kpi-icon is-blue"><span class="material-symbols-outlined">payments</span></span></div>
        <div class="ux-kpi-val blue">${fmt(custosDiariasHoje.custoTotal)}</div><div class="ux-kpi-foot">Valor das diárias</div>
      </div>
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Tarefas Hoje</div><span class="ux-kpi-icon is-blue"><span class="material-symbols-outlined">checklist</span></span></div>
        <div class="ux-kpi-val blue">${tarefasHoje.length}</div><div class="ux-kpi-foot">Prazo para hoje</div>
      </div>
      <div class="ux-kpi">
        <div class="ux-kpi-top"><div class="ux-kpi-label">Tarefas Atrasadas</div><span class="ux-kpi-icon ${tarefasAtrasadas.length > 0 ? 'is-red' : ''}"><span class="material-symbols-outlined">schedule</span></span></div>
        <div class="ux-kpi-val ${tarefasAtrasadas.length > 0 ? 'red' : 'green'}">${tarefasAtrasadas.length}</div><div class="ux-kpi-foot">Fora do prazo</div>
      </div>
    `;
  }

  const alerts = [];
  if (tarefasAtrasadas.length) {
    const exemplos = tarefasAtrasadas.slice(0, 2).map(t => t.desc).join(', ');
    alerts.push({
      tipo: 'TAREFA ATRASADA',
      obra: 'Geral',
      desc: `${tarefasAtrasadas.length} tarefa(s) atrasada(s)${exemplos ? ': ' + exemplos : ''}`,
      prior: 'alto'
    });
  }
  tarefasHoje.forEach(t => {
    alerts.push({ tipo: 'TAREFA HOJE', obra: nomeObra(t.obra), desc: t.desc, prior: 'alto' });
  });
  (DB.compras || []).filter(c => c.status === 'Aguardando').forEach(c => {
    alerts.push({ tipo: 'COMPRA PENDENTE', obra: nomeObra(c.obra), desc: c.mat, prior: 'medio' });
  });

  const alertsGrid = document.getElementById('alerts-grid');
  if (alertsGrid) {
    alertsGrid.innerHTML = alerts.length
      ? alerts.map(a => `<div class="alert-card ${esc(a.prior)}"><div class="alert-body"><h4>${esc(a.tipo)}</h4><p><b>${esc(a.obra)}</b> — ${esc(a.desc)}</p></div></div>`).join('')
      : '<div class="db-empty db-empty-inline">Nenhuma pendência hoje.</div>';
  }

  setCount('hj-count-presenca', `${allPresencaHoje.length} registro(s)`);

  const presencaResumo = document.getElementById('hj-presenca-resumo');
  if (presencaResumo) {
    const linhasPresenca = obras.map(o => {
      const regs = allPresencaHoje.filter(p => p.obra === o.cod);
      const pres = regs.filter(p => p.presenca === 'Presente' || p.presenca === 'Meio período').length;
      const fal = regs.filter(p => p.presenca === 'Falta').length;
      return { nome: o.nome, pres, fal, total: pres + fal };
    }).filter(l => l.total > 0);
    presencaResumo.innerHTML = linhasPresenca.length
      ? linhasPresenca.map(l => {
        const pctPres = Math.round((l.pres / l.total) * 100);
        return `<div class="hj-presenca-row">
          <div class="hj-presenca-head"><b>${esc(l.nome)}</b><span>${l.pres}/${l.total} presentes</span></div>
          <div class="hj-presenca-bar"><i style="width:${pctPres}%"></i></div>
        </div>`;
      }).join('')
      : '<div class="db-empty db-empty-inline">Nenhuma presença lançada para esta data.</div>';
  }

  const obrasTbody = document.getElementById('hoje-obras-tbody');
  if (obrasTbody) {
    // Mostra TODOS os trabalhadores presentes no dia, independente de ter pagamento pendente
    let rows = '';
    obras.forEach(o => {
      // Busca TODOS os registros de presença do dia para esta obra
      const pObra = allPresencaHoje.filter(p => p.obra === o.cod);
      const pres = pObra.filter(p => p.presenca === 'Presente' || p.presenca === 'Meio período').length;
      const fal = pObra.filter(p => p.presenca === 'Falta').length;

      rows += `<tr>
        <td data-label="Obra"><b>${esc(o.nome)}</b></td>
        <td data-label="Presentes"><span class="hj-num is-green">${pres}</span></td>
        <td data-label="Faltas"><span class="hj-num ${fal > 0 ? 'is-red' : 'is-muted'}">${fal}</span></td>
        <td data-label="Total"><b>${pres + fal}</b></td>
      </tr>`;
    });
    obrasTbody.innerHTML = rows || '<tr><td colspan="4" class="db-empty-row">Nenhuma obra cadastrada</td></tr>';
    setCount('hj-count-obras', `${obras.length} obra(s)`);
  }

  // Medições Pendentes - busca TODAS as medições pendentes (sem filtro de data).
  // Valor é o líquido esperado da fonte única (bruto - adiantamento
  // compensável - caixa já pago), não o bruto: mostrar o bruto aqui
  // dobrava com o adiantamento já pago. Rejeitada/sem valor não entra na
  // fonte e mantém o cálculo antigo de exibição.
  const medicoesTbody = document.getElementById('hoje-medicoes-tbody');
  if (medicoesTbody) {
    const pendentePorMedicao = new Map();
    if (window.summarizeFinanceCosts) {
      const resumoMedicoes = window.summarizeFinanceCosts(
        DB.financeiro, [], DB.medicao, [],
        { orcamento: DB.orcamento || [], trabalhadores: DB.trabalhadores || [] });
      (resumoMedicoes.all || [])
        .filter(e => e.source === 'med')
        .forEach(e => pendentePorMedicao.set(e.idx, e.pendente));
    }
    const medicoes = [];
    (DB.medicao || []).forEach((m, idx) => {
      if (m.pgtoStatus === 'Pago' || m.pgtoStatus === 'Quitado') return;
      const total = parseMoney(m.vtotal);
      const pago = m.pgtoStatus === 'Parcial' ? parseMoney(m.valpago) : 0;
      const valor = pendentePorMedicao.has(idx)
        ? pendentePorMedicao.get(idx)
        : Math.max(0, total - pago);
      medicoes.push({ tipo: 'Medição', desc: m.servico, obra: m.obra, valor, status: m.pgtoStatus || 'Pendente' });
    });
    medicoesTbody.innerHTML = medicoes.length
      ? medicoes.map(m => `<tr>
          <td data-label="Tipo">${esc(m.tipo)}</td>
          <td data-label="Descrição">${esc(m.desc)}</td>
          <td data-label="Obra">${nomeObra(m.obra)}</td>
          <td data-label="Valor"><b>${esc(fmt(m.valor))}</b></td>
          <td data-label="Status">${statusBadge(m.status)}</td>
        </tr>`).join('')
      : '<tr><td colspan="5" class="db-empty-row">Nenhuma medição pendente</td></tr>';
    setCount('hj-count-medicoes', `${medicoes.length} pendente(s)`);
  }

  const pendentesTbody = document.getElementById('hoje-pendentes-tbody');

  // Nova tabela: Presença por Funcionário (TODOS os registros do dia)
  const funcionariosTbody = document.getElementById('hoje-funcionarios-tbody');
  if (funcionariosTbody) {
    // Mostra TODOS os trabalhadores com registro de presença hoje
    let rows = '';
    allPresencaHoje.forEach(p => {
      const worker = (DB.trabalhadores || []).find(t => t.cod === p.trab);
      const funcao = worker ? (worker.funcao || '-') : (p.funcao || '-');
      const obra = (DB.obras || []).find(o => o.cod === p.obra);
      const obraNome = obra ? obra.nome : (p.obra || '-');
      const statusClass = p.presenca === 'Presente' ? 'is-green' :
        p.presenca === 'Falta' ? 'is-red' : 'is-muted';
      const horas = (parseFloat(p.hnorm) || 0) + (parseFloat(p.hextra) || 0);

      rows += `<tr>
        <td data-label="Funcionário"><b>${esc(p.nome)}</b></td>
        <td data-label="Função">${esc(funcao)}</td>
        <td data-label="Obra">${esc(obraNome)}</td>
        <td data-label="Status"><span class="hj-status ${statusClass}">${esc(p.presenca)}</span></td>
        <td data-label="Horas">${horas.toFixed(1)}h</td>
      </tr>`;
    });
    funcionariosTbody.innerHTML = rows || '<tr><td colspan="5" class="db-empty-row">Nenhum registro de presença hoje.</td></tr>';
    setCount('hj-count-funcionarios', `${allPresencaHoje.length} registro(s)`);
  }

  if (pendentesTbody) {
    const pendentes = pendentesSemana.map(e => ({
      tipo: e.tipo || 'Lançamento',
      desc: e.desc || '—',
      obra: e.obra,
      valor: e.pendente,
      status: e.status
    }));

    pendentesTbody.innerHTML = pendentes.length
      ? pendentes.map(p => `<tr>
        <td data-label="Tipo">${esc(p.tipo)}</td>
        <td data-label="Descrição">${esc(p.desc)}</td>
        <td data-label="Obra">${nomeObra(p.obra)}</td>
        <td data-label="Valor"><b>${esc(fmt(p.valor))}</b></td>
        <td data-label="Status">${statusBadge(p.status)}</td>
      </tr>`).join('')
      : '<tr><td colspan="5" class="db-empty-row">Nenhum pagamento pendente</td></tr>';
    setCount('hj-count-pendentes', `${pendentes.length} pendente(s)`);
  }

  // Nova tabela: Aditivos e Descontos
  const aditivosTbody = document.getElementById('hoje-aditivos-tbody');
  if (aditivosTbody) {
    const items = (DB.financeiro || []).filter(f =>
      ['Aditivo', 'Desconto', 'Adiantamento', 'Ajuste'].includes(f.tipo) &&
      f.status !== 'Pago' && f.status !== 'Quitado'
    );

    aditivosTbody.innerHTML = items.length
      ? items.map(f => {
        const isDesconto = (f.tipo || '').toLowerCase().includes('desconto');
        const valorBase = parseMoney(f.real || f.prev);
        const valor = isDesconto ? -Math.abs(valorBase) : valorBase;
        return `<tr>
            <td data-label="Tipo">${esc(f.tipo)}</td>
            <td data-label="Descrição">${esc(f.desc)}</td>
            <td data-label="Beneficiário">${esc(f.forn || '-')}</td>
            <td data-label="Valor"><b class="hj-num ${valor < 0 ? 'is-red' : 'is-green'}">${esc(fmt(valor))}</b></td>
            <td data-label="Status">${statusBadge(f.status)}</td>
          </tr>`;
      }).join('')
      : '<tr><td colspan="5" class="db-empty-row">Nenhum aditivo ou desconto pendente</td></tr>';
    setCount('hj-count-aditivos', `${items.length} lançamento(s)`);
  }
}

// ==================== HOJE DATE HELPERS ====================
function changeHojeDate(offset) {
  const picker = document.getElementById('hoje-date-picker');
  if (!picker) return;
  const current = picker.value ? new Date(picker.value + 'T00:00:00') : new Date();
  current.setDate(current.getDate() + offset);
  const y = current.getFullYear();
  const m = String(current.getMonth() + 1).padStart(2, '0');
  const d = String(current.getDate()).padStart(2, '0');
  const newDate = y + '-' + m + '-' + d;
  picker.value = newDate;
  renderHoje(newDate);
}

function setHojeToday() {
  const picker = document.getElementById('hoje-date-picker');
  if (!picker) return;
  const today = getTodayBR();
  picker.value = today;
  renderHoje(today);
}

// ==================== OBRAS ====================
let obraTabAtual = 'todas';

const ABAS_OBRAS = [
  ['todas', 'Todas'],
  ['andamento', 'Em andamento'],
  ['planejamento', 'Planejamento'],
  ['concluidas', 'Concluídas'],
  ['paralisadas', 'Paralisadas']
];

function escObra(v) {
  return typeof window !== 'undefined' && typeof window.escHtml === 'function'
    ? window.escHtml(String(v == null ? '' : v)) : String(v == null ? '' : v);
}

function abaDaObra(status) {
  switch (String(status || '')) {
    case 'Em andamento': case 'Atrasada': return 'andamento';
    case 'Planejada': return 'planejamento';
    case 'Concluída': case 'Concluida': return 'concluidas';
    case 'Pausada': case 'Paralisada': return 'paralisadas';
    default: return 'todas';
  }
}

function cidadeDaObra(o) {
  const partes = String((o && o.end) || '').split(',').map(s => s.trim()).filter(Boolean);
  const uf = partes[partes.length - 1];
  if (partes.length >= 2 && /^[A-Za-z]{2}$/.test(uf)) {
    return `${partes[partes.length - 2]}, ${uf.toUpperCase()}`;
  }
  return partes.length >= 2 ? partes[partes.length - 2] : (partes[0] || '—');
}

function responsavelDaObra(o) {
  return String((o && (o.mestre || o.eng)) || '').trim() || '—';
}

/** Normaliza ISO (do input date) e dd/mm/aaaa para comparação de prazos. */
function prazoISO(v) {
  const s = String(v == null ? '' : v).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return br ? `${br[3]}-${br[2]}-${br[1]}` : '';
}

/**
 * Avanco fisico da obra na MESMA fonte do Dashboard/relatorio: o fisico
 * ponderado das medicoes (buildMedicaoResumo). Sem medicao/orcamento que
 * permita calcular o fisico, cai para a media das tarefas (comportamento
 * anterior preservado). (fix/obras-cards-mesma-fonte-dashboard)
 */
function progressoObra(o) {
  const cod = String(o && o.cod);
  if (typeof window !== 'undefined' && typeof window.buildMedicaoResumo === 'function') {
    const resumo = window.buildMedicaoResumo(DB, cod);
    const fisico = resumo && resumo.totais ? resumo.totais.fisico : null;
    if (fisico != null && Number.isFinite(Number(fisico))) {
      return Math.max(0, Math.min(100, Math.round(Number(fisico))));
    }
  }
  const tarefas = (DB.tarefas || []).filter(t => t && String(t.obra) === cod);
  if (!tarefas.length) return 0;
  const soma = tarefas.reduce((acc, t) => acc + (Number(t.perc) || 0), 0);
  return Math.max(0, Math.min(100, Math.round(soma / tarefas.length)));
}

/**
 * Financeiro da obra na MESMA fonte do Dashboard: calcCustoObra, que soma
 * manuais + presenca + medicoes + almocos (buildFinanceEntries). Sem ele,
 * cai para a soma dos lancamentos manuais (comportamento anterior).
 * (fix/obras-cards-mesma-fonte-dashboard)
 */
function financeiroObra(o) {
  const cod = String(o && o.cod);
  const previsto = Number(o && o.orc) || 0;
  if (typeof window !== 'undefined' && typeof window.calcCustoObra === 'function') {
    const real = Number(window.calcCustoObra(DB, cod).total) || 0;
    const pct = previsto > 0 ? (real / previsto) * 100 : 0;
    return { real, previsto, pct: Math.round(pct * 10) / 10 };
  }
  const real = (DB.financeiro || [])
    .filter(f => f && String(f.obra) === cod
      && String(f.tipo || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().trim() !== 'adiantamento')
    .reduce((acc, f) => acc + (Number(f.real) || 0), 0);
  const pct = previsto > 0 ? (real / previsto) * 100 : 0;
  return { real, previsto, pct: Math.round(pct * 10) / 10 };
}

function equipeDaObra(o) {
  const cod = String(o && o.cod);
  return (DB.trabalhadores || []).filter(t => codigosObraSimples(t && t.obras).includes(cod)).length;
}

/** Valor em BRL compacto, no estilo do design (R$ 14,3M). */
function compactarBRL(v) {
  const n = Number(v) || 0;
  const abs = Math.abs(n);
  const sinal = n < 0 ? '-' : '';
  if (abs >= 1e6) {
    return `${sinal}R$ ${(abs / 1e6).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M`;
  }
  if (abs >= 1e3) {
    return `${sinal}R$ ${(abs / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`;
  }
  return `${sinal}R$ ${abs.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`;
}

/* -------------------- Obra Detalhe (UX Pilot) -------------------- */
let obraDetalheCod = '';

function odDefinirCodigo(cod) {
  obraDetalheCod = String(cod == null ? '' : cod);
  if (typeof window !== 'undefined') window._obraDetalheCod = obraDetalheCod;
}

/** Abre a tela de detalhe preservando a obra escolhida pelo usuário. */
function abrirObraDetalhe(cod) {
  const obras = DB.obras || [];
  const escolhida = obras.find(o => String(o && o.cod) === String(cod));
  const destino = escolhida ? String(escolhida.cod) : (cod ? String(cod) : (obras[0] && String(obras[0].cod)) || '');
  odDefinirCodigo(destino);
  if (typeof window !== 'undefined' && typeof window.showPage === 'function') {
    return window.showPage('obra-detalhe');
  }
  return Promise.resolve();
}

/** Navega para uma tela existente já posicionada na obra do detalhe. */
async function irParaObraNaTela(page, selectId, cod, renderName) {
  if (typeof window !== 'undefined' && typeof window.showPage === 'function') {
    await window.showPage(page);
  }
  const sel = typeof document !== 'undefined' && document.getElementById ? document.getElementById(selectId) : null;
  if (sel) {
    const valor = String(cod == null ? '' : cod);
    if ([...(sel.options || [])].some(o => o.value === valor)) sel.value = valor;
  }
  if (renderName && typeof window !== 'undefined' && typeof window[renderName] === 'function') {
    window[renderName]();
  }
}

function setObraDetalheTab(tab) {
  const botoes = typeof document !== 'undefined' && document.querySelectorAll
    ? document.querySelectorAll('#od-tabs [data-odtab]') : [];
  Array.from(botoes || []).forEach(btn => {
    if (btn && btn.classList) btn.classList.toggle('is-active', btn.dataset && btn.dataset.odtab === tab);
  });
  const alvo = typeof document !== 'undefined' && document.getElementById
    ? document.getElementById(`od-${tab}`) : null;
  if (alvo && typeof alvo.scrollIntoView === 'function') {
    alvo.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

async function abrirNovaTarefaDaObra(cod) {
  if (typeof openModal !== 'function') return;
  await openModal('modal-tarefa');
  const sel = document.getElementById('tf-obra');
  if (sel) {
    const valor = String(cod == null ? '' : cod);
    if ([...(sel.options || [])].some(o => o.value === valor)) sel.value = valor;
  }
  const status = document.getElementById('tf-status');
  if (status) status.value = 'A fazer';
}

function odDiasAte(prazo) {
  const iso = prazoISO(prazo);
  if (!iso) return null;
  const hoje = getTodayBR();
  const diff = new Date(`${iso}T12:00:00`) - new Date(`${hoje}T12:00:00`);
  return Math.round(diff / 86400000);
}

function odEtapasDasTarefas(tarefas) {
  const mapa = new Map();
  (tarefas || []).forEach(t => {
    if (!t) return;
    const nome = String(t.etapa || 'Sem etapa');
    if (!mapa.has(nome)) {
      mapa.set(nome, { nome, total: 0, soma: 0, inicio: '', prazo: '', concluidas: 0 });
    }
    const e = mapa.get(nome);
    e.total++;
    e.soma += Number(t.perc) || 0;
    if (String(t.status) === 'Concluída') e.concluidas++;
    const inicio = String(t.inicio || t.criacao || '');
    if (inicio && (!e.inicio || inicio < e.inicio)) e.inicio = inicio;
    const prazo = String(t.prazo || '');
    if (prazo && (!e.prazo || prazo > e.prazo)) e.prazo = prazo;
  });
  return [...mapa.values()]
    .map(e => ({ ...e, perc: e.total ? Math.max(0, Math.min(100, Math.round(e.soma / e.total))) : 0 }))
    .sort((a, b) => String(a.inicio || a.prazo || '9999').localeCompare(String(b.inicio || b.prazo || '9999')));
}

/** Aceita photos[], photoUrl e o campo legado foto, como as telas de Tarefas/Medições. */
function odFotosDoRegistro(registro) {
  if (!registro) return [];
  const lista = Array.isArray(registro.photos) && registro.photos.length
    ? registro.photos : [registro.photoUrl, registro.foto];
  const vistas = new Set();
  return lista.map(u => String(u == null ? '' : u).trim()).filter(u => {
    if (!/^(https?:\/\/|data:image\/)/i.test(u) || vistas.has(u)) return false;
    vistas.add(u);
    return true;
  });
}

function odLegendaFoto(registro, indice, total) {
  const base = String((registro && (registro.desc || registro.servico || registro.etapa)) || 'Evidência');
  return total > 1 ? `${base} · Foto ${indice + 1}/${total}` : base;
}

function renderObraDetalhe() {
  const odFmt = typeof fmt === 'function' ? fmt : (window.fmt || ((v) => String(v == null ? '—' : v)));
  const odFmtDate = typeof fmtDate === 'function' ? fmtDate : (window.fmtDate || ((v) => String(v || '—')));
  const obras = DB.obras || [];
  const o = obras.find(x => String(x && x.cod) === String(obraDetalheCod)) || obras[0] || null;
  const cod = o ? String(o.cod) : '';
  odDefinirCodigo(cod);

  if (!o) {
    safeSetInner('od-cover', '<div class="od-empty">Nenhuma obra cadastrada para abrir o detalhe.</div>');
    for (const id of ['od-kpis', 'od-etapas', 'od-equipe', 'od-tarefas', 'od-orcamento', 'od-medicoes', 'od-estoque', 'od-evidencias', 'od-diario']) {
      safeSetInner(id, '<div class="od-empty">—</div>');
    }
    const crumb = document.getElementById('od-crumb');
    if (crumb) crumb.textContent = 'Obra';
    return;
  }

  const idx = obras.findIndex(x => String(x && x.cod) === cod);
  const crumb = document.getElementById('od-crumb');
  if (crumb) crumb.textContent = String(o.nome || cod);
  const hoje = getTodayBR();
  const dias = odDiasAte(o.prazo);
  const statusBase = String(o.status || '—');
  const concluida = statusBase === 'Concluída' || statusBase === 'Concluida';
  const atrasada = !concluida && dias != null && dias < 0;
  const statusTxt = atrasada ? 'Atrasada' : (statusBase === '—' ? 'Sem status' : statusBase);
  const statusCls = atrasada || statusBase === 'Atrasada' ? 'is-alert'
    : concluida || statusBase === 'Concluída' ? 'is-ok' : 'is-info';
  const prazoTag = concluida ? 'Concluída'
    : dias == null ? 'Sem prazo'
      : dias < 0 ? `${Math.abs(dias)} dia(s) em atraso` : 'No prazo';

  const tarefas = (DB.tarefas || []).filter(t => t && String(t.obra) === cod);
  const etapas = odEtapasDasTarefas(tarefas);
  const emCurso = etapas.filter(e => e.perc > 0 && e.perc < 100).sort((a, b) => b.perc - a.perc);
  const fase = emCurso.length ? emCurso[0].nome
    : (etapas.length && etapas.every(e => e.perc >= 100) ? 'Concluída' : (etapas[0] && etapas[0].nome) || 'Planejamento');
  const fisico = progressoObra(o);
  const fin = financeiroObra(o);
  const trabalhadores = (DB.trabalhadores || [])
    .filter(t => codigosObraSimples(t && t.obras).includes(cod));
  const presencaHoje = (DB.presenca || [])
    .filter(p => p && String(p.obra) === cod && String(p.data) === hoje);
  const presentes = presencaHoje.filter(p => p.presenca === 'Presente').length;
  const faltas = presencaHoje.filter(p => p.presenca === 'Falta').length;
  const almocosHoje = (DB.almocos || [])
    .filter(a => a && String(a.obra) === cod && String(a.data) === hoje);
  const almocosQtd = almocosHoje.reduce((soma, a) => soma + (Number(a.qtd) || 0), 0);

  safeSetInner('od-cover', `
    <div class="od-cover-tags">
      <span class="od-cover-tag od-cover-tag--${statusCls}">${escObra(statusTxt)}</span>
      <span class="od-cover-tag">${escObra(prazoTag)}</span>
      <span class="od-cover-tag">Fase: ${escObra(fase)}</span>
      <span class="od-cover-tag">${escObra(o.tipo || 'Obra')}</span>
    </div>
    <h1>${escObra(o.nome || cod)}</h1>
    <p class="od-cover-place"><span class="material-symbols-outlined">location_on</span>${escObra(o.end || 'Endereço não informado')}</p>
    <div class="od-cover-meta">
      <span><span class="material-symbols-outlined">person</span>${escObra(responsavelDaObra(o))} <small>· responsável</small></span>
      <span><span class="material-symbols-outlined">receipt_long</span>${escObra(o.cod)} <small>· ${escObra(o.contrato_tipo || 'contrato')}</small></span>
      <span><span class="material-symbols-outlined">calendar_month</span>Início ${escObra(odFmtDate(o.inicio))}</span>
    </div>
    <div class="od-cover-actions">
      <button type="button" class="od-btn od-btn-ghost" onclick="showPage('relatorios')"><span class="material-symbols-outlined">description</span> Relatório</button>
      <button type="button" class="od-btn od-btn-ghost" onclick="editObra(${idx})"><span class="material-symbols-outlined">edit</span> Editar</button>
      <button type="button" class="od-btn od-btn-primary" data-cod="${escObra(cod)}" onclick="abrirNovaTarefaDaObra(this.dataset.cod)"><span class="material-symbols-outlined">add</span> Nova Tarefa</button>
    </div>
  `);

  const finPct = Math.max(0, Math.min(100, Number(fin.pct) || 0));
  safeSetInner('od-kpis', `
    <div class="ux-kpi">
      <span class="ux-kpi-label">Avanço físico</span>
      <div class="ux-kpi-val">${fisico}%</div>
      <div class="ux-kpi-bar"><i style="width:${fisico}%"></i></div>
      <small>${etapas.length} etapa(s) · ${tarefas.length} tarefa(s)</small>
    </div>
    <div class="ux-kpi">
      <span class="ux-kpi-label">Financeiro</span>
      <div class="ux-kpi-val">${compactarBRL(fin.real)}</div>
      <div class="ux-kpi-bar is-dark"><i style="width:${finPct}%"></i></div>
      <small>de ${compactarBRL(fin.previsto)} · saldo ${compactarBRL(Math.max(0, fin.previsto - fin.real))}</small>
    </div>
    <div class="ux-kpi">
      <span class="ux-kpi-label">Prazo</span>
      <div class="ux-kpi-val">${dias == null ? '—' : Math.abs(dias)}<small>${dias == null ? '' : ' dia(s)'}</small></div>
      <small>${concluida ? 'Obra concluída' : dias == null ? 'Sem prazo informado' : dias < 0 ? 'Atrasada' : 'Para a entrega'} · ${escObra(odFmtDate(o.prazo))}</small>
    </div>
    <div class="ux-kpi">
      <span class="ux-kpi-label">Equipe hoje</span>
      <div class="ux-kpi-val">${presentes}<small>/${trabalhadores.length}</small></div>
      <div class="ux-kpi-bar is-green"><i style="width:${trabalhadores.length ? Math.round(presentes / trabalhadores.length * 100) : 0}%"></i></div>
      <small>${faltas} falta(s) · ${almocosQtd} almoço(s)</small>
    </div>
  `);

  safeSetInner('od-etapas', `
    <div class="od-card-head">
      <div><h2>Etapas da obra</h2><p>Avanço por etapa e período previsto</p></div>
      <button type="button" class="od-link" onclick="irParaObraNaTela('tarefas', 'tar-obra-filter', this.dataset.cod, 'renderTarefas')" data-cod="${escObra(cod)}">Ver tarefas <span class="material-symbols-outlined">arrow_forward</span></button>
    </div>
    ${etapas.length ? `<ul class="od-etapas-lista">${etapas.map(e => {
      const classe = e.perc >= 100 ? 'is-ok' : e.perc > 0 ? 'is-danger' : '';
      return `<li>
        <div class="od-etapa-nome"><span class="od-etapa-ico ${classe}"><span class="material-symbols-outlined">${e.perc >= 100 ? 'check' : 'construction'}</span></span>
          <span><b>${escObra(e.nome)}</b><small>${escObra(e.inicio || e.prazo ? `${odFmtDate(e.inicio)} – ${odFmtDate(e.prazo)}` : 'Sem datas informadas')}</small></span>
        </div>
        <div class="ux-kpi-bar"><i class="${classe}" style="width:${e.perc}%"></i></div>
        <b class="od-etapa-pct">${e.perc}%</b>
      </li>`;
    }).join('')}</ul>` : '<div class="od-empty">Cadastre tarefas com etapa para acompanhar o cronograma.</div>'}
  `);

  const equipesMapa = new Map();
  trabalhadores.forEach(t => {
    const chave = String(t.equipe || t.funcao || 'Sem equipe');
    equipesMapa.set(chave, (equipesMapa.get(chave) || 0) + 1);
  });
  const equipes = [...equipesMapa.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  safeSetInner('od-equipe', `
    <div class="od-card-head"><div><h2>Equipe</h2><p>${escObra(cidadeDaObra(o))}</p></div><span class="od-count">${trabalhadores.length} pessoa(s)</span></div>
    <div class="od-equipe-numeros">
      <div><b>${presentes}</b><span>presentes hoje</span></div>
      <div class="is-alert"><b>${faltas}</b><span>faltas</span></div>
      <div><b>${almocosQtd}</b><span>almoços</span></div>
    </div>
    ${equipes.length ? `<ul class="od-lista-simples">${equipes.map(([nome, total]) => `<li><span>${escObra(nome)}</span><b>${total}</b></li>`).join('')}</ul>`
      : '<div class="od-empty">Nenhum trabalhador vinculado a esta obra.</div>'}
    <div class="od-responsavel"><span class="od-avatar">${escObra(String(responsavelDaObra(o)).slice(0, 2).toUpperCase())}</span>
      <span><b>${escObra(responsavelDaObra(o))}</b><small>Responsável técnico</small></span>
      <button type="button" class="od-icon-btn" onclick="showPage('trabalhadores')" title="Ver equipe" aria-label="Ver equipe"><span class="material-symbols-outlined">arrow_forward</span></button>
    </div>
  `);

  const abertas = tarefas
    .filter(t => t && String(t.status) !== 'Concluída')
    .sort((a, b) => String(a.prazo || '9999').localeCompare(String(b.prazo || '9999')))
    .slice(0, 5);
  safeSetInner('od-tarefas', `
    <div class="od-card-head">
      <div><h2>Tarefas em aberto</h2><p>${abertas.length} de ${tarefas.length} tarefa(s) da obra</p></div>
      <button type="button" class="od-link" data-cod="${escObra(cod)}" onclick="verTarefasDaObra(this.dataset.cod)">Quadro completo <span class="material-symbols-outlined">arrow_forward</span></button>
    </div>
    ${abertas.length ? `<ul class="od-lista-tarefas">${abertas.map(t => {
      const atraso = t.prazo && String(t.prazo) < hoje;
      return `<li><span class="material-symbols-outlined">${atraso ? 'warning' : 'task'}</span>
        <span><b>${escObra(t.desc || 'Tarefa')}</b><small>${escObra(t.etapa || 'Sem etapa')} · ${escObra(odFmtDate(t.prazo))}</small></span>
        <span class="od-tag ${atraso ? 'is-alert' : ''}">${escObra(atraso ? 'Atrasada' : (t.status || 'A fazer'))}</span></li>`;
    }).join('')}</ul>` : '<div class="od-empty">Todas as tarefas desta obra estão concluídas.</div>'}
  `);

  const board = window.buildOrcamentoBoard ? window.buildOrcamentoBoard(DB, { obra: cod }) : { grupos: [], totais: {} };
  const grupos = (board.grupos || []).slice(0, 6);
  const totalPrevisto = Number(board.totais && board.totais.prev) || 0;
  safeSetInner('od-orcamento', `
    <div class="od-card-head">
      <div><h2>Orçamento por etapa</h2><p>Previsto × medido · ${compactarBRL(totalPrevisto)} contratados</p></div>
      <button type="button" class="od-link" data-cod="${escObra(cod)}" onclick="irParaObraNaTela('orcamento', 'orc-filtro-obra', this.dataset.cod, 'renderOrcamento')">Abrir orçamento <span class="material-symbols-outlined">arrow_forward</span></button>
    </div>
    ${grupos.length ? `<ul class="od-orcamento-lista">${grupos.map(g => {
      const prev = Number(g.subtotais && g.subtotais.prev) || 0;
      const medido = Number(g.subtotais && g.subtotais.medido) || 0;
      const larguraPrev = totalPrevisto > 0 ? Math.min(100, prev / totalPrevisto * 100) : 0;
      const larguraMed = prev > 0 ? Math.min(100, medido / prev * 100) : 0;
      return `<li><div class="od-orcamento-topo"><b>${escObra(g.etapa || 'Sem etapa')}</b><span>${compactarBRL(medido)} / ${compactarBRL(prev)}</span></div>
        <div class="ux-kpi-bar is-dark"><i style="width:${larguraPrev}%"></i></div>
        <div class="ux-kpi-bar"><i style="width:${larguraMed}%"></i></div></li>`;
    }).join('')}</ul>
    <div class="od-legenda"><span><i class="is-dark"></i> Previsto</span><span><i></i> Medido</span></div>`
      : '<div class="od-empty">Cadastre serviços no Orçamento para comparar previsto e medido.</div>'}
  `);

  const resumoMed = window.buildMedicaoResumo ? window.buildMedicaoResumo(DB, cod) : { medicoes: [], servicos: [], totais: {} };
  const servicoMedPorChave = new Map((resumoMed.servicos || []).map(sv => [sv.key, sv]));
  const medicoes = (resumoMed.medicoes || []).slice(0, 4);
  safeSetInner('od-medicoes', `
    <div class="od-card-head">
      <div><h2>Medições</h2><p>${compactarBRL((resumoMed.totais && resumoMed.totais.aAprovar) || 0)} a aprovar</p></div>
      <button type="button" class="od-link" data-cod="${escObra(cod)}" onclick="irParaObraNaTela('medicao', 'med-filter-obra', this.dataset.cod, 'renderMedicao')">Ver todas <span class="material-symbols-outlined">arrow_forward</span></button>
    </div>
    ${medicoes.length ? `<ul class="od-lista-medicoes">${medicoes.map(m => {
      const aprovBase = window.medicaoAprovacao ? window.medicaoAprovacao(m) : (m.aprovacao || 'Aprovada');
      const svMed = window.medicaoServiceKey ? servicoMedPorChave.get(window.medicaoServiceKey(m)) : null;
      const aprov = aprovBase === 'Aprovada' && svMed && svMed.aprovacaoExibicao
        ? svMed.aprovacaoExibicao.rotulo : aprovBase;
      const classe = aprov === 'Aprovada' ? 'is-ok' : aprov === 'Rejeitada' ? 'is-alert' : 'is-warn';
      return `<li><span><b>${escObra(m.cod || m.servico || 'Medição')}</b><small>${escObra(m.servico || m.etapa || '—')} · ${escObra(odFmtDate(m.semana || m.data))}</small></span>
        <span class="od-tag ${classe}">${escObra(aprov)}</span><b>${compactarBRL(m.vtotal)}</b></li>`;
    }).join('')}</ul>` : '<div class="od-empty">Nenhuma medição lançada nesta obra.</div>'}
  `);

  const movs = (DB.movEstoque || [])
    .filter(m => m && (String(m.obra) === cod || String(m.obra) === String(o.nome)))
    .sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')))
    .slice(0, 4);
  safeSetInner('od-estoque', `
    <div class="od-card-head">
      <div><h2>Movimentações de estoque</h2><p>Últimos registros vinculados à obra</p></div>
      <button type="button" class="od-link" onclick="showPage('movEstoque')">Ver movimentações <span class="material-symbols-outlined">arrow_forward</span></button>
    </div>
    ${movs.length ? `<ul class="od-lista-simples">${movs.map(m => `<li><span>${escObra(m.mat || m.codMat || 'Material')} <small>· ${escObra(m.tipo || 'Movimentação')} · ${escObra(odFmtDate(m.data))}</small></span><b>${escObra(m.qtd || '—')}</b></li>`).join('')}</ul>`
      : '<div class="od-empty">Sem movimentações registradas para esta obra.</div>'}
  `);

  const todasMedicoes = (DB.medicao || []).filter(m => m && String(m.obra) === cod);
  const fotos = [];
  tarefas.forEach(t => {
    const lista = odFotosDoRegistro(t);
    lista.forEach((url, i) => fotos.push({
      url, legenda: odLegendaFoto(t, i, lista.length), data: String(t.conclusao || t.prazo || t.criacao || ''), origem: 'Tarefa'
    }));
  });
  todasMedicoes.forEach(m => {
    const lista = odFotosDoRegistro(m);
    lista.forEach((url, i) => fotos.push({
      url, legenda: odLegendaFoto(m, i, lista.length), data: String(m.semana || m.data || ''), origem: 'Medição'
    }));
  });
  (DB.fotos_obra || [])
    .filter(f => f && f.url && String(f.obra) === cod)
    .forEach(f => fotos.push({
      url: f.url, legenda: f.legenda || 'Foto da obra', data: String(f.data || ''), origem: 'WhatsApp'
    }));
  fotos.sort((a, b) => b.data.localeCompare(a.data));
  const recentes = fotos.slice(0, 8);
  safeSetInner('od-evidencias', `
    <div class="od-card-head">
      <div><h2>Evidências recentes</h2><p>${fotos.length} ${fotos.length === 1 ? 'foto' : 'fotos'} registrada${fotos.length === 1 ? '' : 's'} na obra</p></div>
      <button type="button" class="od-link" data-cod="${escObra(cod)}" onclick="irParaObraNaTela('fotos', 'fotos-obra-filter', this.dataset.cod, 'renderFotos')">Galeria <span class="material-symbols-outlined">arrow_forward</span></button>
    </div>
    ${recentes.length ? `<div class="od-fotos-grade">${recentes.map(f => `<figure>
      <img src="${escObra(f.url)}" alt="${escObra(f.legenda)}" data-photo="${escObra(f.url)}" onclick="openLightbox(this.dataset.photo)" loading="lazy">
      <figcaption><b>${escObra(f.legenda)}</b><small>${escObra(f.origem)} · ${escObra(odFmtDate(f.data))}</small></figcaption>
    </figure>`).join('')}</div>`
      : '<div class="od-empty">Ainda não há fotos nesta obra. Registre uma evidência em uma tarefa, medição ou envie uma foto ao bot do WhatsApp com a obra na legenda.</div>'}
  `);

  const eventos = [];
  tarefas.filter(t => t && String(t.conclusao || '') === hoje).forEach(t =>
    eventos.push({ texto: `Tarefa concluída: ${t.desc || 'Tarefa'}`, tipo: 'ok' }));
  tarefas.filter(t => t && String(t.criacao || '') === hoje && String(t.conclusao || '') !== hoje).forEach(t =>
    eventos.push({ texto: `Nova tarefa: ${t.desc || 'Tarefa'}`, tipo: 'info' }));
  todasMedicoes.filter(m => String(m.semana || m.data || '') === hoje).forEach(m =>
    eventos.push({ texto: `Medição registrada: ${m.servico || m.etapa || 'Medição'}`, tipo: 'info' }));
  almocosHoje.forEach(a =>
    eventos.push({ texto: `Almoço lançado para ${a.empreiteiro || 'equipe'}`, tipo: 'warn' }));
  tarefas.filter(t => t && t.prazo && String(t.prazo) < hoje && String(t.status) !== 'Concluída').slice(0, 3).forEach(t =>
    eventos.push({ texto: `Prazo vencido: ${t.desc || 'Tarefa'}`, tipo: 'alert' }));

  safeSetInner('od-diario', `
    <div class="od-card-head">
      <div><h2>Diário de obra</h2><p>${escObra(odFmtDate(hoje))} · montado com os registros do dia</p></div>
      <span class="od-tag ${eventos.length ? 'is-ok' : ''}">${eventos.length ? 'Atualizado' : 'Sem registros'}</span>
    </div>
    ${eventos.length ? `<ul class="od-diario-lista">${eventos.slice(0, 8).map(ev => `<li class="${ev.tipo}"><span class="material-symbols-outlined">${ev.tipo === 'ok' ? 'check_circle' : ev.tipo === 'alert' ? 'warning' : 'schedule'}</span>${escObra(ev.texto)}</li>`).join('')}</ul>`
      : '<div class="od-empty">Nenhum lançamento para hoje. O diário é montado a partir de tarefas, medições e almoços.</div>'}
    <button type="button" class="od-btn od-btn-ghost od-diario-btn" onclick="showPage('relatorios')"><span class="material-symbols-outlined">description</span> Ver relatório completo</button>
  `);
}

/** KPIs da tela. DB já chega filtrado pelo escopo de obras do usuário. */
function obrasKpis() {
  const obras = DB.obras || [];
  const limite = typeof getPlanLimits === 'function' ? getPlanLimits().obras : obras.length;
  const carteira = obras.reduce((acc, o) => acc + (Number(o && o.orc) || 0), 0);
  const avancos = obras.map(progressoObra);
  const avanco = avancos.length ? Math.round(avancos.reduce((a, b) => a + b, 0) / avancos.length) : 0;
  const cods = new Set(obras.map(o => String(o.cod)));
  const equipe = (DB.trabalhadores || [])
    .filter(t => codigosObraSimples(t && t.obras).some(c => cods.has(c))).length;
  const hoje = getTodayBR();
  const vencida = (o) => {
    const p = prazoISO(o.prazo);
    return !!p && p < hoje && o.status !== 'Concluída';
  };
  return {
    total: obras.length,
    limite,
    carteira,
    avanco,
    equipe,
    vencidas: obras.filter(vencida).length,
    atencao: obras.filter(o => vencida(o) || o.status === 'Pausada' || o.status === 'Atrasada').length
  };
}

/** Devolve { obra, idx }; idx é o índice original em DB.obras para editar/excluir. */
function obrasFiltradasParaTela() {
  const valor = (id) => {
    const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
    return el ? String(el.value || '').trim() : '';
  };
  const nome = valor('obras-filtro-nome').toLocaleLowerCase('pt-BR');
  const cidade = valor('obras-filtro-cidade');
  const responsavel = valor('obras-filtro-responsavel');
  const prazo = valor('obras-filtro-prazo');
  const hoje = getTodayBR();
  const daqui30 = new Date(`${hoje}T12:00:00`);
  daqui30.setDate(daqui30.getDate() + 30);
  const limite30 = `${daqui30.getFullYear()}-${String(daqui30.getMonth() + 1).padStart(2, '0')}-${String(daqui30.getDate()).padStart(2, '0')}`;

  return (DB.obras || []).map((obra, idx) => ({ obra, idx })).filter(({ obra }) => {
    if (obraTabAtual !== 'todas' && abaDaObra(obra.status) !== obraTabAtual) return false;
    if (nome && !`${obra.nome || ''} ${obra.cod || ''}`.toLocaleLowerCase('pt-BR').includes(nome)) return false;
    if (cidade && cidadeDaObra(obra) !== cidade) return false;
    if (responsavel && responsavelDaObra(obra) !== responsavel) return false;
    if (prazo) {
      const p = prazoISO(obra.prazo);
      if (prazo === 'sem' && p) return false;
      if (prazo === 'vencidas' && !(p && p < hoje)) return false;
      if (prazo === '30dias' && !(p && p >= hoje && p <= limite30)) return false;
    }
    return true;
  });
}

function preencherSelectObra(id, valores, placeholder) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(id);
  if (!el) return;
  const atual = el.value;
  el.innerHTML = `<option value="">${escObra(placeholder)}</option>` +
    valores.map(v => `<option value="${escObra(v)}">${escObra(v)}</option>`).join('');
  if (valores.includes(atual)) el.value = atual;
}

function renderObras() {
  const todas = DB.obras || [];
  const visiveis = obrasFiltradasParaTela();
  const k = obrasKpis();

  safeSetInner('obras-summary', `
    <div class="ux-kpi"><div class="ux-kpi-label">Total de obras</div><div class="ux-kpi-val">${k.total}<span class="ux-kpi-sub">${k.limite >= 99 ? 'ilimitado no plano' : `/ ${k.limite} no plano`}</span></div></div>
    <div class="ux-kpi"><div class="ux-kpi-label">Carteira contratada</div><div class="ux-kpi-val">${compactarBRL(k.carteira)}</div></div>
    <div class="ux-kpi"><div class="ux-kpi-label">Avanço médio</div><div class="ux-kpi-val">${k.avanco}%</div></div>
    <div class="ux-kpi"><div class="ux-kpi-label">Equipe alocada</div><div class="ux-kpi-val">${k.equipe}<span class="ux-kpi-sub">pessoas</span></div></div>
    <div class="ux-kpi"><div class="ux-kpi-label">Atrasadas</div><div class="ux-kpi-val is-alert">${k.vencidas}<span class="ux-kpi-sub">· ${k.atencao} em atenção</span></div></div>
  `);

  safeSetInner('obras-tabs', ABAS_OBRAS.map(([key, label]) => {
    const total = key === 'todas' ? todas.length : todas.filter(o => abaDaObra(o.status) === key).length;
    return `<button type="button" class="or-tab ${obraTabAtual === key ? 'is-active' : ''}" onclick="setObrasTab('${key}')">${label}<span>${total}</span></button>`;
  }).join(''));

  const cidades = [...new Set(todas.map(cidadeDaObra).filter(v => v && v !== '—'))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const responsaveis = [...new Set(todas.map(responsavelDaObra).filter(v => v && v !== '—'))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  preencherSelectObra('obras-filtro-cidade', cidades, 'Cidade');
  preencherSelectObra('obras-filtro-responsavel', responsaveis, 'Responsável');

  safeSetInner('obras-grid', visiveis.length ? visiveis.map(({ obra: o, idx }) => {
    const fisico = progressoObra(o);
    const fin = financeiroObra(o);
    const equipe = equipeDaObra(o);
    const status = String(o.status || '—');
    const tonais = {
      'Em andamento': 'blue', 'Atrasada': 'red', 'Concluída': 'green', 'Concluida': 'green',
      'Planejada': 'amber', 'Pausada': 'gray', 'Paralisada': 'gray'
    };
    const p = prazoISO(o.prazo);
    const atrasada = !!p && p < getTodayBR() && status !== 'Concluída';
    return `
      <article class="or-card">
        <div class="or-card-top">
          <span class="or-badge or-badge--${atrasada ? 'red' : (tonais[status] || 'gray')}">${escObra(atrasada ? 'Atrasada' : status)}</span>
          <span class="or-card-code">${escObra(o.cod)}</span>
        </div>
        <div class="or-card-body">
          <h3 class="or-card-title">${escObra(o.nome)}</h3>
          <p class="or-card-meta">${escObra(cidadeDaObra(o))} · ${escObra(o.tipo || '—')}</p>
          <div class="or-metric">
            <div class="or-metric-head"><span>Físico</span><b>${fisico}%</b></div>
            <div class="or-bar"><div class="or-bar-fill" style="width:${fisico}%"></div></div>
          </div>
          <div class="or-metric">
            <div class="or-metric-head"><span>Financeiro</span><b>${compactarBRL(fin.real)} / ${compactarBRL(fin.previsto)}</b></div>
            <div class="or-bar"><div class="or-bar-fill is-dark" style="width:${Math.max(0, Math.min(100, fin.pct))}%"></div></div>
          </div>
        </div>
        <div class="or-card-foot">
          <span><span class="material-symbols-outlined">groups</span>${equipe} ${equipe === 1 ? 'pessoa' : 'pessoas'}</span>
          <span><span class="material-symbols-outlined">calendar_month</span>${escObra(fmtDate(o.prazo))}</span>
        </div>
        <div class="or-card-actions">
          <button type="button" class="or-btn-mini is-primary" onclick="abrirObraDetalhe(this.dataset.cod)" data-cod="${escObra(o.cod)}">Detalhes</button>
          <button type="button" class="or-btn-mini" onclick="verTarefasDaObra(this.dataset.cod)" data-cod="${escObra(o.cod)}">Tarefas</button>
          <button type="button" class="or-btn-mini" onclick="editObra(${idx})">Editar</button>
          <button type="button" class="or-btn-mini is-danger" onclick="deleteItem('obras',${idx})">Excluir</button>
        </div>
      </article>`;
  }).join('') : '<div class="or-empty">Nenhuma obra encontrada para os filtros selecionados.</div>');

  safeSetInner('obras-tbody', visiveis.length ? visiveis.map(({ obra: o, idx }) => `<tr>
    <td data-label="Nome"><b>${escObra(o.nome)}</b></td>
    <td data-label="Cód."><span class="cod">${escObra(o.cod)}</span></td>
    <td data-label="Tipo">${escObra(o.tipo)}</td>
    <td data-label="Status">${statusBadge(escObra(o.status))}</td>
    <td data-label="Início">${escObra(fmtDate(o.inicio))}</td>
    <td data-label="Prazo">${escObra(fmtDate(o.prazo))}</td>
    <td data-label="Orç. Prev.">${fmt(o.orc)}</td>
    <td data-label="Mestre">${escObra(o.mestre)}</td>
    <td data-label="Cliente">${escObra(o.cliente)}</td>
    <td>
      <button class="btn btn-secondary btn-sm" onclick="abrirObraDetalhe(this.dataset.cod)" data-cod="${escObra(o.cod)}" title="Ver detalhes da obra" aria-label="Ver detalhes da obra" style="margin-right:8px"><span class="material-symbols-outlined md-16">apartment</span> Detalhes</button>
      <button class="btn btn-secondary btn-sm" onclick="editObra(${idx})" title="Editar obra" aria-label="Editar obra" style="margin-right:8px"><span class="material-symbols-outlined md-16">edit</span> Editar</button>
      <button class="btn btn-danger btn-sm" onclick="deleteItem('obras',${idx})">Excluir</button>
    </td>
  </tr>`).join('') : '<tr class="empty-row"><td colspan="10" style="text-align:center;padding:24px;color:var(--text3)">Nenhuma obra encontrada para os filtros selecionados.</td></tr>');
  if (typeof atualizarBarraFiltrosRecolhiveis === 'function') atualizarBarraFiltrosRecolhiveis('obras');
}

function setObrasTab(tab) {
  obraTabAtual = ABAS_OBRAS.some(([key]) => key === tab) ? tab : 'todas';
  renderObras();
}

function setObrasView(view) {
  const grade = document.getElementById('obras-grid');
  const lista = document.getElementById('obras-list');
  if (!grade || !lista) return;
  const ehLista = view === 'list';
  grade.hidden = ehLista;
  lista.hidden = !ehLista;
  const btnGrid = document.getElementById('obras-view-grid');
  const btnList = document.getElementById('obras-view-list');
  if (btnGrid) btnGrid.classList.toggle('is-active', !ehLista);
  if (btnList) btnList.classList.toggle('is-active', ehLista);
}

window.renderObras = renderObras;
window.setObrasTab = setObrasTab;
window.setObrasView = setObrasView;
window.abrirObraDetalhe = abrirObraDetalhe;
window.renderObraDetalhe = renderObraDetalhe;
window.setObraDetalheTab = setObraDetalheTab;
window.abrirNovaTarefaDaObra = abrirNovaTarefaDaObra;
window.irParaObraNaTela = irParaObraNaTela;
window.obrasKpis = obrasKpis;
window.obrasFiltradasParaTela = obrasFiltradasParaTela;

// ==================== TRABALHADORES ====================
// ==================== VÍNCULO FINANCEIRO ↔ TRABALHADOR ====================
// Lançamentos manuais (adiantamento, empreiteiro etc.) podem apontar para um
// trabalhador pelo código (`trab`). Registros antigos sem código continuam
// casando pelo nome do beneficiário.
function normNome(v) {
  return String(v == null ? '' : v).normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
window.normNome = normNome;

function finVinculadoAoTrabalhador(f, t) {
  if (!f || !t) return false;
  const admissaoOk = !t.admissao || !f.data || String(f.data) >= String(t.admissao);
  if (!admissaoOk) return false;
  if (f.trab) return String(f.trab) === String(t.cod);
  if (f.source === 'pre') return normNome(f.forn) === normNome(t.nome);
  return ['adiantamento', 'empreiteiro'].includes(normNome(f.tipo))
    && normNome(f.forn) === normNome(t.nome);
}
window.finVinculadoAoTrabalhador = finVinculadoAoTrabalhador;

function finValorEntrada(f) {
  if (!f) return 0;
  if (f.status === 'Parcial') return parseMoney(f.valpago);
  return parseMoney(f.valpago) || parseMoney(f.real) || parseMoney(f.prev);
}
window.finValorEntrada = finValorEntrada;

function finEntradaPaga(f) {
  return !!f && (f.status === 'Pago' || f.status === 'Parcial' || f.pgtoStatus === 'Pago');
}

function popularDestinoFinanceiro(incluirValor) {
  const sel = document.getElementById('fn-destino');
  if (!sel) return;
  const atual = sel.value;
  const esc = window.escHtml || ((v) => String(v == null ? '' : v));
  // Destino é da obra do lançamento: trabalhador vinculado à obra e
  // empreiteiro do orçamento daquela obra — nunca o cadastro inteiro.
  const obra = document.getElementById('fn-obra')?.value || '';
  const trab = trabalhadoresDaObraTela(obra).filter(t => t &&
    normNome(t.status) !== 'inativo' &&
    (typeof trabNoEscopoAtual !== 'function' || trabNoEscopoAtual(t)) &&
    (!obra || !window.trabNaObra || window.trabNaObra(t, obra)));
  const nomesTrab = new Set(trab.map(t => normNome(t.nome)));
  const empreiteiros = [...new Set((DB.orcamento || [])
    .filter(o => !obra || (o && o.obra === obra))
    .map(o => String(o && o.empreiteiro || '').trim())
    .filter(nome => nome && !nomesTrab.has(normNome(nome))))];
  let html = '<option value="">— Avulso (sem vínculo) —</option>';
  if (trab.length) {
    html += '<optgroup label="Trabalhadores da obra">' + trab.map(t =>
      `<option value="trab:${esc(t.cod)}">${esc(t.nome)}${t.funcao ? ' — ' + esc(t.funcao) : ''}</option>`
    ).join('') + '</optgroup>';
  }
  if (empreiteiros.length) {
    html += '<optgroup label="Empreiteiros do orçamento da obra">' + empreiteiros.map(nome =>
      `<option value="emp:${esc(nome)}">${esc(nome)}</option>`
    ).join('') + '</optgroup>';
  }
  // Edição de lançamento legado cujo destino não está mais vinculado à
  // obra: mantém a opção para não apagar o vínculo em silêncio ao salvar.
  const manter = incluirValor || '';
  if (manter && !html.includes(`value="${esc(manter)}"`)) {
    const rotulo = manter.startsWith('trab:')
      ? ((DB.trabalhadores || []).find(t => String(t.cod) === manter.slice(5)) || {}).nome || manter.slice(5)
      : manter.replace(/^emp:/, '');
    html += `<option value="${esc(manter)}">${esc(rotulo)} (vínculo atual)</option>`;
  }
  sel.innerHTML = html;
  // Seleção que não pertence à obra nova é limpa (volta para avulso).
  sel.value = atual && [...sel.options].some(o => o.value === atual) ? atual : '';
}
window.popularDestinoFinanceiro = popularDestinoFinanceiro;

// Trocar a obra do lançamento recarrega destino e etapas daquela obra.
function onFinObraChange() {
  popularDestinoFinanceiro();
  popularEtapasFinanceiro();
  atualizarSaldoFinanceiroDiarista();
}
window.onFinObraChange = onFinObraChange;

function popularEtapasFinanceiro() {
  const dl = document.getElementById('fn-etapas-list');
  if (!dl) return;
  const obra = document.getElementById('fn-obra')?.value || '';
  const etapas = [...new Set((DB.orcamento || [])
    .filter(o => o && (!obra || o.obra === obra))
    .map(o => o.etapa).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const esc = window.escHtml || ((v) => String(v == null ? '' : v));
  dl.innerHTML = etapas.map(e => `<option value="${esc(e)}">`).join('');
}
window.popularEtapasFinanceiro = popularEtapasFinanceiro;

function onFinDestinoChange() {
  const sel = document.getElementById('fn-destino');
  const forn = document.getElementById('fn-forn');
  if (!sel || !forn) return;
  const v = sel.value || '';
  if (v.startsWith('trab:')) {
    const t = (DB.trabalhadores || []).find(x => String(x.cod) === v.slice(5));
    if (t) forn.value = t.nome || '';
  } else if (v.startsWith('emp:')) {
    forn.value = v.slice(4);
  }
  atualizarSaldoFinanceiroDiarista();
}
window.onFinDestinoChange = onFinDestinoChange;

// Ao selecionar um diarista num lançamento Diarista/Adiantamento, o
// Vl. Previsto nasce com o saldo dele na obra até a data do lançamento
// (diárias geradas − já pago), sem precisar conferir a aba Financeiro.
// O Vl. Realizado continua sendo quanto será pago agora; salvar grava o
// marcador pagamentoDiarista e o Financeiro abate das presenças.
// `preservarPrev` (abrir edição) só mostra a composição, sem reescrever
// o previsto histórico; trocar trabalhador/obra/data/tipo recalcula.
function atualizarSaldoFinanceiroDiarista(opcoes = {}) {
  const sel = document.getElementById('fn-destino');
  const tipo = document.getElementById('fn-tipo')?.value || '';
  const hint = document.getElementById('fn-saldo-diarista');
  const limpar = () => {
    if (sel && sel.dataset) delete sel.dataset.saldoDiarista;
    if (hint) { hint.style.display = 'none'; hint.textContent = ''; }
    return null;
  };
  if (!sel || !String(sel.value || '').startsWith('trab:')) return limpar();
  if (!['Diarista', 'Adiantamento'].includes(tipo)) return limpar();
  const t = (DB.trabalhadores || []).find(x => String(x.cod) === sel.value.slice(5));
  if (!t || typeof window.saldoDiarista !== 'function') return limpar();

  const obra = document.getElementById('fn-obra')?.value || '';
  const data = document.getElementById('fn-data')?.value || '';
  const editIdx = parseEditIdx(document.getElementById('fn-edit-idx')?.value);
  const saldo = window.saldoDiarista(DB, t, {
    obra, data, excludeFinanceiroIdx: editIdx
  });
  if (saldo.ehCLT) {
    if (sel.dataset) delete sel.dataset.saldoDiarista;
    if (hint) {
      hint.style.display = '';
      hint.textContent = `${t.nome} é CLT: fecha mensal no Financeiro, sem saldo de diária para adiantar por aqui.`;
    }
    return saldo;
  }

  if (sel.dataset) sel.dataset.saldoDiarista = '1';
  const tipoEl = document.getElementById('fn-tipo');
  if (editIdx < 0 && tipoEl && tipoEl.value === 'Diarista'
    && tipoEl.dataset?.editado !== '1') {
    tipoEl.value = 'Adiantamento';
  }
  if (!opcoes.preservarPrev) {
    // Vl. Previsto e a folha aberta liquida (o numero do Fechamento de
    // Folha), nao o saldo historico integral de todos os meses.
    setMoneyInput('fn-prev', saldo.folhaAbertaPositiva ?? saldo.saldoPositivo);
    const desc = document.getElementById('fn-desc');
    if (desc && editIdx < 0 && !desc.value.trim()) {
      desc.value = `Adiantamento — ${t.nome || ''}`.trim();
    }
  }
  if (hint) {
    hint.style.display = '';
    const rotulosDivergencia = {
      antes_da_admissao: 'pendente(s) antes da admissão cadastrada, fora do histórico',
      apos_a_data: 'pendente(s) depois da data do lançamento, fora do histórico até a data',
      falta_com_total: 'falta(s) com total gravado, que a folha conta e o histórico não',
      status_pago_nao_exato: 'já paga(s) no histórico, ainda pendente(s) na folha',
      sem_codigo_fora_da_folha: 'sem código de trabalhador, fora da linha da folha',
      codigo_reaproveitado_outro_nome: 'de outro nome com o mesmo código, fora da linha da folha',
      valor_divergente: 'com valor divergente entre folha e histórico'
    };
    const divergencias = (saldo.divergenciasFolhaHistorico || [])
      .map(d => d.motivo === 'reservado_lancamento_pendente'
        ? `reservado em lançamento pendente, fora do histórico até pagar (${fmt(d.valor)})`
        : `${formatarDiasPresenca(d.dias)} dia(s) ${rotulosDivergencia[d.motivo] || d.motivo} (${fmt(d.valor)})`)
      .join('; ');
    const historico = `Saldo histórico integral nesta obra até a data: diárias geradas ${fmt(saldo.gerado)} − já pago ${fmt(saldo.jaPago)}`
      + ` (presença ${fmt(saldo.pagoPresenca)} + lançamentos ${fmt(saldo.pagoManual)}) = ${fmt(saldo.saldo)}.`;
    const folha = `Folha aberta de ${t.nome} nesta obra: ${formatarDiasPresenca(saldo.folhaAbertaDias)} dia(s) pendente(s) ${fmt(saldo.folhaAbertaBruta)}`
      + ` − adiantamentos já pagos ${fmt(saldo.pagoManual)}`
      + (saldo.reservadoManual > 0
        ? ` − reservado em lançamento pendente ${fmt(saldo.reservadoManual)}` : '')
      + ` = ${fmt(saldo.folhaAbertaLiquida)}`;
    hint.textContent = saldo.folhaAbertaLiquida > 0
      ? `${folha}. Vl. Previsto preenchido com a folha aberta; informe no Vl. Realizado quanto vai pagar agora e o valor abate direto do Financeiro. ${historico}`
      : saldo.folhaAbertaLiquida < 0
        ? `${folha} (já pago/reservado ${fmt(Math.abs(saldo.folhaAbertaLiquida))} além da folha aberta). Vl. Previsto fica zerado; um novo pagamento abate das próximas diárias. ${historico}`
        : `${folha}. Um pagamento agora vira adiantamento e abate das próximas diárias. ${historico}`;
    if (Math.abs(saldo.diferencaFolhaHistorico || 0) >= 0.005) {
      hint.textContent += ` Diferença folha × histórico: ${fmt(saldo.diferencaFolhaHistorico)}`
        + (divergencias ? ` — ${divergencias}.` : '.');
    }
    if (editIdx >= 0 && opcoes.preservarPrev) {
      hint.textContent += ' Este lançamento ficou fora da conta e o Vl. Previsto gravado não foi alterado.';
    }
  }
  if (typeof calcFinDiff === 'function') calcFinDiff();
  aplicarPadraoPagoAdiantamentoDiarista();
  if (document.getElementById('fn-status')?.value === 'Parcial'
    && typeof window.calcParcial === 'function') window.calcParcial('fn');
  return saldo;
}
window.atualizarSaldoFinanceiroDiarista = atualizarSaldoFinanceiroDiarista;

// Adiantamento de diarista com Vl. Realizado preenchido nasce Pago:
// realizado e dinheiro que saiu (print 24/12/2026: quatro adiantamentos
// lancados com valor nasceram Pendentes e abateram presenca como se
// pagos). So no modal financeiro, lancamento novo, com saldo do
// diarista selecionado e status ainda no padrao — trocar o status na
// mao (promessa) e respeitado. Edicao nunca muda status sozinha. O bot
// ja nasce Pago salvo "pendente" explicito; solicitacao aprovada segue
// nascendo Pendente no servidor (admin decide, dinheiro nao saiu).
function aplicarPadraoPagoAdiantamentoDiarista() {
  const sel = document.getElementById('fn-destino');
  const statusEl = document.getElementById('fn-status');
  if (!sel || !statusEl) return;
  if (sel.dataset?.saldoDiarista !== '1') return;
  if (parseEditIdx(document.getElementById('fn-edit-idx')?.value) >= 0) return;
  if (statusEl.value !== 'Pendente' || statusEl.dataset?.editado === '1') return;
  if (!(parseMoney(document.getElementById('fn-real')?.value) > 0)) return;
  statusEl.value = 'Pago';
  if (typeof window.toggleParcial === 'function') window.toggleParcial('fn');
  else if (typeof window.syncValpagoPorStatus === 'function') {
    window.syncValpagoPorStatus('fn');
  }
}
window.aplicarPadraoPagoAdiantamentoDiarista = aplicarPadraoPagoAdiantamentoDiarista;

// Sugestões de etapa do orçamento: só etapas já usadas na obra selecionada.
function popularEtapasOrcamento() {
  const dl = document.getElementById('oc-etapas-list');
  if (!dl) return;
  const obra = document.getElementById('oc-obra')?.value || '';
  const etapas = [...new Set((DB.orcamento || [])
    .filter(o => o && (!obra || o.obra === obra))
    .map(o => o.etapa).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const esc = window.escHtml || ((v) => String(v == null ? '' : v));
  dl.innerHTML = etapas.map(e => `<option value="${esc(e)}">`).join('');
}
window.popularEtapasOrcamento = popularEtapasOrcamento;

// Sugestões de etapa da compra: etapas do orçamento da obra selecionada.
function popularEtapasCompra() {
  const dl = document.getElementById('cp-etapas-list');
  if (!dl) return;
  const obra = document.getElementById('cp-obra')?.value || '';
  const etapas = [...new Set((DB.orcamento || [])
    .filter(o => o && (!obra || o.obra === obra))
    .map(o => o.etapa).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const esc = window.escHtml || ((v) => String(v == null ? '' : v));
  dl.innerHTML = etapas.map(e => `<option value="${esc(e)}">`).join('');
}
window.popularEtapasCompra = popularEtapasCompra;

// Responsável da tarefa: sugestões de trabalhadores/equipes da obra.
function popularResponsaveisTarefa() {
  const dl = document.getElementById('tf-resp-list');
  if (!dl) return;
  const obra = document.getElementById('tf-obra')?.value || '';
  const trabalhadores = trabalhadoresDaObraTela(obra).filter(t => t &&
    normNome(t.status) !== 'inativo' &&
    (typeof trabNoEscopoAtual !== 'function' || trabNoEscopoAtual(t)) &&
    (!obra || !window.trabNaObra || window.trabNaObra(t, obra)));
  const nomes = [...new Set([
    ...trabalhadores.map(t => t.equipe).filter(e => e && e !== 'Própria'),
    ...trabalhadores.map(t => t.nome).filter(Boolean)
  ])].sort((a, b) => a.localeCompare(b));
  const esc = window.escHtml || ((v) => String(v == null ? '' : v));
  dl.innerHTML = nomes.map(n => `<option value="${esc(n)}">`).join('');
}
window.popularResponsaveisTarefa = popularResponsaveisTarefa;

// Material da movimentação legada: só itens de estoque da obra de origem.
function popularMateriaisMovEstoque(incluirCod) {
  const msel = document.getElementById('mv-mat');
  if (!msel) return;
  const atual = msel.value;
  const obra = document.getElementById('mv-obra')?.value || '';
  const esc = window.escHtml || ((v) => String(v == null ? '' : v));
  const itens = (DB.estoque || []).filter(e => e && (!obra || e.obra === obra));
  let html = itens.map(e =>
    `<option value="${esc(e.cod)}">${esc(e.cod)} — ${esc(e.mat)} (${esc(e.obra)})</option>`).join('');
  const manter = incluirCod || atual;
  if (manter && !itens.some(e => String(e.cod) === String(manter))) {
    const legado = (DB.estoque || []).find(e => String(e.cod) === String(manter));
    if (legado) html += `<option value="${esc(legado.cod)}">${esc(legado.cod)} — ${esc(legado.mat)} (${esc(legado.obra)})</option>`;
  }
  msel.innerHTML = html || '<option value="">Nenhum material nesta obra</option>';
  msel.value = atual && [...msel.options].some(o => o.value === atual) ? atual : (msel.options[0]?.value || '');
  if (typeof fillMatInfo === 'function') fillMatInfo();
}
window.popularMateriaisMovEstoque = popularMateriaisMovEstoque;

function renderTrabalhadores() {
  const currentMonth = new Date().toISOString().substring(0, 7); // ISO YYYY-MM
  if (typeof popularFiltroObra === 'function') popularFiltroObra('trab-obra-filtro');
  const obraFiltro = typeof obraFiltroTela === 'function' ? obraFiltroTela('trab-obra-filtro') : '';
  // Índice original preservado: editar/excluir continuam agindo no registro correto.
  const lista = (typeof trabalhadoresDaObraTela === 'function'
    ? trabalhadoresDaObraTela(obraFiltro)
    : (DB.trabalhadores || [])
  ).map(t => ({ t, i: (DB.trabalhadores || []).indexOf(t) }))
    .filter(item => item.i >= 0 &&
      (typeof trabNoEscopoAtual !== 'function' || trabNoEscopoAtual(item.t)));

  safeSetInner('trab-tbody', lista.length
    ? lista.map(({ t, i }) => {
      // Códigos de trabalhador podem ser reaproveitados depois de uma exclusão;
      // registros anteriores à admissão pertencem ao cadastro antigo e não contam.
      const aposAdmissao = (data) => !t.admissao || !data || String(data) >= String(t.admissao);
      const pres = (DB.presenca || []).filter(p =>
        (p.trab === t.cod || p.nome === t.nome) && aposAdmissao(p.data));
      const totalAtend = pres.filter(p => (p.presenca === 'Presente' || p.presenca === 'Meio período' || p.presenca === 'Falta')).length;
      const presentCnt = pres.reduce((a, p) => a + presencaDiasTrabalhados(p), 0);
      const assid = totalAtend > 0 ? ((presentCnt / totalAtend) * 100).toFixed(0) : 0;
      const faltasMes = pres.filter(p => p.presenca === 'Falta' && (p.data || '').startsWith(currentMonth)).length;

      // Saldo acumulado pela fonte única (saldoDiarista): diárias geradas
      // − baixa na própria presença − pagamentos/adiantamentos manuais.
      const ehCLT = typeof window.trabalhadorCLT === 'function' && window.trabalhadorCLT(t);
      const saldoObj = typeof window.saldoDiarista === 'function'
        ? window.saldoDiarista(DB, t)
        : null;
      const saldo = saldoObj
        ? (saldoObj.folhaAbertaLiquida ?? saldoObj.saldo)
        : 0;
      const saldoHistorico = saldoObj ? saldoObj.saldo : 0;

      return `<tr>
          <td data-label="Cód."><span class="cod">${t.cod || '—'}</span></td>
          <td data-label="Nome / Função"><b>${t.nome}</b><br><small style="color:var(--text3)">${t.funcao || '—'}</small></td>
          <td data-label="Assiduidade (%)">
            <div style="display:flex;align-items:center;gap:8px">
              <div class="progress-bar" style="width:50px;height:6px"><div class="progress-fill" style="width:${assid}%; background:${assid > 80 ? 'var(--green)' : assid > 50 ? 'var(--orange)' : 'var(--red)'}"></div></div>
              <span style="font-weight:600;font-size:12px">${assid}%</span>
            </div>
          </td>
          <td data-label="Faltas (Mês)" style="font-weight:600;color:${faltasMes > 0 ? 'var(--red)' : 'var(--text3)'}">${faltasMes}</td>
          <td data-label="Saldo folha aberta">${ehCLT ? '<span style="color:var(--text3)" title="CLT fecha mensal no Financeiro, sem saldo de diária">CLT mensal</span>' : `<b style="color:${saldo > 0 ? 'var(--orange)' : 'var(--text3)'}" title="Folha aberta (pendências − adiantamentos pagos${saldoObj && saldoObj.reservadoManual > 0 ? ` − reservado em lançamento pendente ${fmt(saldoObj.reservadoManual)}` : ''}); saldo histórico integral: ${fmt(saldoHistorico)}">${fmt(saldo)}</b>`}</td>
          <td data-label="Diária/Salário">${ehCLT ? `${fmt(t.salarioBase)}<br><small style="color:var(--text3)">salário CLT</small>` : fmt(t.diaria)}</td>
          <td data-label="Status">${statusBadge(t.status)}</td>
          <td>
            <button class="btn btn-secondary btn-sm" onclick="editTrabalhador(${i})" title="Editar trabalhador" aria-label="Editar trabalhador" style="margin-right:8px"><span class="material-symbols-outlined md-16">edit</span> Editar</button>
            <button class="btn btn-danger btn-sm" onclick="deleteItem('trabalhadores',${i})">Excluir</button>
          </td>
        </tr>`;
    }).join('')
    : uiEmptyState('Sem Trabalhadores', 'Cadastre o primeiro pedreiro, mestre ou servente para começar.', 'engineering', 'Adicionar Trabalhador', 'openModal(\'modal-trabalhador\')'));
}

// ==================== ALMOÇOS ====================
// Espelha a usabilidade de Presença: quadro semanal navegável, clique na célula,
// busca/agrupamento/ordenação e fechamentos por empreiteiro/pagamento.
let currentAlmocoWeekOffset = 0;

function getAlmocoWeekDates() {
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  const dia = base.getDay();
  const diff = dia === 0 ? 6 : dia - 1; // segunda = 0
  const inicio = new Date(base);
  inicio.setDate(base.getDate() - diff + (currentAlmocoWeekOffset * 7));
  const nomes = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const dias = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(inicio);
    d.setDate(inicio.getDate() + i);
    dias.push({
      date: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'),
      name: nomes[i],
      display: d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    });
  }
  return dias;
}
window.getAlmocoWeekDates = getAlmocoWeekDates;

function changeAlmocoWeek(offset) {
  currentAlmocoWeekOffset += offset;
  renderQuadroAlmocos();
  const lista = (DB.almocos || []).filter(a => obraNoEscopoAtual(a.obra));
  renderAlmocosKPI(lista);
  renderFechamentosAlmocos(lista);
}
window.changeAlmocoWeek = changeAlmocoWeek;

/** String literal JS segura para dentro de um atributo onclick entre aspas duplas. */
function almocoJsString(valor) {
  return "'" + String(valor == null ? '' : valor)
    .replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    .replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/</g, '\\u003c') + "'";
}

function almocoDevido(a) {
  const total = Number(a.vtotal) || 0;
  if (a.pgtoStatus === 'Pago') return 0;
  const pago = a.pgtoStatus === 'Parcial' ? (Number(a.valpago) || 0) : 0;
  return Math.max(0, total - pago);
}

function renderQuadroAlmocos() {
  const container = document.getElementById('almoco-quadro-semanal');
  if (!container) return;

  const dias = getAlmocoWeekDates();
  const agora = new Date();
  const hojeStr = agora.getFullYear() + '-' + String(agora.getMonth() + 1).padStart(2, '0') + '-' + String(agora.getDate()).padStart(2, '0');
  if (typeof popularFiltroObra === 'function') popularFiltroObra('almoco-obra-filtro');
  const obraFiltro = typeof obraFiltroTela === 'function' ? obraFiltroTela('almoco-obra-filtro') : '';
  const candidatos = (typeof trabalhadoresDaObraTela === 'function'
    ? trabalhadoresDaObraTela(obraFiltro)
    : (DB.trabalhadores || [])
  ).filter(t => t.status === 'Ativo');
  const trabalhadores = typeof trabsNoEscopoAtual === 'function'
    ? trabsNoEscopoAtual(candidatos) : candidatos;
  if (!trabalhadores.length) {
    container.innerHTML = '<p style="text-align:center; padding:20px; color:var(--text3)">Nenhum trabalhador ativo para exibir no quadro.</p>';
    return;
  }

  let html = `<table class="almoco-board">
    <thead><tr><th class="worker-info">Empreiteiro / Trabalhador</th>
      ${dias.map(d => `<th${d.date === hojeStr ? ' class="alm-hoje"' : ''}><div class="day-header"><span class="day-name">${d.name}</span><span class="day-date">${d.display}</span></div></th>`).join('')}
    </tr></thead><tbody>`;

  trabalhadores.forEach(w => {
    html += `<tr><td class="worker-info"><b>${escHtml(w.nome)}</b><small style="color:var(--text3)">${escHtml(w.equipe || w.funcao || '—')}</small></td>`;
    dias.forEach(d => {
      const idx = (DB.almocos || []).findIndex(a => a && a.data === d.date &&
        (!obraFiltro || a.obra === obraFiltro) && obraNoEscopoAtual(a.obra) &&
        (typeof window.trabNaObra !== 'function' || window.trabNaObra(w, a.obra)) && (
        a.empreiteiro === w.nome || a.empreiteiro === w.cod || (w.equipe && a.empreiteiro === w.equipe)
      ));
      const a = idx >= 0 ? DB.almocos[idx] : null;
      let icone = '<span class="material-symbols-outlined md-16">more_horiz</span>';
      let titulo = 'Sem registro';
      let classe = 'none';
      if (a) {
        if (a.pgtoStatus === 'Pago') {
          icone = '<span class="material-symbols-outlined md-16" style="color:var(--green)">check_circle</span>';
          titulo = `Lançado e pago — ${a.qtd} ref.`;
          classe = 'pago';
        } else {
          icone = '<span class="material-symbols-outlined md-16" style="color:var(--orange)">restaurant</span>';
          titulo = `Lançado — ${a.qtd} ref. (${a.pgtoStatus || 'Pendente'})`;
          classe = 'lancado';
        }
      }
      html += `<td${d.date === hojeStr ? ' class="alm-hoje"' : ''}><div class="almoco-cell" title="${titulo}" onclick="openAlmocoModal(${almocoJsString(w.cod)}, '${d.date}', ${idx})">
        <div class="almoco-icon ${classe}">${icone}</div>
        ${a ? `<small>${escHtml(a.qtd)} ref.</small>` : ''}
      </div></td>`;
    });
    html += '</tr>';
  });
  html += '</tbody></table>';
  container.innerHTML = html;
}
window.renderQuadroAlmocos = renderQuadroAlmocos;

/** Clique na célula: edita o lançamento do dia ou abre o modal pré-preenchido. */
async function openAlmocoModal(cod, data, existingIdx = -1) {
  if (existingIdx >= 0) { editAlmoco(existingIdx); return; }
  await openModal('modal-almoco');
  setTimeout(() => {
    const t = (DB.trabalhadores || []).find(x => x.cod === cod);
    const dataEl = document.getElementById('al-data');
    if (dataEl) dataEl.value = data;
    const empEl = document.getElementById('al-empreiteiro');
    if (empEl) empEl.value = t ? t.nome : cod;
    const obraEl = document.getElementById('al-obra');
    const obraTela = typeof obraFiltroTela === 'function' ? obraFiltroTela('almoco-obra-filtro') : '';
    if (obraEl && obraTela && [...obraEl.options].some(o => o.value === obraTela)) {
      // Tela filtrada pela obra: o lançamento herda esse contexto.
      obraEl.value = obraTela;
    } else if (obraEl && t && t.obras) {
      const primeira = (window.parseObrasTrabalhador ? window.parseObrasTrabalhador(t) : [])
        .find(o => obraNoEscopoAtual(o)) || codigosObraSimples(t.obras)[0];
      if (primeira && [...obraEl.options].some(o => o.value === primeira)) obraEl.value = primeira;
    }
    if (typeof toggleAlmocoModo === 'function') toggleAlmocoModo();
  }, 300);
}
window.openAlmocoModal = openAlmocoModal;

function renderAlmocos() {
  const tbody = document.getElementById('almocos-tbody');
  if (!tbody) return;

  const lista = DB.almocos || [];
  const qStr = (document.getElementById('almoco-busca')?.value || '').toLowerCase().trim();
  const grupo = document.getElementById('almoco-group-select')?.value || '';
  const ordem = document.getElementById('almoco-sort-select')?.value || 'data_desc';

  // Filtra mantendo o índice original do array (usado por editar/excluir).
  let itens = lista.map((a, i) => ({ ...a, _idx: i }))
    .filter(a => a && obraNoEscopoAtual(a.obra));
  if (qStr) {
    itens = itens.filter(a => [fmtDate(a.data), a.data, obName(a.obra), a.empreiteiro, a.obs]
      .join(' ').toLowerCase().includes(qStr));
  }
  itens.sort((a, b) => ordem === 'data_asc'
    ? String(a.data).localeCompare(String(b.data))
    : String(b.data).localeCompare(String(a.data)));

  const chaveGrupo = (a) => grupo === 'empreiteiro'
    ? (a.empreiteiro || '—')
    : (grupo === 'obra' ? obName(a.obra) : '');
  const contagens = {};
  if (grupo) itens.forEach(a => { const k = chaveGrupo(a); contagens[k] = (contagens[k] || 0) + 1; });

  let ultimoGrupo = null;
  const html = itens.map(a => {
    const chave = chaveGrupo(a);
    let cabecalho = '';
    if (chave && chave !== ultimoGrupo) {
      cabecalho = `<tr class="group-header"><td colspan="8">${escHtml(chave)} <small style="font-weight:normal;color:var(--text3)">(${contagens[chave]})</small></td></tr>`;
      ultimoGrupo = chave;
    }
    return `${cabecalho}<tr class="alm-row">
      <td data-label="Data / Obra">${fmtDate(a.data)}<br><small style="color:var(--text3)">${obName(a.obra)}</small></td>
      <td data-label="Colaborador"><b>${escHtml(a.empreiteiro)}</b></td>
      <td data-label="Quantidade">${escHtml(a.qtd)}</td>
      <td data-label="Valor Unit.">${fmt(a.vunit)}</td>
      <td data-label="Total"><b style="color:var(--accent)">${fmt(a.vtotal)}</b></td>
      <td data-label="Status Pgto">${statusBadge(a.pgtoStatus)}</td>
      <td data-label="Pago">${fmt(a.valpago)}</td>
      <td>
        <button class="btn btn-secondary btn-sm" onclick="editAlmoco(${a._idx})" title="Editar almoço" aria-label="Editar almoço" style="margin-right:8px"><span class="material-symbols-outlined md-16">edit</span> Editar</button>
        <button class="btn btn-danger btn-sm" onclick="deleteItem('almocos',${a._idx})">Excluir</button>
      </td>
    </tr>`;
  }).join('');

  tbody.innerHTML = html || '<tr><td colspan="8" style="text-align:center; padding:20px; color:var(--text3)">Nenhum almoço registrado.</td></tr>';
  filterAlmoco(document.getElementById('almoco-busca')?.value || '');
  renderQuadroAlmocos();
  renderAlmocosKPI(lista);
  renderFechamentosAlmocos(lista);
}
window.renderAlmocos = renderAlmocos;

function renderAlmocosKPI(list) {
  const container = document.getElementById('almocos-kpi');
  if (!container) return;
  const dias = getAlmocoWeekDates();
  const ini = dias[0].date;
  const fim = dias[6].date;
  const semana = (list || []).filter(a => a && a.data >= ini && a.data <= fim && obraNoEscopoAtual(a.obra));
  const qtdSemana = semana.reduce((s, a) => s + (parseFloat(a.qtd) || 0), 0);
  const custoSemana = semana.reduce((s, a) => s + parseMoney(a.vtotal), 0);
  const pendente = semana.reduce((s, a) => s + almocoDevido(a), 0);
  const periodo = `${dias[0].display} – ${dias[6].display}`;

  container.innerHTML = `
    <div class="ux-kpi"><div><div class="ux-kpi-label">Refeições Semana <small style="font-weight:normal">${periodo}</small></div><div class="ux-kpi-val">${qtdSemana} un</div></div></div>
    <div class="ux-kpi"><div><div class="ux-kpi-label">Custo Semana <small style="font-weight:normal">${periodo}</small></div><div class="ux-kpi-val">${fmt(custoSemana)}</div></div></div>
    <div class="ux-kpi"><div><div class="ux-kpi-label">Lançamentos na Semana</div><div class="ux-kpi-val">${semana.length}</div></div></div>
    <div class="ux-kpi"><div><div class="ux-kpi-label">Pagamentos Pendentes</div><div class="ux-kpi-val is-warn-text">${fmt(pendente)}</div></div></div>
  `;
}

function renderFechamentosAlmocos(list) {
  const dias = getAlmocoWeekDates();
  const semana = (list || []).filter(a => a && a.data >= dias[0].date && a.data <= dias[6].date && obraNoEscopoAtual(a.obra));

  const porObra = {};
  const porEmpreiteiro = {};
  const pendentes = {};
  semana.forEach(a => {
    const obra = a.obra || '';
    const emp = a.empreiteiro || '—';
    if (!porObra[obra]) porObra[obra] = { qtd: 0, total: 0 };
    if (!porEmpreiteiro[emp]) porEmpreiteiro[emp] = { qtd: 0, total: 0 };
    if (!pendentes[obra]) pendentes[obra] = { lancamentos: 0, valor: 0 };
    const qtd = parseFloat(a.qtd) || 0;
    const total = parseMoney(a.vtotal);
    porObra[obra].qtd += qtd; porObra[obra].total += total;
    porEmpreiteiro[emp].qtd += qtd; porEmpreiteiro[emp].total += total;
    const devido = almocoDevido(a);
    if (devido > 0) { pendentes[obra].lancamentos++; pendentes[obra].valor += devido; }
  });

  const card = (titulo, qtd, total, extra) => `
    <div class="ux-kpi" style="padding:16px;">
      <div style="font-size:12px;color:var(--text3)">${escHtml(titulo)}</div>
      <div style="font-weight:600;margin-top:6px">${qtd} <small style="font-size:10px;font-weight:normal">${extra || 'ref. somadas'}</small></div>
      <div style="font-size:14px;color:var(--red);margin-top:4px">${fmt(total)}</div>
    </div>`;

  const resumo = document.getElementById('almocos-resumo');
  if (resumo) {
    resumo.innerHTML = Object.keys(porObra).map(obra => card(obName(obra), porObra[obra].qtd, porObra[obra].total)).join('')
      || '<div style="color:var(--text3);">Sem consolidação na semana selecionada.</div>';
  }
  const porEmpEl = document.getElementById('almocos-empreiteiro');
  if (porEmpEl) {
    porEmpEl.innerHTML = Object.keys(porEmpreiteiro).map(emp => card(emp, porEmpreiteiro[emp].qtd, porEmpreiteiro[emp].total)).join('')
      || '<div style="color:var(--text3);">Sem lançamentos na semana selecionada.</div>';
  }
  const pendEl = document.getElementById('almocos-pgto-pendentes');
  if (pendEl) {
    pendEl.innerHTML = Object.keys(pendentes)
      .filter(obra => pendentes[obra].valor > 0)
      .map(obra => card(obName(obra), pendentes[obra].lancamentos, pendentes[obra].valor, 'lançamentos pendentes')).join('')
      || '<div style="color:var(--text3);">Nenhum pagamento pendente na semana.</div>';
  }
}
window.renderFechamentosAlmocos = renderFechamentosAlmocos;

/** Busca da lista, preservando os cabeçalhos de grupo (como filterPresenca). */
function filterAlmoco(query) {
  const q = (query || '').toLowerCase().trim();
  const tbody = document.getElementById('almocos-tbody');
  if (!tbody) return;
  tbody.querySelectorAll('tr').forEach(row => {
    if (row.classList.contains('group-header')) { row.style.display = ''; return; }
    row.style.display = (!q || (row.innerText || '').toLowerCase().includes(q)) ? '' : 'none';
  });
  tbody.querySelectorAll('tr.group-header').forEach(header => {
    let row = header.nextElementSibling;
    let visivel = false;
    while (row && !row.classList.contains('group-header')) {
      if (row.style.display !== 'none') visivel = true;
      row = row.nextElementSibling;
    }
    header.style.display = visivel ? '' : 'none';
  });
}
window.filterAlmoco = filterAlmoco;

/** Fechamento em lote da semana navegada (análogo a prepareLotePgto). */
async function fecharSemanaAlmocos() {
  const dias = getAlmocoWeekDates();
  const pendentes = (DB.almocos || []).filter(a => a &&
    a.data >= dias[0].date && a.data <= dias[6].date && obraNoEscopoAtual(a.obra) && almocoDevido(a) > 0);
  if (!pendentes.length) {
    toast('Não há almoços pendentes nesta semana.', 'warning');
    return;
  }
  const valor = pendentes.reduce((s, a) => s + almocoDevido(a), 0);
  if (!await confirmarAcao({ titulo: 'Fechar semana', mensagem: `Marcar ${pendentes.length} lançamento(s) como pago(s) (${fmt(valor)})?`, rotuloConfirmar: 'Marcar como pago' })) return;
  pendentes.forEach(a => { a.pgtoStatus = 'Pago'; a.valpago = Number(a.vtotal) || 0; });
  await persistDB();
  renderAlmocos();
  toast('Fechamento da semana registrado!');
}
window.fecharSemanaAlmocos = fecharSemanaAlmocos;

function calcAlmocoTotal() {
  const q = parseFloat(document.getElementById('al-qtd').value) || 0;
  const u = parseMoney(document.getElementById('al-vunit').value);
  const target = document.getElementById('al-vtotal');
  if (target) target.value = formatMoneyBR(q * u);
  if (typeof window.syncValpagoPorStatus === 'function') window.syncValpagoPorStatus('al');
  // Mantém a mensagem "Falta Pagar" atualizada quando o total muda com o
  // status Parcial (a mensagem é calculada por calcParcial, fix nº 14).
  if (document.getElementById('al-status')?.value === 'Parcial' && typeof window.calcParcial === 'function') window.calcParcial('al');
}

function toggleAlmocoModo() {
  const modo = document.querySelector('input[name="al-modo"]:checked')?.value;
  const indiv = document.getElementById('al-indiv-panel') || document.getElementById('al-indiv-grp');
  const massa = document.getElementById('al-massa-grp');
  const lista = document.getElementById('al-lista-massa');
  const hint = document.getElementById('al-dados-hint');
  if (!indiv || !massa) return;
  if (typeof atualizarDatalistEquipesAlmoco === 'function') atualizarDatalistEquipesAlmoco();
  if (hint) hint.style.display = modo === 'massa' ? '' : 'none';
  if (modo === 'massa') {
    indiv.style.display = 'none';
    massa.style.display = '';
    const obra = document.getElementById('al-obra')?.value;
    const trabList = (typeof window.trabalhadoresDaObra === 'function'
      ? window.trabalhadoresDaObra(DB, obra)
      : DB.trabalhadores.filter(t => String(t.obras || '').includes(obra))
    ).filter(t => t.status === 'Ativo' &&
      (typeof trabNoEscopoAtual !== 'function' || trabNoEscopoAtual(t)) &&
      (window.trabNaObra ? window.trabNaObra(t, obra) : true));
    if (lista) {
      lista.innerHTML = trabList.length > 0
        ? trabList.map(t => `
            <label class="form-check-item">
              <input type="checkbox" class="al-massa-check" value="${t.nome}" data-cod="${t.cod}">
              <span class="form-check-item-name">${t.nome}${t.equipe ? ' (' + t.equipe + ')' : ''}</span>
            </label>
          `).join('')
        : '<p class="form-check-empty">Nenhum funcionário ativo na obra.</p>';
    }
  } else {
    indiv.style.display = '';
    massa.style.display = 'none';
  }
}

function selectAllAlmoco(check) {
  document.querySelectorAll('.al-massa-check').forEach(c => c.checked = check);
}

window.toggleAlmocoParcial = function () {
  const statusEl = document.getElementById('al-status');
  const grp = document.getElementById('al-parcial-grp');
  const msg = document.getElementById('al-parcial-msg');
  const isParcial = statusEl && statusEl.value === 'Parcial';
  if (grp) grp.style.display = isParcial ? '' : 'none';
  if (msg) msg.style.display = isParcial ? '' : 'none';
  if (typeof window.syncValpagoPorStatus === 'function') window.syncValpagoPorStatus('al');
  if (isParcial) window.calcParcial('al');
};

async function saveAlmoco(keepOpen = false) {
  const modoMassa = document.querySelector('input[name="al-modo"]:checked')?.value === 'massa';
  const dataVal = document.getElementById('al-data').value;
  const obraVal = document.getElementById('al-obra').value;
  const editIdx = parseEditIdx(document.getElementById('al-edit-idx').value);
  const qtd = parseFloat(document.getElementById('al-qtd').value) || 0;
  const vunit = parseMoney(document.getElementById('al-vunit').value);
  const vtotal = qtd * vunit;
  const obs = document.getElementById('al-obs').value;
  const statusEl = document.getElementById('al-status');
  const valpagoEl = document.getElementById('al-valpago');
  const pgtoStatus = statusEl ? statusEl.value : 'Pendente';
  let valpago = parseMoney(valpagoEl?.value);
  // Regra única de valpago por status (ver syncValpagoPorStatus): Pago paga o
  // total, Parcial mantém o digitado com teto no total (nº 5), demais status
  // zeram. Antes, o Parcial não tinha teto no save.
  if (pgtoStatus === 'Pago') valpago = vtotal;
  else if (pgtoStatus === 'Parcial') valpago = Math.min(valpago, vtotal);
  else valpago = 0;

  if (!dataVal || !obraVal) { toast('Preencha data e obra!', 'error'); return; }
  if (!obraNoEscopoAtual(obraVal)) { toast('Esta obra não está no seu escopo de acesso.', 'error'); return; }

  let empreiteiros = [];
  if (modoMassa) {
    const checks = document.querySelectorAll('.al-massa-check:checked');
    if (checks.length === 0) { toast('Selecione ao menos um funcionário!', 'error'); return; }
    empreiteiros = [...checks].map(c => c.value);
  } else {
    const emp = document.getElementById('al-empreiteiro').value.trim();
    if (!emp) { toast('Informe o empreiteiro/trabalhador!', 'error'); return; }
    empreiteiros = [emp];
  }

  let salvos = 0;
  for (const emp of empreiteiros) {
    // Não registra almoço para trabalhador de outra obra (nem por manipulação do DOM).
    const trabalhador = (DB.trabalhadores || []).find(t => t.nome === emp || t.cod === emp);
    const vinculado = !trabalhador || !window.trabNaObra || window.trabNaObra(trabalhador, obraVal);
    if (!vinculado) {
      if (!modoMassa) { toast(`${emp} não pertence à obra ${obraVal}.`, 'error'); return; }
      continue;
    }
    if (editIdx < 0 || !modoMassa) {
      const jaExiste = DB.almocos.some((a, i) => editIdx >= 0 && i === editIdx ? false : a.data === dataVal && a.empreiteiro === emp && a.obra === obraVal);
      if (jaExiste) {
        toast(`${emp} já tem almoço lançado nesta data!`, 'error');
        if (!modoMassa) return;
        continue;
      }
    }
    const data = {
      data: dataVal, obra: obraVal,
      empreiteiro: trabalhador ? (trabalhador.nome || emp) : emp,
      ...(trabalhador && trabalhador.cod ? { trab: trabalhador.cod } : {}),
      qtd, vunit, vtotal, obs, pgtoStatus, valpago
    };
    if (editIdx >= 0 && !modoMassa) {
      DB.almocos[editIdx] = data;
    } else {
      DB.almocos.push(data);
    }
    salvos++;
  }

  fecharModalSalvo('modal-almoco');
  await persistDB();
  if (typeof renderAlmocos === 'function') renderAlmocos();
  if (keepOpen) {
    const lastMode = modoMassa ? 'massa' : 'individual';
    setTimeout(() => {
      openModal('modal-almoco');
      const radio = document.querySelector(`input[name="al-modo"][value="${lastMode}"]`);
      if (radio) { radio.checked = true; toggleAlmocoModo(); }
    }, 100);
  }
}

async function editAlmoco(idx) {
  await openModal('modal-almoco');
  document.getElementById('al-edit-idx').value = idx;
  const a = DB.almocos[idx];
  document.getElementById('al-data').value = a.data;
  document.getElementById('al-obra').value = a.obra;
  document.getElementById('al-empreiteiro').value = a.empreiteiro;
  document.getElementById('al-qtd').value = a.qtd;
  setMoneyInput('al-vunit', a.vunit);
  setMoneyInput('al-vtotal', a.vtotal);
  document.getElementById('al-obs').value = a.obs || '';
  const statusEl = document.getElementById('al-status');
  if (statusEl) statusEl.value = a.pgtoStatus || 'Pendente';
  setMoneyInput('al-valpago', a.valpago);
  toggleAlmocoParcial();
}

// ==================== PRESENÇA ====================
let currentWeekOffset = 0;

function getCurrentWeekDates() {
  const todayObj = new Date();
  todayObj.setHours(0, 0, 0, 0);
  const startOfWeek = new Date(todayObj);
  const dayOfWeek = todayObj.getDay();
  const diff = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  startOfWeek.setDate(todayObj.getDate() - diff + (currentWeekOffset * 7));

  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(startOfWeek);
    d.setDate(startOfWeek.getDate() + i);
    days.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
  }
  return days;
}
window.getCurrentWeekDates = getCurrentWeekDates;

function changeWeek(offset) {
  currentWeekOffset += offset;
  renderQuadroSemanal();
}

function renderQuadroSemanal() {
  const container = document.getElementById('pres-quadro-semanal');
  if (!container) return;

  const todayObj = new Date();
  todayObj.setHours(0, 0, 0, 0);
  const startOfWeek = new Date(todayObj);
  const dayOfWeek = todayObj.getDay();
  const diff = dayOfWeek === 0 ? 6 : dayOfWeek - 1; // Domingo vira 6, segunda vira 0, etc.
  startOfWeek.setDate(todayObj.getDate() - diff + (currentWeekOffset * 7));

  const days = [];
  const dayNames = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

  for (let i = 0; i < 7; i++) {
    const d = new Date(startOfWeek);
    d.setDate(startOfWeek.getDate() + i);
    days.push({
      date: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'),
      name: dayNames[i],
      display: d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    });
  }

  const hojeObj = new Date();
  const hojeStr = hojeObj.getFullYear() + '-' + String(hojeObj.getMonth() + 1).padStart(2, '0') + '-' + String(hojeObj.getDate()).padStart(2, '0');
  if (typeof popularFiltroObra === 'function') popularFiltroObra('pres-obra-filtro');
  const obraFiltro = typeof obraFiltroTela === 'function' ? obraFiltroTela('pres-obra-filtro') : '';
  const candidatos = (typeof trabalhadoresDaObraTela === 'function'
    ? trabalhadoresDaObraTela(obraFiltro)
    : (DB.trabalhadores || [])
  ).filter(t => t.status === 'Ativo');
  const workers = typeof trabsNoEscopoAtual === 'function'
    ? trabsNoEscopoAtual(candidatos) : candidatos;
  if (workers.length === 0) {
    container.innerHTML = '<p style="text-align:center; padding:20px; color:var(--text3)">Nenhum trabalhador ativo para exibir no quadro.</p>';
    return;
  }

  let html = `<table class="presence-board">
    <thead>
      <tr>
        <th class="worker-info">Trabalhador</th>
        ${days.map(d => `
          <th${d.date === hojeStr ? ' class="pres-hoje"' : ''}>
            <div class="day-header">
              <span class="day-name">${d.name}</span>
              <span class="day-date">${d.display}</span>
            </div>
          </th>
        `).join('')}
        <th class="worker-total">Total</th>
      </tr>
    </thead>
    <tbody>`;

  workers.forEach(w => {
    html += `<tr>
      <td class="worker-info"><b>${w.nome}</b><small style="color:var(--text3)">${w.funcao || '—'}</small></td>`;

    let workedDays = 0;
    let workedValue = 0;
    days.forEach(d => {
      const pIdx = (DB.presenca || []).findIndex(record =>
        record && record.data === d.date && (!obraFiltro || record.obra === obraFiltro) &&
        obraNoEscopoAtual(record.obra) &&
        (typeof window.trabNaObra !== 'function' || window.trabNaObra(w, record.obra)) && (
          record.trab === w.cod ||
          (record.trab == null || record.trab === '') && record.nome === w.nome
        )
      );
      const p = pIdx !== -1 ? DB.presenca[pIdx] : null;

      let iconClass = 'none';
      let icon = '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">more_horiz</span>';
      let title = 'Sem registro';

      if (p) {
        if (p.presenca === 'Presente') { iconClass = 'presente'; icon = '<span class="material-symbols-outlined md-16" style="vertical-align:middle;color:var(--green);">check_circle</span>'; title = 'Presente'; }
        else if (p.presenca === 'Falta') { iconClass = 'falta'; icon = '<span class="material-symbols-outlined md-16" style="vertical-align:middle;color:var(--red);">cancel</span>'; title = 'Falta'; }
        else if (p.presenca === 'Meio período') { iconClass = 'meio'; icon = '<span class="material-symbols-outlined md-16" style="vertical-align:middle;color:var(--orange);">contrast</span>'; title = 'Meio Período'; }
      }

      html += `<td${d.date === hojeStr ? ' class="pres-hoje"' : ''}>
        <div class="presence-cell" title="${title}" onclick="openPresenceModal('${w.cod}', '${d.date}', ${pIdx})">
          <div class="pres-icon ${iconClass}">${icon}</div>
        </div>
      </td>`;
      if (p && (p.presenca === 'Presente' || p.presenca === 'Meio período')) {
        workedDays += presencaDiasTrabalhados(p);
        workedValue += (typeof window.trabalhadorCLT === 'function' && window.trabalhadorCLT(w))
          ? 0 : getPresencaCusto(p);
      }
    });
    html += `<td class="worker-total"><span class="worker-total-days">${formatarDiasPresenca(workedDays)}d</span><span class="worker-total-value">${fmt(workedValue)}</span></td>`;
    html += `</tr>`;
  });

  html += `</tbody></table>`;
  container.innerHTML = html;
}

// Helper para abrir o modal de presença já com dados
function openPresenceModal(workerCod, date, existingIdx = -1) {
  if (existingIdx !== -1) {
    // Modo Edição
    editPresenca(existingIdx);
  } else {
    // Modo Novo
    openModal('modal-presenca');
    setTimeout(() => {
      const tsel = document.getElementById('pr-trab');
      const dsel = document.getElementById('pr-data');
      if (tsel) tsel.value = workerCod;
      if (dsel) dsel.value = date;
      const obraTela = typeof obraFiltroTela === 'function' ? obraFiltroTela('pres-obra-filtro') : '';
      if (obraTela) {
        const osel = document.getElementById('pr-obra');
        if (osel && [...osel.options].some(o => o.value === obraTela)) {
          osel.value = obraTela;
          if (typeof filterTrabByObra === 'function') filterTrabByObra();
          if (tsel) tsel.value = workerCod;
        }
      }
      if (typeof fillTrabInfo === 'function') fillTrabInfo();
    }, 300);
  }
}

// Normaliza o total de um registro de presença sem total gravado usando a
// regra única de custo (não altera registros que já têm total).
function normalizarTotalPresenca(p) {
  if (!p || !p.data) return;
  // Ponto de CLT é extra/falta do fechamento mensal, nunca diária.
  if (typeof window.trabalhadorCLT === 'function' && window.DB && Array.isArray(DB.trabalhadores)) {
    const t = DB.trabalhadores.find(x => x && (String(x.cod) === String(p.trab || '')
      || (!p.trab && x.nome === p.nome)));
    if (t && window.trabalhadorCLT(t)) return;
  }
  const diaria = Number(p.diaria) || 0;
  const total = Number(p.total) || 0;
  if (p.presenca === 'Falta') { p.total = 0; return; }
  if (diaria > 0 && p.presenca) {
    const calculado = calcCustoPresenca({ diaria, presenca: p.presenca, hnorm: p.hnorm, hextra: p.hextra, isInformal: p.vinculo === 'Informal' });
    if (total <= 0) {
      p.total = calculado;
    } else if (p.presenca === 'Meio período' || p.vinculo === 'Informal') {
      // Teto da regra: total cheio gravado em meio período (formulário que
      // não recalculou ao trocar o status) não sobrevive à leitura.
      p.total = Math.min(total, calculado);
    }
  }
}

/**
 * Fechamento por trabalhador (empreitada): soma TODOS os registros de
 * presença do trabalhador no período, sem deduplicar por data.
 *
 * Histórico: o fechamento deduplicava por `${data}_${trab}` (commit 180acb7,
 * "evitar duplicatas") e ignorava registros sem o campo `presenca`, enquanto
 * a tabela "Registros Por Peão", o "Saldo Acum." e o Fechamento de Folha
 * somam todos os registros — o fechamento divergia dos registros (ex.:
 * Jakson R$ 3.616,67 nos registros, R$ 116,67 no fechamento).
 *
 * Dois lançamentos no mesmo dia são legítimos (ex.: registros criados antes
 * do bloqueio de duplicidade no save, importações legadas, duas obras no
 * mesmo dia). O save atual já impede criar duplicata (individual bloqueia,
 * massa atualiza), e os registros não têm id/chave estável (são itens de um
 * array; a identidade é o índice), então não há dedup por chave a aplicar:
 * soma-se tudo. Registros sem `presenca` (legados) entram no total e no
 * pendente, mas não contam como dia trabalhado nem falta, porque o status
 * é desconhecido.
 */
function calcFechamentoPorTrabalhador(lista) {
  const porTrab = {};
  (lista || []).forEach(p => {
    if (!p || !p.nome) return;
    const k = p.nome;
    if (!porTrab[k]) porTrab[k] = { total: 0, pendente: 0, diasTrabalhados: 0, diasFalta: 0, obra: p.obra };

    const total = getPresencaCusto(p);
    const pago = p.pgtoStatus === 'Parcial' ? (Number(p.valpago) || 0) : 0;
    porTrab[k].total += total;
    if (p.pgtoStatus !== 'Pago') {
      porTrab[k].pendente += Math.max(0, total - pago);
    }

    if (p.presenca === 'Presente' || p.presenca === 'Meio período') {
      porTrab[k].diasTrabalhados += presencaDiasTrabalhados(p);
    } else if (p.presenca === 'Falta') {
      porTrab[k].diasFalta++;
    }
  });
  return porTrab;
}

window.calcFechamentoPorTrabalhador = calcFechamentoPorTrabalhador;

function renderPresenca() {
  console.log('Iniciando renderPresenca...');
  const allPres = (DB.presenca || []).filter(p => p && p.data && obraNoEscopoAtual(p.obra));

  // Normaliza total para registros com diária setada mas total ausente/zero
  // (regra única de custo de presença — ver calcCustoPresenca em utils.module.js).
  allPres.forEach(normalizarTotalPresenca);

  const validPres = allPres.filter(p => p && p.data);

  // KPIs de Hoje
  const hoje = validPres.filter(p => p.data === today);
  const presentes = hoje.filter(p => p.presenca === 'Presente' || p.presenca === 'Meio período').length;
  const faltas = hoje.filter(p => p.presenca === 'Falta').length;
  const totalPagar = hoje.reduce((a, p) => a + getPresencaCusto(p), 0);

  safeSetInner('pres-kpi', `
    <div class="ux-kpi"><div class="ux-kpi-label">Presentes Hoje</div><div class="ux-kpi-val green">${presentes}</div></div>
    <div class="ux-kpi"><div class="ux-kpi-label">Faltas Hoje</div><div class="ux-kpi-val ${faltas > 0 ? 'red' : 'green'}">${faltas}</div></div>
    <div class="ux-kpi"><div class="ux-kpi-label">Total a Pagar Hoje</div><div class="ux-kpi-val yellow" style="font-size:20px">${fmt(totalPagar)}</div></div>
  `);

  // Ordenação e Tabela Principal
  const sortSelect = document.getElementById('pres-sort-select');
  const sortVal = sortSelect ? sortSelect.value : 'data_desc'; // O Padrão é data decrescente

  // Filtra mantendo o índice original do array (usado por editar/excluir).
  let listForTable = (DB.presenca || [])
    .map((p, i) => (p ? { ...p, _idx: i } : null))
    .filter(p => p && p.data && obraNoEscopoAtual(p.obra));

  // Realiza o Sort Seguro
  listForTable.sort((a, b) => {
    if (sortVal === 'data_desc') return String(b.data || '').localeCompare(String(a.data || ''));
    if (sortVal === 'data_asc') return String(a.data || '').localeCompare(String(b.data || ''));
    return 0;
  });

  const groupSelect = document.getElementById('pres-group-select');
  const groupMode = groupSelect ? groupSelect.value : 'trab';

  if (listForTable.length === 0) {
    safeSetInner('pres-tbody', uiEmptyState('Folha em Branco', 'Ninguém bateu ponto hoje. Inicie o lançamento diário da obra.', 'check_circle', 'Nova Presença', 'openModal(\'modal-presenca\')'));
  } else if (!groupMode) {
    safeSetInner('pres-tbody', listForTable.map(p => {
      const saldo = getPresencaCusto(p) - (Number(p.valpago) || 0);
      return `<tr>
        <td data-label="Data / Local"><b>${fmtDate(p.data)}</b><br><small style="color:var(--text3)">${obName(p.obra)}${p.frente ? ' · ' + p.frente : ''}</small></td>
        <td data-label="Profissional"><b>${p.nome}</b><br><small style="color:var(--text3)">${p.funcao}</small></td>
        <td data-label="Horários">${p.entrada || '—'} - ${p.saida || '—'}</td>
        <td data-label="Horas (N+E)">${p.hnorm || 0}h + ${p.hextra || 0}h</td>
        <td data-label="Status">${statusBadge(p.presenca)}</td>
        <td data-label="Valor Total"><b>${fmt(getPresencaCusto(p))}</b></td>
        <td data-label="Pgto">${p.pgtoStatus || '—'}</td>
        <td data-label="Saldo" style="color:${saldo > 0 ? 'var(--red)' : 'var(--text3)'};font-weight:${saldo > 0 ? 'bold' : 'normal'}">${saldo > 0 ? fmt(saldo) : '—'}</td>
        <td>
          <button class="btn btn-secondary btn-sm" onclick="editPresenca(${p._idx})" style="margin-right:8px" title="Editar presença" aria-label="Editar presença"><span class="material-symbols-outlined md-16">edit</span> Editar</button>
          <button class="btn btn-danger btn-sm" onclick="deleteItem('presenca',${p._idx})">Excluir</button>
        </td>
      </tr>`;
    }).join(''));
  } else {
    let grouped = {};
    listForTable.forEach(p => {
      const g = groupMode === 'trab' ? (p.nome || 'Desconhecido') : (p.obra || 'Desconhecida');
      if (!grouped[g]) grouped[g] = [];
      grouped[g].push(p);
    });

    const keys = Object.keys(grouped).sort();
    let tbodyHtml = '';

    keys.forEach((k, idx) => {
      const rows = grouped[k];
      const totalGroup = rows.reduce((a, b) => a + getPresencaCusto(b), 0);
      const cls = `grp-pres-${idx}`;
      const icn = `ico-pres-${idx}`;

      tbodyHtml += `<tr class="group-header" onclick="toggleGroup('${cls}', '${icn}')">
            <td colspan="8"><span id="${icn}" class="material-symbols-outlined md-18" style="vertical-align:middle; margin-right:4px; color:var(--accent);">chevron_right</span>
              <span class="pres-group-name" style="font-size:14px; text-transform:uppercase">${k}</span>
              <span class="badge badge-blue" style="margin-left:12px">${rows.length} registros</span>
            </td>
            <td colspan="2" class="pres-group-total">Total: ${fmt(totalGroup)}</td>
          </tr>`;

      rows.forEach(p => {
        const saldo = getPresencaCusto(p) - (Number(p.valpago) || 0);
        tbodyHtml += `<tr class="${cls}" style="display:none; transition: all 0.3s">
                <td data-label="Data / Local" style="padding-left:16px"><span style="color:var(--text3); font-size:10px; margin-right:4px">└</span> <b>${fmtDate(p.data)}</b><br><small style="color:var(--text3)">${obName(p.obra)}${p.frente ? ' · ' + p.frente : ''}</small></td>
                <td data-label="Profissional"><b>${p.nome}</b><br><small style="color:var(--text3)">${p.funcao}</small></td>
                <td data-label="Horários">${p.entrada || '—'} - ${p.saida || '—'}</td>
                <td data-label="Horas (N+E)">${p.hnorm || 0}h + ${p.hextra || 0}h</td>
                <td data-label="Status">${statusBadge(p.presenca)}</td>
                <td data-label="Valor Total"><b>${fmt(getPresencaCusto(p))}</b></td>
                <td data-label="Pgto">${p.pgtoStatus || '—'}</td>
                <td data-label="Saldo" style="color:${saldo > 0 ? 'var(--red)' : 'var(--text3)'};font-weight:${saldo > 0 ? 'bold' : 'normal'}">${saldo > 0 ? fmt(saldo) : '—'}</td>
                <td>
                  <button class="btn btn-secondary btn-sm" onclick="editPresenca(${p._idx})" style="margin-right:8px" title="Editar presença" aria-label="Editar presença"><span class="material-symbols-outlined md-16">edit</span> Editar</button>
                  <button class="btn btn-danger btn-sm" onclick="deleteItem('presenca',${p._idx})">Excluir</button>
                </td>
              </tr>`;
      });
    });
    safeSetInner('pres-tbody', tbodyHtml);
  }

  // Almoços foram extraídos para a nova aba de Gestão de Almoços.

  // Totalizadores por Data (Últimos 10 registros de datas distintas)
  try {
    const summary = window.summarizePresence(validPres).slice(0, 10);
    const totalsHtml = summary.map(s => {
      return `<div class="ux-kpi">
        <div class="ux-kpi-label">${fmtDate(s.data)}</div>
        <div style="font-size:13px;margin-top:4px">Presentes: <b style="color:var(--green)">${s.presentes}</b> · Faltas: <b style="color:var(--red)">${s.faltas}</b></div>
        <div style="font-size:13px;margin-top:4px">Total: <b style="color:var(--accent)">${fmt(s.total)}</b></div>
      </div>`;
    }).join('');

    safeSetInner('pres-totais', totalsHtml || '<p style="color:var(--text3); padding: 8px;">Nenhum dado para consolidar fechamento.</p>');
  } catch (err) {
    console.error('Erro ao renderizar totalizadores de presença:', err);
    safeSetInner('pres-totais', '<p style="color:var(--red); padding: 8px;">Falha ao processar os dados do fechamento. Erro relatado no console (F12).</p>');
  }

  // Pagamentos Pendentes da Semana (Por Obra)
  const pResults = window.calcWeeklyPendingPayments(validPres, DB.obras || [], today);
  const pendentesHtml = pResults.map(res => {
    return `<div class="ux-kpi">
      <div class="ux-kpi-label">${res.obraCod} — ${res.obraNome}</div>
      <div style="font-size:20px; font-weight:bold; color:var(--red); margin: 8px 0;">${fmt(res.totalPendente)}</div>
      <div style="font-size:13px; color:var(--text2)">${res.count} pendências salariais na semana</div>
    </div>`;
  }).join('');

  safeSetInner('pres-pgto-pendentes', pendentesHtml || '<p style="color:var(--green); padding: 8px; font-weight: 500;"><span class="material-symbols-outlined md-18" style="vertical-align:middle;margin-right:4px;color:var(--green);">check_circle</span>Nenhum pagamento pendente para esta semana.</p>');

  // ➕ FECHAMENTO POR TRABALHADOR (EMPREITADA)
  // Soma todos os registros por trabalhador (ver calcFechamentoPorTrabalhador):
  // sem dedup por data e incluindo registros legados sem `presenca`.
  try {
    const porTrab = calcFechamentoPorTrabalhador(validPres);

    const keys = Object.keys(porTrab).sort();
    const empreitadaHtml = keys.map(nome => {
      const d = porTrab[nome];
      return `<div class="ux-kpi">
        <div class="ux-kpi-label" style="font-weight:600">${nome}</div>
        <div style="font-size:13px;color:var(--text2);margin:4px 0">${obName(d.obra)} · ${formatarDiasPresenca(d.diasTrabalhados)} trab. · ${d.diasFalta} falta(s)</div>
        <div style="font-size:16px;font-weight:bold;color:var(--accent)">Total: ${fmt(d.total)}</div>
        <div style="font-size:14px;color:var(--red)">Pendente: ${fmt(d.pendente)}</div>
      </div>`;
    }).join('');

    safeSetInner('pres-empreitada', empreitadaHtml || '<p style="color:var(--text3); padding: 8px;">Sem registros de fechamento por trabalhador.</p>');
  } catch (e) {
    console.error('Erro ao renderizar fechamento por trabalhador:', e);
  }

  console.log('renderPresenca concluído.');
  // Almoços movidos para nova tela.
  renderQuadroSemanal();
  if (typeof atualizarBarraFiltrosRecolhiveis === 'function') atualizarBarraFiltrosRecolhiveis('presenca');
}

// Filtro de busca na tabela de presença (busca por nome, obra e data)
function filterPresenca(query) {
  const q = (query || '').toLowerCase().trim();
  const rows = document.querySelectorAll('#pres-tbody tr');
  rows.forEach(row => {
    if (row.classList.contains('group-header')) {
      row.style.display = '';
      return;
    }
    const text = row.innerText.toLowerCase();
    row.style.display = (!q || text.includes(q)) ? '' : 'none';
  });
}
window.filterPresenca = filterPresenca;

// ==================== FILTROS RECOLHÍVEIS (mobile) ====================
// Mesmo padrão da barra de Tarefas (13/12/2026), generalizado para
// Financeiro, Presença, Medições e Obras (pacote 2 da auditoria de UX):
// busca/filtro principal sempre visíveis; os demais seletores recolhem
// atrás do botão Filtros no celular (<=768px), com contador de ativos e
// etiquetas removíveis. No desktop o painel é display:contents e tudo
// fica visível como antes. Nenhum filtro muda de id, valor ou semântica:
// a etiqueta só volta o campo ao padrão e chama o render da página (o
// mesmo que o onchange do campo já fazia). Campo fora do padrão = ativo;
// mês/ano do Financeiro só contam fora do mês/ano correntes.
const UX_FILTROS_RECOLHIVEIS = {
  financeiro: [
    {
      chave: 'fin-periodo', painel: 'fin-periodo-painel', count: 'fin-periodo-count',
      ativos: 'fin-periodo-ativos', render: () => renderFinanceiro(),
      campos: [
        { id: 'fin-view-type', rotulo: 'Período', padrao: 'mes', remover: () => clearFinDateFilter() },
        { id: 'fin-data-ini', rotulo: 'De', padrao: '',
          visivel: () => (document.getElementById('fin-view-type') || {}).value === 'custom',
          remover: () => clearFinDateFilter() },
        { id: 'fin-data-fim', rotulo: 'Até', padrao: '',
          visivel: () => (document.getElementById('fin-view-type') || {}).value === 'custom',
          remover: () => clearFinDateFilter() },
        { id: 'fin-month', rotulo: 'Mês', padrao: () => String(new Date().getMonth() + 1),
          visivel: () => (document.getElementById('fin-view-type') || {}).value !== 'custom' },
        { id: 'fin-year', rotulo: 'Ano', padrao: () => String(new Date().getFullYear()),
          visivel: () => (document.getElementById('fin-view-type') || {}).value !== 'custom' }
      ]
    },
    {
      chave: 'fin-filtros', painel: 'fin-filtros-painel', count: 'fin-filtros-count',
      ativos: 'fin-filtros-ativos', render: () => renderFinanceiro(),
      campos: [
        { id: 'fin-status-filter', rotulo: 'Status', padrao: '',
          remover: () => {
            const el = document.getElementById('fin-status-filter');
            if (el) el.value = '';
            filterFinanceiro();
          } },
        { chave: 'fin-group', rotulo: 'Agrupar', padrao: 'tipo',
          valor: () => (typeof finState !== 'undefined' ? finState.groupBy : 'tipo'),
          texto: () => 'Por obra',
          remover: () => setFinGroup('tipo') },
        { id: 'fin-page-size', rotulo: 'Exibir', padrao: '25',
          remover: () => setFinPageSize('25') }
      ]
    }
  ],
  presenca: [{
    chave: 'pres-filtros', painel: 'pres-filtros-painel', count: 'pres-filtros-count',
    ativos: 'pres-filtros-ativos', render: () => renderPresenca(),
    campos: [
      { id: 'pres-group-select', rotulo: 'Agrupar', padrao: 'trab' },
      { id: 'pres-sort-select', rotulo: 'Ordenar', padrao: 'data_desc' }
    ]
  }],
  medicao: [{
    chave: 'med-filtros', painel: 'med-filtros-painel', count: 'med-filtros-count',
    ativos: 'med-filtros-ativos', render: () => renderMedicao(),
    campos: [
      { id: 'med-filter-etapa', rotulo: 'Etapa', padrao: '' },
      { id: 'med-filter-empreiteiro', rotulo: 'Empreiteiro', padrao: '' },
      { id: 'med-filter-aprovacao', rotulo: 'Aprovação', padrao: '' },
      { id: 'med-filter-ini', rotulo: 'De', padrao: '' },
      { id: 'med-filter-fim', rotulo: 'Até', padrao: '' }
    ]
  }],
  obras: [{
    chave: 'obras-filtros', painel: 'obras-filtros-painel', count: 'obras-filtros-count',
    ativos: 'obras-filtros-ativos', render: () => renderObras(),
    campos: [
      { id: 'obras-filtro-cidade', rotulo: 'Cidade', padrao: '' },
      { id: 'obras-filtro-responsavel', rotulo: 'Responsável', padrao: '' },
      { id: 'obras-filtro-prazo', rotulo: 'Prazo', padrao: '' }
    ]
  }]
};

function uxFiltroPadrao(campo) {
  return typeof campo.padrao === 'function' ? campo.padrao() : campo.padrao;
}

function uxFiltroValor(campo) {
  if (campo.valor) return campo.valor();
  const el = document.getElementById(campo.id);
  return el ? el.value : uxFiltroPadrao(campo);
}

function uxFiltroTexto(campo) {
  const el = campo.id ? document.getElementById(campo.id) : null;
  if (campo.texto) return campo.texto(el);
  if (el && el.tagName === 'SELECT') {
    const opcao = el.options[el.selectedIndex];
    return opcao ? opcao.textContent.trim() : el.value;
  }
  if (el && el.type === 'date' && el.value) {
    const partes = el.value.split('-');
    return partes[2] + '/' + partes[1] + '/' + partes[0];
  }
  return el ? el.value : '';
}

function toggleFiltrosRecolhiveis(painelId, btnId) {
  const painel = document.getElementById(painelId);
  const btn = document.getElementById(btnId);
  if (!painel) return;
  const aberto = painel.classList.toggle('aberto');
  if (btn) btn.setAttribute('aria-expanded', aberto ? 'true' : 'false');
}
window.toggleFiltrosRecolhiveis = toggleFiltrosRecolhiveis;

function removerFiltroRecolhivel(pagina, chaveInstancia, indice) {
  const instancia = (UX_FILTROS_RECOLHIVEIS[pagina] || []).find(i => i.chave === chaveInstancia);
  const campo = instancia && instancia.campos[indice];
  if (!campo) return;
  if (campo.remover) { campo.remover(); return; }
  const el = document.getElementById(campo.id);
  if (el) el.value = uxFiltroPadrao(campo);
  if (instancia.render) instancia.render();
}
window.removerFiltroRecolhivel = removerFiltroRecolhivel;

// Sincroniza contador e etiquetas com o estado atual dos filtros.
// Chamado de dentro do render de cada página, então limpar/programático
// também reflete na barra. Fechar o painel não limpa nada.
function atualizarBarraFiltrosRecolhiveis(pagina) {
  (UX_FILTROS_RECOLHIVEIS[pagina] || []).forEach(instancia => {
    const ativos = instancia.campos
      .map((campo, indice) => ({ campo, indice }))
      .filter(({ campo }) => (!campo.visivel || campo.visivel())
        && uxFiltroValor(campo) !== uxFiltroPadrao(campo));

    const count = document.getElementById(instancia.count);
    if (count) {
      count.textContent = String(ativos.length);
      count.hidden = ativos.length === 0;
    }

    const caixa = document.getElementById(instancia.ativos);
    if (caixa) {
      caixa.innerHTML = '';
      ativos.forEach(({ campo, indice }) => {
        const tag = document.createElement('span');
        tag.className = 'ux-filtro-tag';
        const rotulo = document.createElement('span');
        rotulo.textContent = campo.rotulo + ': ' + uxFiltroTexto(campo);
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'ux-filtro-tag-x';
        x.setAttribute('aria-label', 'Remover filtro ' + campo.rotulo);
        x.textContent = '×';
        x.onclick = () => removerFiltroRecolhivel(pagina, instancia.chave, indice);
        tag.append(rotulo, x);
        caixa.appendChild(tag);
      });
    }
  });
}
window.atualizarBarraFiltrosRecolhiveis = atualizarBarraFiltrosRecolhiveis;

// ==================== TAREFAS ====================
window._taskViewMode = 'table';
function setTaskView(mode) {
  window._taskViewMode = mode;
  document.getElementById('btn-view-table')?.classList.toggle('active', mode === 'table');
  document.getElementById('id-view-kanban')?.classList.toggle('active', mode === 'kanban');
  const tableCont = document.getElementById('tar-table-container');
  const kanbanCont = document.getElementById('tar-kanban-container');
  if (tableCont) tableCont.style.display = mode === 'table' ? 'block' : 'none';
  if (kanbanCont) kanbanCont.style.display = mode === 'kanban' ? 'block' : 'none';
  renderTarefas();
}
window.setTaskView = setTaskView;

// Busca com debounce: evita re-renderizar a tabela a cada tecla digitada.
function onTaskSearch() {
  clearTimeout(window._taskSearchTimer);
  window._taskSearchTimer = setTimeout(renderTarefas, 220);
}
window.onTaskSearch = onTaskSearch;

function limparFiltrosTarefas() {
  ['tar-obra-filter', 'tar-status-filter', 'tar-prio-filter', 'tar-resp-filter', 'tar-ordem'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.selectedIndex = 0;
  });
  ['tar-vencidas', 'tar-minhas'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.checked = false;
  });
  const busca = document.getElementById('tar-busca');
  if (busca) busca.value = '';
  renderTarefas();
}
window.limparFiltrosTarefas = limparFiltrosTarefas;

// Barra de filtros otimizada (13/12/2026): no mobile, Status/Prioridade/
// Responsável/Ordenar recolhem atrás do botão Filtros, com contador de
// ativos e etiquetas removíveis; Vencidas/Minhas são chips de um toque
// (os checkboxes originais ficam ocultos, mesmos ids e semântica).
// No desktop o painel é display:contents e tudo fica visível como antes.
// Na visão Quadro o filtro Status some (as colunas já são o status): o
// valor fica guardado no select e volta ao retornar para a Tabela.
const TAR_FILTROS_PAINEL = [
  { id: 'tar-status-filter', rotulo: 'Status', padrao: '' },
  { id: 'tar-prio-filter', rotulo: 'Prioridade', padrao: '' },
  { id: 'tar-resp-filter', rotulo: 'Responsável', padrao: '' },
  { id: 'tar-ordem', rotulo: 'Ordenar', padrao: 'prazo' }
];

function toggleFiltrosTarefas() {
  const painel = document.getElementById('tar-filtros-painel');
  const btn = document.getElementById('tar-filtros-btn');
  if (!painel) return;
  const aberto = painel.classList.toggle('aberto');
  if (btn) btn.setAttribute('aria-expanded', aberto ? 'true' : 'false');
}
window.toggleFiltrosTarefas = toggleFiltrosTarefas;

function toggleChipTarefa(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.checked = !el.checked;
  renderTarefas();
}
window.toggleChipTarefa = toggleChipTarefa;

function removerFiltroTarefa(id) {
  const el = document.getElementById(id);
  if (el) el.selectedIndex = 0;
  renderTarefas();
}
window.removerFiltroTarefa = removerFiltroTarefa;

// Sincroniza chips, contador, etiquetas e a visibilidade do Status com o
// estado atual dos filtros. Chamado de dentro do renderTarefas, então
// limpar/programático também reflete na barra.
function atualizarBarraFiltrosTarefas() {
  const kanban = window._taskViewMode === 'kanban';
  const barra = document.querySelector('.tar-filters');
  if (barra) barra.classList.toggle('tar-sem-status', kanban);

  ['tar-vencidas', 'tar-minhas'].forEach(id => {
    const ativo = !!(document.getElementById(id) || {}).checked;
    const chip = document.getElementById(id + '-chip');
    if (chip) {
      chip.classList.toggle('ativo', ativo);
      chip.setAttribute('aria-pressed', ativo ? 'true' : 'false');
    }
  });

  const ativos = TAR_FILTROS_PAINEL.filter(f => {
    if (kanban && f.id === 'tar-status-filter') return false;
    const el = document.getElementById(f.id);
    return !!el && el.value !== f.padrao;
  });

  const count = document.getElementById('tar-filtros-count');
  if (count) {
    count.textContent = String(ativos.length);
    count.hidden = ativos.length === 0;
  }

  const caixa = document.getElementById('tar-filtros-ativos');
  if (caixa) {
    caixa.innerHTML = '';
    ativos.forEach(f => {
      const el = document.getElementById(f.id);
      const opcao = el.options[el.selectedIndex];
      const texto = (opcao ? opcao.textContent : el.value).replace(/^Ordenar:\s*/, '');
      const tag = document.createElement('span');
      tag.className = 'tar-filtro-tag';
      const rotulo = document.createElement('span');
      rotulo.textContent = f.rotulo + ': ' + texto;
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'tar-filtro-tag-x';
      x.setAttribute('aria-label', 'Remover filtro ' + f.rotulo);
      x.textContent = '×';
      x.onclick = () => removerFiltroTarefa(f.id);
      tag.append(rotulo, x);
      caixa.appendChild(tag);
    });
  }
}
window.atualizarBarraFiltrosTarefas = atualizarBarraFiltrosTarefas;

function renderTarefas() {
  // O HTML da página traz só o placeholder; sem repovoar, o filtro por obra
  // nunca funciona (inclusive ao chegar do dashboard via verTarefasDaObra).
  if (typeof popularFiltroObra === 'function') {
    popularFiltroObra('tar-obra-filter', { comNome: false, placeholder: 'Todas obras' });
  }

  // A página é reinjetada a cada navegação; reaplica o modo Tabela/Quadro escolhido.
  const tableCont = document.getElementById('tar-table-container');
  const kanbanCont = document.getElementById('tar-kanban-container');
  if (tableCont && kanbanCont) {
    const modo = window._taskViewMode === 'kanban' ? 'kanban' : 'table';
    tableCont.style.display = modo === 'table' ? 'block' : 'none';
    kanbanCont.style.display = modo === 'kanban' ? 'block' : 'none';
    document.getElementById('btn-view-table')?.classList.toggle('active', modo === 'table');
    document.getElementById('id-view-kanban')?.classList.toggle('active', modo === 'kanban');
  }

  const obraFilter = document.getElementById('tar-obra-filter')?.value || '';
  // No Quadro as colunas já são o status: o filtro some da barra e não
  // filtra (valor preservado no select para voltar na Tabela).
  const statusFilter = window._taskViewMode === 'kanban'
    ? ''
    : (document.getElementById('tar-status-filter')?.value || '');
  const prioFilter = document.getElementById('tar-prio-filter')?.value || '';
  const respFilter = document.getElementById('tar-resp-filter')?.value || '';
  const soVencidas = !!document.getElementById('tar-vencidas')?.checked;
  const soMinhas = !!document.getElementById('tar-minhas')?.checked;
  const ordem = document.getElementById('tar-ordem')?.value || 'prazo';
  const busca = (document.getElementById('tar-busca')?.value || '').toLowerCase().trim();

  // Repovoa os responsáveis a partir dos dados, preservando a seleção atual.
  const respSel = document.getElementById('tar-resp-filter');
  if (respSel) {
    const atual = respSel.value;
    const responsaveis = [...new Set((DB.tarefas || []).filter(t => t && (!obraFilter || t.obra === obraFilter)).map(t => t.resp).filter(Boolean))].sort();
    respSel.innerHTML = '<option value="">Todos responsáveis</option>'
      + responsaveis.map(r => `<option value="${String(r).replace(/"/g, '&quot;')}">${r}</option>`).join('');
    if (responsaveis.includes(atual)) respSel.value = atual;
  }

  atualizarBarraFiltrosTarefas();

  let meuNome = '', meuEmail = '';
  try {
    const sessao = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
    meuNome = String(sessao.name || '').toLowerCase();
    meuEmail = String(sessao.email || '').toLowerCase();
  } catch (e) { }

  const tasks = (DB.tarefas || []).map((t, i) => ({ ...t, _idx: i }))
    .map(t => ({
      ...t,
      _atrasada: tarefaTaAtrasada(t),
      _status: tarefaStatusEfetivo(t),
      _venceHoje: !tarefaTaAtrasada(t) && t.prazo === getTodayBR()
    }))
    .filter(t => {
      if (obraFilter && t.obra !== obraFilter) return false;
      if (prioFilter && t.prior !== prioFilter) return false;
      if (respFilter && t.resp !== respFilter) return false;
      if (soVencidas && !t._atrasada) return false;
      if (soMinhas) {
        const r = String(t.resp || '').toLowerCase();
        if (!r || (!meuNome && !meuEmail) || (!r.includes(meuNome) && (!meuEmail || !r.includes(meuEmail)))) return false;
      }
      if (statusFilter === 'abertas' && t._status === 'Concluída') return false;
      if (statusFilter === 'atrasadas' && !t._atrasada) return false;
      if (statusFilter && !['abertas', 'atrasadas'].includes(statusFilter)) {
        // "Pendente" (legado) e "A fazer" são o mesmo balde; "Atrasada" também
        // aparece quando o prazo venceu mesmo sem status gravado.
        const alvo = statusFilter === 'A fazer' ? ['A fazer', 'Pendente'] : [statusFilter];
        if (!alvo.includes(t._status)) return false;
      }
      if (busca && !((t.desc || '').toLowerCase().includes(busca)
        || (t.resp || '').toLowerCase().includes(busca)
        || (t.cod || '').toLowerCase().includes(busca))) return false;
      return true;
    });

  const prioridade = { Alta: 0, Média: 1, Baixa: 2 };
  tasks.sort((a, b) => {
    if (ordem === 'prioridade') {
      return (prioridade[a.prior] ?? 9) - (prioridade[b.prior] ?? 9)
        || (a.prazo || '9999').localeCompare(b.prazo || '9999');
    }
    if (ordem === 'status') {
      return String(a.status || '').localeCompare(String(b.status || ''))
        || (a.prazo || '9999').localeCompare(b.prazo || '9999');
    }
    if (ordem === 'recentes') return String(b.criacao || '').localeCompare(String(a.criacao || ''));
    // Padrão: prazo mais próximo primeiro; sem prazo vai para o fim.
    if (!a.prazo && !b.prazo) return 0;
    if (!a.prazo) return 1;
    if (!b.prazo) return -1;
    return a.prazo.localeCompare(b.prazo);
  });

  // KPIs dinâmicos filtrados
  const total = tasks.length;
  const conc = tasks.filter(t => t._status === 'Concluída').length;
  const andam = tasks.filter(t => t._status === 'Em andamento').length;
  const pend = tasks.filter(t => ['Pendente', 'A fazer', 'Atrasada', 'Pausada'].includes(t._status)).length;
  const atrasadas = tasks.filter(t => t._atrasada).length;

  safeSetInner('tar-kpi', `
    <div class="ux-kpi"><div class="ux-kpi-label">Total Filtrado</div><div class="ux-kpi-val">${total}</div></div>
    <div class="ux-kpi"><div class="ux-kpi-label">Concluídas</div><div class="ux-kpi-val green">${conc}</div></div>
    <div class="ux-kpi"><div class="ux-kpi-label">Em Andamento</div><div class="ux-kpi-val blue">${andam}</div></div>
    <div class="ux-kpi"><div class="ux-kpi-label">Pendentes</div><div class="ux-kpi-val orange">${pend}</div></div>
    <div class="ux-kpi"><div class="ux-kpi-label">Atrasadas</div><div class="ux-kpi-val ${atrasadas > 0 ? 'red' : 'green'}">${atrasadas}</div></div>
  `);

  if (window._taskViewMode === 'kanban') {
    renderKanban(tasks);
  } else {
    renderTaskTable(tasks);
  }
}

// ==================== TAREFAS — AÇÕES RÁPIDAS ====================

// Prazo vencido é atrasado mesmo que o status gravado ainda diga "A fazer".
function tarefaTaAtrasada(t) {
  if (!t || t.status === 'Concluída' || !t.prazo) return false;
  return t.prazo < getTodayBR();
}
window.tarefaTaAtrasada = tarefaTaAtrasada;

function tarefaStatusEfetivo(t) {
  return tarefaTaAtrasada(t) ? 'Atrasada' : (t.status || 'A fazer');
}
window.tarefaStatusEfetivo = tarefaStatusEfetivo;

// Snapshot para desfazer a última ação rápida (concluir/iniciar/mover).
let _undoSnapshotTarefas = null;

function toastComDesfazer(msg) {
  let c = document.getElementById('toast-container');
  if (!c) {
    c = document.createElement('div');
    c.id = 'toast-container';
    c.className = 'toast-container';
    document.body.appendChild(c);
  }
  const el = document.createElement('div');
  el.className = 'toast success toast-undo';
  el.innerHTML = `<span class="material-symbols-outlined md-18">check_circle</span> ${msg}`
    + '<button type="button" class="toast-undo-btn" onclick="desfazerAcao()">Desfazer</button>';
  c.appendChild(el);
  setTimeout(() => el.remove(), 6000);
}
window.toastComDesfazer = toastComDesfazer;

function desfazerAcao() {
  if (!_undoSnapshotTarefas) {
    toast('Nada para desfazer.', 'warning');
    return;
  }
  const snap = _undoSnapshotTarefas;
  _undoSnapshotTarefas = null;
  DB.tarefas = snap;
  persistDB();
  renderTarefas();
  if (document.getElementById('dash-tarefas-grid')) renderDashboard();
  toast('Ação desfeita.');
}
window.desfazerAcao = desfazerAcao;

function snapshotTarefas() {
  _undoSnapshotTarefas = JSON.parse(JSON.stringify(DB.tarefas || []));
}

// Carimbo de autoria da alteração (tarefa/medição): é o que permite ao
// servidor avisar o admin no WhatsApp quando o encarregado altera algo.
// Sem carimbo, o servidor não chuta autor e não avisa.
function carimbarAlteracao(item) {
  if (!item || typeof item !== 'object') return item;
  let u = {};
  try { u = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}'); } catch (e) { }
  item.alteradoPor = u.name || u.nome || u.email || '';
  item.alteradoPorRole = u.role === 'mestre' ? 'encarregado' : (u.role || '');
  item.alteradoEm = Date.now();
  item.alteradoVia = 'app';
  delete item.avisoAdminEm;
  return item;
}
window.carimbarAlteracao = carimbarAlteracao;

// Conclui ou reabre uma tarefa a partir de qualquer tela (tabela, kanban, dashboard).
async function toggleTarefaConcluida(idx) {
  const t = DB.tarefas[idx];
  if (!t) return;
  snapshotTarefas();
  if (t.status === 'Concluída') {
    t.status = 'A fazer';
    t.conclusao = '';
    t.perc = 0;
  } else {
    t.status = 'Concluída';
    t.conclusao = getTodayBR();
    t.perc = 100;
  }
  window.carimbarAlteracao?.(t);
  await persistDB();
  renderTarefas();
  if (document.getElementById('dash-tarefas-grid')) renderDashboard();
  toastComDesfazer(t.status === 'Concluída' ? 'Tarefa concluída.' : 'Tarefa reaberta.');
}
window.toggleTarefaConcluida = toggleTarefaConcluida;

function concluirTarefaRapida(idx) {
  const t = DB.tarefas[idx];
  if (!t || t.status === 'Concluída') return;
  return toggleTarefaConcluida(idx);
}
window.concluirTarefaRapida = concluirTarefaRapida;

function iniciarTarefa(idx) {
  const t = DB.tarefas[idx];
  if (!t || ['Em andamento', 'Concluída', 'Pausada'].includes(t.status)) return;
  snapshotTarefas();
  t.status = 'Em andamento';
  if (!t.perc || t.perc < 10) t.perc = 10;
  window.carimbarAlteracao?.(t);
  persistDB();
  renderTarefas();
  if (document.getElementById('dash-tarefas-grid')) renderDashboard();
  toastComDesfazer('Tarefa iniciada.');
}
window.iniciarTarefa = iniciarTarefa;

// Move a tarefa para outro status (arrastar no kanban ou ações rápidas).
function moverTarefaStatus(idx, status, opts = {}) {
  const t = DB.tarefas[idx];
  if (!t || !status) return;
  if (tarefaStatusEfetivo(t) === status) return;
  if (!opts.semSnapshot) snapshotTarefas();
  const percAnterior = Number(t.perc) || 0;
  t.status = status;
  if (status === 'Concluída') {
    t.conclusao = getTodayBR();
    t.perc = 100;
  } else {
    t.conclusao = '';
    if (percAnterior >= 100) t.perc = 90;
    if (status === 'Em andamento' && (!t.perc || t.perc < 10)) t.perc = 10;
  }
  window.carimbarAlteracao?.(t);
  persistDB();
  renderTarefas();
  if (document.getElementById('dash-tarefas-grid')) renderDashboard();
  if (!opts.semToast) toastComDesfazer(`Tarefa movida para "${status}".`);
}
window.moverTarefaStatus = moverTarefaStatus;

// Navegação a partir do dashboard: aplica filtros já na chegada à página de tarefas.
function irParaTarefas(filtros = {}) {
  if (typeof showPage !== 'function') return;
  showPage('tarefas').then(() => {
    Object.entries(filtros).forEach(([id, valor]) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.type === 'checkbox') el.checked = !!valor;
      else el.value = valor;
    });
    renderTarefas();
  });
}
window.irParaTarefas = irParaTarefas;

function verTarefasDashboard() {
  irParaTarefas({ 'tar-status-filter': 'abertas', 'tar-ordem': 'prazo' });
}
window.verTarefasDashboard = verTarefasDashboard;

function verTarefasDaObra(cod) {
  irParaTarefas({ 'tar-obra-filter': cod, 'tar-status-filter': 'abertas' });
}
window.verTarefasDaObra = verTarefasDaObra;

function abrirNovaTarefaNoStatus(status) {
  if (typeof openModal !== 'function') return;
  openModal('modal-tarefa').then(() => {
    const sel = document.getElementById('tf-status');
    if (sel) sel.value = status;
  });
}
window.abrirNovaTarefaNoStatus = abrirNovaTarefaNoStatus;

// Kanban: arrastar cartões entre colunas altera o status da tarefa.
function onTaskDragStart(e, idx) {
  window._tarefaArrastada = Number(idx);
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(idx));
  }
  e.currentTarget?.classList.add('dragging');
}
window.onTaskDragStart = onTaskDragStart;

function onTaskDragOver(e) {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  e.currentTarget?.classList.add('drag-over');
}
window.onTaskDragOver = onTaskDragOver;

function onTaskDragLeave(e) {
  e.currentTarget?.classList.remove('drag-over');
}
window.onTaskDragLeave = onTaskDragLeave;

function onTaskDrop(e, status) {
  e.preventDefault();
  e.currentTarget?.classList.remove('drag-over');
  let idx = window._tarefaArrastada;
  if (idx === undefined || idx === null || Number.isNaN(idx)) {
    idx = parseInt(e.dataTransfer?.getData('text/plain'));
  }
  window._tarefaArrastada = null;
  document.querySelectorAll('.kanban-card.dragging').forEach(c => c.classList.remove('dragging'));
  if (!Number.isInteger(idx) || idx < 0) return;
  moverTarefaStatus(idx, status);
}
window.onTaskDrop = onTaskDrop;

function renderTaskTable(tasks) {
  safeSetInner('tar-tbody', tasks.length
    ? tasks.map(t => {
        const atrasada = t._atrasada || tarefaTaAtrasada(t);
        const venceHoje = !atrasada && t.prazo === getTodayBR();
        const linhaCls = atrasada ? 'tarefa-atrasada' : (venceHoje ? 'tarefa-hoje' : '');
        const fotos = taskPhotoList(t);
        const fotosLabel = fotos.length > 1 ? `Fotos (${fotos.length})` : 'Foto';
        const acaoConcluir = t.status === 'Concluída'
          ? `<button class="btn btn-secondary btn-sm" onclick="toggleTarefaConcluida(${t._idx})" title="Reabrir tarefa"><span class="material-symbols-outlined md-16">restart_alt</span> Reabrir</button>`
          : `<button class="btn btn-primary btn-sm" onclick="concluirTarefaRapida(${t._idx})" title="Concluir tarefa"><span class="material-symbols-outlined md-16">check</span> Concluir</button>`;
        const acaoIniciar = (!t.status || t.status === 'A fazer' || t.status === 'Pendente')
          ? `<button class="btn btn-secondary btn-sm" onclick="iniciarTarefa(${t._idx})" title="Iniciar tarefa"><span class="material-symbols-outlined md-16">play_arrow</span> Iniciar</button>`
          : '';
        return `<tr class="${linhaCls}">
          <td data-label="Cód."><span class="cod">${t.cod || '—'}</span></td>
          <td data-label="Obra">${obName(t.obra)}</td>
          <td data-label="Etapa / Frente"><small>${t.etapa || '—'}<br>${t.frente || '—'}</small></td>
          <td data-label="Descrição">
            <b>${t.desc || '—'}</b>
            ${fotos.length ? `<span class="badge badge-blue" style="font-size:10px;cursor:pointer;margin-left:6px;vertical-align:middle;" onclick="openTarefaFotos(${t._idx})" title="Ver ${fotos.length} evidência(s): ${auditEsc(taskPhotoCaption(t, 0, fotos.length))}"><span class="material-symbols-outlined md-16" style="vertical-align:middle;font-size:12px;">photo_camera</span> ${fotosLabel}</span>` : ''}
          </td>
          <td data-label="Responsável">${t.resp || '—'}</td>
          <td data-label="Prior.">${statusBadge(t.prior)}</td>
          <td data-label="Status">${statusBadge(tarefaStatusEfetivo(t))}</td>
          <td data-label="Prazo">${fmtDate(t.prazo)}${atrasada ? ' <span class="tarefa-atrasada-tag">Atrasada</span>' : ''}</td>
          <td data-label="% Conc.">
            <div style="display:flex;align-items:center;gap:6px">
              <div class="progress-bar" style="width:60px;height:6px"><div class="progress-fill" style="width:${t.perc || 0}%;background:${t.perc >= 100 ? 'var(--green)' : atrasada ? 'var(--red)' : 'var(--accent2)'}"></div></div>
              <span style="font-size:11px">${t.perc || 0}%</span>
            </div>
          </td>
          <td>
            <div class="tarefa-acoes">
              ${acaoIniciar}
              ${acaoConcluir}
              ${fotos.length ? `<button type="button" class="btn btn-secondary btn-sm" onclick="openTarefaFotos(${t._idx})" title="Ver fotos: ${auditEsc(taskPhotoCaption(t, 0, fotos.length))}" aria-label="Ver fotos"><span class="material-symbols-outlined md-16">photo_camera</span> ${fotosLabel}</button>` : ''}
              <button class="btn btn-secondary btn-sm" onclick="editTarefa(${t._idx})" title="Editar tarefa" aria-label="Editar tarefa"><span class="material-symbols-outlined md-16">edit</span> Editar</button>
              <button class="btn btn-danger btn-sm" onclick="deleteItem('tarefas',${t._idx})">Excluir</button>
            </div>
          </td>
       </tr>`;
      }).join('')
    : uiEmptyState('Nenhuma Tarefa', 'Ajuste os filtros ou crie uma nova tarefa.', 'checklist', 'Nova Tarefa', 'openModal(\'modal-tarefa\')'));
}

function renderKanban(tasks) {
  const colOrder = ['Pendente', 'Em andamento', 'Concluída'];
  const colTitles = {
    'Pendente': '<span class="material-symbols-outlined md-18" style="vertical-align:middle;">checklist</span> Para Fazer',
    'Em andamento': '<span class="material-symbols-outlined md-18" style="vertical-align:middle;">construction</span> Em Andamento',
    'Concluída': '<span class="material-symbols-outlined md-18" style="vertical-align:middle;">check_circle</span> Concluída'
  };

  // "A fazer" (modal) e "Pendente" (legado) compartilham a primeira coluna.
  const bucket = (t) => {
    if (t.status === 'Concluída') return 'Concluída';
    if (t.status === 'Em andamento') return 'Em andamento';
    return 'Pendente';
  };

  let html = '';
  colOrder.forEach(cId => {
    const cItems = tasks.filter(t => bucket(t) === cId);
    html += `
      <div class="kanban-col">
        <div class="kanban-header">
          <h4>${colTitles[cId]}</h4>
          <div style="display:flex;align-items:center;gap:8px">
            <button class="btn btn-secondary btn-sm" onclick="abrirNovaTarefaNoStatus('${cId === 'Pendente' ? 'A fazer' : cId}')" title="Nova tarefa nesta coluna">+ Nova</button>
            <span class="badge badge-gray">${cItems.length}</span>
          </div>
        </div>
        <div class="kanban-cards" ondragover="onTaskDragOver(event)" ondragleave="onTaskDragLeave(event)" ondrop="onTaskDrop(event, '${cId}')">
          ${cItems.length ? cItems.map(t => {
            const atrasada = t._atrasada || tarefaTaAtrasada(t);
            const fotos = taskPhotoList(t);
            const thumbsHtml = fotos.length ? `
              <div class="kanban-task-photos" onclick="event.stopPropagation()">
                ${fotos.slice(0, 3).map((u, i) => {
                  const legenda = taskPhotoCaption(t, i, fotos.length);
                  return `<div class="kanban-task-photo"><img src="${auditEsc(u)}" alt="${auditEsc(legenda)}" title="${auditEsc(legenda)}" onclick="openTarefaFotos(${t._idx}, ${i})" loading="lazy"></div>`;
                }).join('')}
                ${fotos.length > 3 ? `<button type="button" class="kanban-task-photo-more" onclick="openTarefaFotos(${t._idx})" title="Ver todas as fotos">+${fotos.length - 3}</button>` : ''}
              </div>` : '';
            return `
            <div class="kanban-card ${atrasada ? 'tarefa-atrasada' : (t.prazo === getTodayBR() ? 'tarefa-hoje' : '')}"
                 draggable="true" ondragstart="onTaskDragStart(event, ${t._idx})" ondragend="this.classList.remove('dragging')"
                 onclick="editTarefa(${t._idx})" title="Arraste para mudar o status">
              ${thumbsHtml}
              <div class="kanban-card-title">${t.desc || '—'}</div>
              <div class="kanban-card-meta">
                <span><span class="material-symbols-outlined md-16" style="vertical-align:middle;">person</span> ${t.resp || 'Sem responsável'}</span>
                <span><span class="material-symbols-outlined md-16" style="vertical-align:middle;">construction</span> ${obName(t.obra)}</span>
                <span><span class="material-symbols-outlined md-16" style="vertical-align:middle;">calendar_today</span> Prazo: ${fmtDate(t.prazo)}${atrasada ? ' · Atrasada' : ''}</span>
              </div>
              <div class="kanban-card-footer">
                ${statusBadge(t.prior)}
                <div style="display:flex;align-items:center;gap:8px">
                  <div class="progress-bar" style="width:50px;height:4px"><div class="progress-fill" style="width:${t.perc || 0}%;background:${atrasada ? 'var(--red)' : 'var(--accent2)'}"></div></div>
                  <span style="font-size:10px;font-weight:600">${t.perc || 0}%</span>
                </div>
              </div>
              <div class="kanban-card-actions" onclick="event.stopPropagation()">
                ${fotosDeRegistro(t).length ? `<button type="button" class="btn btn-secondary btn-sm" data-photo="${escHtml(String(fotosDeRegistro(t)[0]))}" onclick="openLightbox(this.dataset.photo)" title="Ver evidência" aria-label="Ver evidência"><span class="material-symbols-outlined md-16">photo_camera</span></button>` : ''}
                ${t.status === 'Concluída'
                  ? `<button class="btn btn-secondary btn-sm" onclick="toggleTarefaConcluida(${t._idx})">Reabrir</button>`
                  : `<button class="btn btn-primary btn-sm" onclick="concluirTarefaRapida(${t._idx})">Concluir</button>`}
              </div>
            </div>`;
          }).join('') : '<div style="text-align:center; padding:30px; color:var(--text3); font-size:12px; font-style:italic">Vazio — arraste uma tarefa para cá</div>'}
        </div>
      </div>`;
  });
  safeSetInner('tar-board', html);
}

// ==================== MODAL ENTRADA ====================
// No sistema padrão de modais (openModal/closeModal): Esc, clique fora e
// confirmação de descarte valem como nos outros formulários.
async function abrirModalEntrada() {
  await openModal('modal-entrada-estoque');
  const sel = document.getElementById('ent-item');
  if (sel) {
    sel.innerHTML = '<option value="">Selecione o item...</option>';
    (DB.estoque || []).forEach(e => {
      const saldo = (parseFloat(e.entrada) || 0) - (parseFloat(e.saida) || 0);
      sel.innerHTML += `<option value="${e.cod}">${e.mat} (${e.unid}) — saldo: ${saldo}</option>`;
    });
  }
}

function closeModalEntrada() {
  if (_modalAbertoId === 'modal-entrada-estoque') return closeModal(_modalAbertoId);
}

async function confirmarEntrada() {
  const codMat = document.getElementById('ent-item').value;
  const qtd = parseFloat(document.getElementById('ent-quantidade').value);
  const motivo = document.getElementById('ent-motivo').value.trim();
  if (!codMat) { toast('Selecione um item.', 'error'); return; }
  if (!qtd || qtd <= 0) { toast('Quantidade inválida.', 'error'); return; }
  if (!motivo) { toast('Informe o motivo/NF.', 'error'); return; }
  const e = DB.estoque.find(x => x.cod === codMat);

  // Canteiro não mexe no saldo diretamente: prepara a entrada e pede decisão.
  if (typeof window.desviarParaAprovacao === 'function') {
    const obs = document.getElementById('ent-obs')?.value || '';
    const desviado = await window.desviarParaAprovacao('movimentacao_estoque', {
      movimentacao: {
        data: new Date().toISOString().slice(0, 10), codMat,
        mat: e?.mat || codMat, obra: e?.obra || '', tipo: 'Entrada', qtd,
        obs: obs ? `${motivo} — ${obs}` : motivo
      }
    }, `Entrada de ${qtd} — ${e?.mat || codMat}`);
    if (desviado) { if (desviado === true) fecharModalSalvo('modal-entrada-estoque'); return; }
  }

  if (e) e.entrada = (parseFloat(e.entrada) || 0) + qtd;
  DB.movEstoque.push({
    data: today, codMat, mat: e?.mat || codMat, obra: e?.obra || '',
    tipo: 'Entrada', qtd, motivo, obs: document.getElementById('ent-obs')?.value || ''
  });
  fecharModalSalvo('modal-entrada-estoque');
  await persistDB();
  toast('Entrada registrada!');
  renderEstoque();
  renderMovEstoque();
}

// ==================== ESTOQUE ====================
// Aba Zerados urgente: contagem so aparece com itens zerados (> 0);
// sem zerados, fica so o vermelho discreto da tinta.
function atualizarAbaZeradosEstoque() {
  const btn = document.getElementById('est-tab-zerado');
  const countEl = document.getElementById('est-tab-zerado-count');
  if (!btn || !countEl) return;
  const zerados = (DB.estoque || []).filter(e => window.calcSaldo(e) <= 0).length;
  countEl.textContent = zerados > 0 ? String(zerados) : '';
  btn.classList.toggle('tem-zerados', zerados > 0);
}
function renderEstoque() {
  atualizarAbaZeradosEstoque();
  safeSetInner('est-tbody', DB.estoque.length
    ? DB.estoque.map((e, i) => {
      const saldo = window.calcSaldo(e);
      const s = window.estoqueStatus(e);
      const minimo = parseFloat(e.min) || 0;
      const entrada = parseFloat(e.entrada) || 0;
      const saida = parseFloat(e.saida) || 0;
      return `<tr data-idx="${i}">
          <td data-label="Cód."><span class="cod">${e.cod || '—'}</span></td><td data-label="Material"><b>${e.mat || '—'}</b></td><td data-label="Unid.">${e.unid || '—'}</td>
          <td data-label="Obra">${obName(e.obra)}</td><td data-label="Estq. Mín.">${minimo}</td><td data-label="Qtd. Entrada">${entrada}</td><td data-label="Qtd. Saída">${saida}</td>
          <td data-label="Saldo"><b style="color:${saldo <= minimo ? 'var(--red)' : saldo <= minimo * 1.5 ? 'var(--orange)' : 'var(--green)'}">${saldo}</b></td>
          <td data-label="Custo Unit.">${fmt(e.custo)}</td><td data-label="Valor Total">${fmt(saldo * (parseFloat(e.custo) || 0))}</td>
          <td data-label="Status">${statusBadge(s)}</td>
          <td>
            <button class="btn btn-secondary btn-sm" onclick="editEstoque(${i})" title="Editar material" aria-label="Editar material" style="margin-right:8px"><span class="material-symbols-outlined md-16">edit</span> Editar</button>
            <button class="btn btn-danger btn-sm" onclick="deleteItem('estoque',${i})">Excluir</button>
          </td>
        </tr>`;
    }).join('')
    : uiEmptyState('Estoque Zerado', 'Cadastre cimento, areia ou ferramentas no almoxarifado virtual.', 'inventory_2', 'Cadastrar Material', 'openModal(\'modal-estoque\')'));
}

// ==================== ESTOQUE KPIs + FILTROS ====================
function renderEstoqueKpis() {
  atualizarAbaZeradosEstoque();
  const sumEl = document.getElementById('est-summary');
  if (!sumEl) return;
  const today = new Date().toISOString().slice(0, 10);
  const itens = (DB.estoque || []).length;
  const alertas = (DB.estoque || []).filter(e => window.calcSaldo(e) <= (parseFloat(e.min) || 0)).length;
  const valor = (DB.estoque || []).reduce((acc, e) => acc + (window.calcSaldo(e) * (e.custo || 0)), 0);
  const movsHoje = (DB.movEstoque || []).filter(m => m.data === today).length;
  sumEl.innerHTML = `
    <div class="ux-kpi"><div class="ux-kpi-head"><p class="ux-kpi-label">Itens cadastrados</p><span class="ux-kpi-icon" style="background:#1D2128;color:#fff;"><i class="fa-solid fa-boxes-stacked"></i></span></div><p class="ux-kpi-val">${itens}</p><p class="ux-kpi-sub">materiais no almoxarifado</p></div>
    <div class="ux-kpi"><div class="ux-kpi-head"><p class="ux-kpi-label">Valor em estoque</p><span class="ux-kpi-icon" style="background:var(--brand-50);color:var(--brand);"><i class="fa-solid fa-sack-dollar"></i></span></div><p class="ux-kpi-val">${fmt(valor)}</p><p class="ux-kpi-sub">custo total calculado</p></div>
    <button type="button" class="ux-kpi is-clickable${alertas > 0 ? ' is-alert' : ''}" onclick="irParaLinhasEstoque('alerta')" aria-label="Ver itens abaixo do mínimo"><div class="ux-kpi-head"><p class="ux-kpi-label">Abaixo do mínimo</p><span class="ux-kpi-icon" style="background:var(--ux-tint-red);color:var(--ux-red);"><i class="fa-solid fa-triangle-exclamation"></i></span></div><p class="ux-kpi-val">${alertas}</p><p class="ux-kpi-sub">itens em alerta de ruptura — clique para ver</p></button>
    <div class="ux-kpi"><div class="ux-kpi-head"><p class="ux-kpi-label">Movimentações hoje</p><span class="ux-kpi-icon" style="background:var(--ux-tint-green);color:var(--ux-green);"><i class="fa-solid fa-right-left"></i></span></div><p class="ux-kpi-val">${movsHoje}</p><p class="ux-kpi-sub">entradas e saídas</p></div>
  `;
}

function populateEstoqueObraSelect() {
  const sel = document.getElementById('est-filtro-obra');
  if (!sel) return;
  const obras = DB.obras || [];
  const opts = obras.map(o => `<option value="${o.nome}">${o.nome}</option>`).join('');
  sel.innerHTML = `<option value="">Todas as Obras</option>${opts}`;
}

let _estFiltroStatus = '';
function setEstoqueFiltroStatus(status) {
  _estFiltroStatus = status;
  document.querySelectorAll('.est-tab').forEach(t => t.classList.remove('is-active'));
  const id = status === 'alerta' ? 'est-tab-alerta' : status === 'zerado' ? 'est-tab-zerado' : 'est-tab-todos';
  const el = document.getElementById(id);
  if (el) el.classList.add('is-active');
  filtrarTabelaEstoque();
}
window.setEstoqueFiltroStatus = setEstoqueFiltroStatus;

// Clique no indicador (KPI abaixo do minimo / abas Abaixo do Minimo e
// Zerados) leva direto as linhas daqueles materiais: ativa o mesmo
// filtro da aba e rola ate a tabela.
function irParaLinhasEstoque(status) {
  setEstoqueFiltroStatus(status);
  const alvo = document.getElementById('est-table-card');
  if (alvo && typeof alvo.scrollIntoView === 'function') {
    alvo.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
window.irParaLinhasEstoque = irParaLinhasEstoque;

function filtrarTabelaEstoque() {
  const busca = (document.getElementById('est-filtro-busca')?.value || '').toLowerCase();
  const obra = document.getElementById('est-filtro-obra')?.value || '';
  const rows = document.querySelectorAll('#est-tbody tr');
  rows.forEach(row => {
    const text = row.innerText.toLowerCase();
    const matchBusca = !busca || text.includes(busca);
    const matchObra = !obra || text.includes(obra.toLowerCase());
    let matchStatus = true;
    if (_estFiltroStatus === 'alerta') {
      const idx = row.dataset.idx;
      if (idx !== undefined && DB.estoque[idx]) {
        const e = DB.estoque[idx];
        matchStatus = window.calcSaldo(e) <= (parseFloat(e.min) || 0);
      }
    } else if (_estFiltroStatus === 'zerado') {
      const idx = row.dataset.idx;
      if (idx !== undefined && DB.estoque[idx]) {
        const e = DB.estoque[idx];
        matchStatus = window.calcSaldo(e) <= 0;
      }
    }
    row.style.display = matchBusca && matchObra && matchStatus ? '' : 'none';
  });
}
window.filtrarTabelaEstoque = filtrarTabelaEstoque;

// ==================== MOV. ESTOQUE ====================
function renderMovEstoque() {
  // Celula opcional vazia: no desktop o CSS mostra o travessao; no card
  // mobile a linha some (td:empty) em vez de repetir "—" em 5 linhas.
  const opcional = (rotulo, valor) => valor
    ? `<td data-label="${rotulo}">${valor}</td>`
    : `<td data-label="${rotulo}" class="mv-vazio"></td>`;
  safeSetInner('movest-tbody', DB.movEstoque.length
    ? DB.movEstoque.map((m, i) => `<tr class="mv-row">
        <td data-label="Data">${fmtDate(m.data)}</td><td data-label="Cód. Mat."><span class="cod">${m.codMat || '—'}</span></td><td data-label="Material"><b>${m.mat || '—'}</b></td>
        <td data-label="Obra">${obName(m.obra)}</td>
        <td data-label="Tipo"><span class="badge ${m.tipo === 'Entrada' ? 'badge-green' : m.tipo === 'Saída' ? 'badge-orange' : m.tipo === 'Retorno' ? 'badge-blue' : (m.tipo || '').includes('Entrada') ? 'badge-blue' : 'badge-purple'}">${m.tipo || '—'}</span></td>
        <td data-label="Qtd.">${parseFloat(m.qtd) || 0}</td>${opcional('Frente', m.frente)}${opcional('Retirado por', m.retirado)}
        ${opcional('Autorizado por', m.autor)}${opcional('NF/Pedido', m.nf)}
        <td data-label="Val. Unit.">${fmt(m.vunit)}</td><td data-label="Val. Total">${fmt(m.vtotal)}</td>${opcional('Obs.', m.obs)}
        <td>
          <button class="btn btn-secondary btn-sm" onclick="editMovEstoque(${i})" title="Editar movimentação" aria-label="Editar movimentação" style="margin-right:8px"><span class="material-symbols-outlined md-16">edit</span> Editar</button>
          <button class="btn btn-danger btn-sm" onclick="deleteItem('movEstoque',${i})">Excluir</button>
        </td>
      </tr>`).join('')
    : uiEmptyState('Sem Movimentações', 'O depósito não teve entradas ou saídas de materiais ainda.', 'sync', 'Registrar Movimento', 'openModal(\'modal-movest\')'));
}

// ==================== COMPRAS ====================
function renderCompras() {
  const tbody = document.getElementById('compras-tbody');
  if (!tbody) return;

  const comercial = typeof window.podeVerDadosComerciais === 'function'
    && window.podeVerDadosComerciais();
  const restrito = typeof window.requerAprovacao === 'function'
    && window.requerAprovacao('compras');

  // Cabeçalho e linhas saem da mesma lista: acaba o desalinhamento de colunas.
  const colunas = [
    { titulo: 'Nº Ped.', celula: (c) => `<b>${escHtml(c.num || '')}</b>` },
    { titulo: 'Data Solic.', celula: (c) => fmtDate(c.data) },
    { titulo: 'Obra', celula: (c) => obName(c.obra) },
    { titulo: 'Material/Serviço', celula: (c) => `<span class="cod">${escHtml(c.mat || '')}</span>` },
    { titulo: 'Qtd.', celula: (c) => escHtml(c.qtd) },
    { titulo: 'Unid.', celula: (c) => escHtml(c.unid || '') },
    { titulo: 'Status', celula: (c) => statusBadge(c.status) }
  ];
  if (comercial) {
    colunas.push(
      { titulo: 'Fornecedor', celula: (c) => escHtml(window.dadoComercial(c, 'forn') || '—') },
      { titulo: 'Vl. Total', celula: (c) => fmt(window.dadoComercial(c, 'vtotal') || 0) },
      { titulo: 'Prazo Entrega', celula: (c) => fmtDate(window.dadoComercial(c, 'prazo')) }
    );
  }
  colunas.push(
    { titulo: 'Recebido?', celula: (c) => escHtml(c.receb ? fmtDate(c.receb) : '—') },
    { titulo: 'Conferido?', celula: (c) => escHtml(c.conf || '—') },
    { titulo: 'Evidência', celula: (c, i) => `<button class="btn btn-secondary btn-sm" onclick="verEvidenciaCompra(${i})" title="Ver fotos da obra"><span class="material-symbols-outlined md-16">photo_camera</span> Ver</button>` }
  );
  if (!restrito) {
    colunas.push({
      titulo: 'Ações',
      celula: (c, i) => `
        <button class="btn btn-secondary btn-sm" onclick="editCompra(${i})" title="Editar compra" aria-label="Editar compra" style="margin-right:8px"><span class="material-symbols-outlined md-16">edit</span> Editar</button>
        <button class="btn btn-danger btn-sm" onclick="deleteItem('compras',${i})">Excluir</button>`
    });
  }

  const head = document.getElementById('compras-head');
  if (head) head.innerHTML = colunas.map(col => `<th>${col.titulo}</th>`).join('');

  // Os data-labels alimentam os cards do celular: sem eles a célula mostra o
  // valor sem dizer a que coluna pertence. uiEmptyState já devolve um <tr>.
  tbody.innerHTML = DB.compras.length
    ? DB.compras.map((c, i) => `<tr>${colunas.map(col => `<td data-label="${col.titulo}">${col.celula(c, i)}</td>`).join('')}</tr>`).join('')
    : uiEmptyState('Nenhuma Compra', 'Crie um pedido de material novo para acompanhar as entregas.', 'shopping_cart', 'Nova Compra', "openModal('modal-compra')");
}

/** Abre a galeria já filtrada pela obra da compra (evidência de recebimento). */
async function verEvidenciaCompra(idx) {
  const c = DB.compras[idx];
  if (!c) return;
  await showPage('fotos');
  const filtro = document.getElementById('fotos-obra-filter');
  if (filtro && c.obra) {
    filtro.value = c.obra;
    renderFotos();
  }
  toast(`Evidência: obra ${obName(c.obra)}${c.etapa ? ' · ' + c.etapa : ''}.`, 'success');
}
window.verEvidenciaCompra = verEvidenciaCompra;


// ==================== FINANCEIRO ====================
window.toggleFinCustomDates = function () {
  const sel = document.getElementById('fin-view-type');
  const customDiv = document.getElementById('fin-custom-dates');
  const standardDivs = document.querySelectorAll('.fin-standard-dates');
  if (!sel || !customDiv) return;

  if (sel.value === 'custom') {
    customDiv.style.display = 'flex';
    standardDivs.forEach(d => d.style.display = 'none');
    // Popula datas padrão se vazias
    const iniEl = document.getElementById('fin-data-ini');
    const fimEl = document.getElementById('fin-data-fim');
    if (iniEl && !iniEl.value) {
      const hoje = new Date();
      const ini = new Date(hoje); ini.setDate(hoje.getDate() - 30);
      iniEl.value = ini.toISOString().split('T')[0];
    }
    if (fimEl && !fimEl.value) {
      fimEl.value = new Date().toISOString().split('T')[0];
    }
  } else {
    customDiv.style.display = 'none';
    standardDivs.forEach(d => d.style.display = '');
  }
};

window.applyFinCustomPeriod = function () {
  const iniEl = document.getElementById('fin-data-ini');
  const fimEl = document.getElementById('fin-data-fim');
  if (!iniEl?.value || !fimEl?.value) {
    toast('Selecione as datas inicial e final.', 'error');
    return;
  }
  if (iniEl.value > fimEl.value) {
    toast('A data inicial deve ser anterior à final.', 'error');
    return;
  }
  renderFinanceiro();
};

// ==================== FINANCEIRO (fonte única) ====================
const FIN_MAIN_CATEGORIES = ['diaristas', 'clt', 'empreiteiro', 'almoco', 'material'];
// Abas/KPIs incluem Adiantamentos (caixa antecipado, categoria própria):
// sem aba nem card, o adiantamento era invisível como grupo filtrável e
// só aparecia misturado no "Todos". Fica logo depois de Empreiteiros,
// que é o contrato que ele compensa.
const FIN_TAB_CATEGORIES = ['diaristas', 'clt', 'empreiteiro', 'adiantamento', 'almoco', 'material'];

const finState = {
  categoria: 'todos',
  status: '',
  busca: '',
  groupBy: 'tipo',
  page: 1,
  pageSize: 25,
  periodLabel: '',
  selected: new Set(),
  expanded: new Set(),
  expandedPeople: new Set(),
  collapsedPeople: new Set(),
  collapsedGroups: new Set()
};
window.finState = finState;

const finKey = (e) => `${e.source}:${e.idx}`;

function finCategoryMeta(key) {
  return (window.FIN_CATEGORIES || []).find(c => c.key === key) || { key: key || 'outros', label: 'Outros', icon: 'push_pin' };
}

function finCategoryBadgeClass(key) {
  return {
    'diaristas': 'badge-blue',
    'clt': 'badge-purple',
    'empreiteiro': 'badge-orange',
    'adiantamento': 'badge-orange',
    'almoco': 'badge-yellow',
    'material': 'badge-gray',
    'outros': 'badge-gray'
  }[key] || 'badge-gray';
}

function finObraName(cod) {
  const o = (DB.obras || []).find(x => x.cod === cod);
  return o ? o.nome : (cod || 'Geral');
}

function finText(v) {
  const t = (!v || v === 'undefined' || v === 'indefinido') ? '—' : v;
  return (typeof escapeHTML === 'function') ? escapeHTML(String(t)) : String(t);
}

// Descricao sem repetir o beneficiario (so exibicao na tabela desktop,
// onde o nome ja esta na coluna Beneficiario): corta o nome quando ele
// abre a descricao ("Valdenir · Semana 3" -> "Semana 3"; desc == nome,
// como diaria/almoço automatico, -> ''). Comparacao sem acento/caixa,
// corte no texto original; nome colado em outra palavra ("Valdenirson")
// nao corta. O dado (entry.desc) nao muda: busca e relatorios seguem
// usando a descricao completa.
function finDescSemBeneficiario(desc, benef) {
  const texto = String(desc || '').trim();
  const nome = String(benef || '').trim();
  if (!texto || !nome) return texto;
  const norm = (v) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!norm(texto).startsWith(norm(nome))) return texto;
  const resto = texto.slice(nome.length);
  if (!resto) return '';
  if (!/^[\s·\-—–:;,/|()]/.test(resto)) return texto;
  return resto.replace(/^[\s·\-—–:;,/|]+/, '').trim();
}

// Quando a descricao era so o nome, o desktop mostra o que a linha e
// (funcao da diaria, qtd de almocos, tipo) em vez de celula vazia.
function finDescFallback(entry) {
  if (entry.source === 'pre' && entry.funcao) return entry.funcao;
  if (entry.source === 'alm' && Number(entry.qtd) > 0) {
    return `${String(entry.qtd).replace('.', ',')} almoço(s)`;
  }
  return { pre: 'Diária', alm: 'Almoço', med: 'Medição', clt: 'Fechamento CLT' }[entry.source]
    || entry.tipo || 'Lançamento';
}

// Desktop: descricao sem o nome (coluna Beneficiario ao lado).
// Mobile: descricao completa, pois ela e a linha principal do card.
// As duas versoes vao no DOM e o CSS alterna por breakpoint; na
// impressao vale a versao desktop (tabela com coluna Beneficiario).
function finDescricaoHtml(entry, hideBenef = false) {
  const completa = String(entry.desc || '').trim();
  let resumida = finDescSemBeneficiario(completa, entry.benef);
  if (hideBenef && entry.benef) {
    const nome = String(entry.benef).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    resumida = resumida.replace(new RegExp(`\\s*[·\-—–:;,/|]+\\s*${nome}\\s*$`, 'i'), '').trim();
    // Dentro da pessoa a funcao ja esta junto ao nome no cabecalho:
    // diaria sem descricao propria mostra o tipo, nao a funcao de novo.
    const fallback = entry.source === 'pre' ? 'Diária' : finDescFallback(entry);
    return `<b>${finText(resumida || fallback)}</b>`;
  }
  if (resumida === completa) return `<b>${finText(completa)}</b>`;
  const desktop = resumida || finDescFallback(entry);
  return `<b><span class="fin-desc-desktop">${finText(desktop)}</span>`
    + `<span class="fin-desc-mobile">${finText(completa)}</span></b>`;
}

function finEntriesMap() {
  const map = new Map();
  ((window._finSummary && window._finSummary.all) || []).forEach(e => map.set(finKey(e), e));
  return map;
}

function finWeekLabel(dateStr) {
  if (window.getPeriodLabel) return window.getPeriodLabel(dateStr, 'semanal');
  return 'Semana';
}

// Contagem legivel no singular/plural ("1 funcionario", "5 funcionarios"),
// sem o "(s)" nem caixa alta do selo (print 24/12/2026).
function finPlural(n, singular, plural) {
  return `${n} ${n === 1 ? singular : plural}`;
}

// Periodo coberto pelas linhas do agrupamento ("01-30/12"), no lugar da
// data mais recente solta no cabecalho, que lia como vencimento.
function finPeriodoLabel(entries) {
  const datas = (entries || []).map(e => String(e.data || ''))
    .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!datas.length) return '—';
  const ini = datas[0];
  const fim = datas[datas.length - 1];
  const ddmm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  if (ini === fim) return ddmm(ini);
  if (ini.slice(0, 7) === fim.slice(0, 7)) return `${ini.slice(8, 10)}–${ddmm(fim)}`;
  return `${ddmm(ini)}–${ddmm(fim)}`;
}

// Barra do quanto do total da pessoa ja esta coberto: verde = pago,
// laranja = reservado (abatido/compensavel de lancamento ainda pendente).
function finProgressoHtml(pago, reservado, total) {
  if (!(Number(total) > 0)) return '';
  const pct = (v) => Math.min(100, Math.max(0, (Number(v) || 0) / total * 100));
  const p = pct(pago);
  const r = Math.min(100 - p, pct(reservado));
  const coberto = Math.round(p + r);
  return `<span class="fin-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${coberto}" aria-label="${coberto}% do total coberto (pago ou reservado)">`
    + `<span class="fin-progress-pago" style="width:${p.toFixed(1)}%"></span>`
    + (r > 0 ? `<span class="fin-progress-reservado" style="width:${r.toFixed(1)}%"></span>` : '')
    + '</span>';
}

const FIN_PERSON_CATEGORIES = ['diaristas', 'clt', 'empreiteiro', 'adiantamento'];
const finNormPerson = (v) => String(v || '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

function finPersonCode(entry) {
  if (entry.trab) return String(entry.trab);
  const destino = String(entry.destino || '');
  return destino.startsWith('trab:') ? destino.slice(5) : '';
}

function finPersonNameCodes(entries) {
  const map = new Map();
  (entries || []).forEach(e => {
    if (!FIN_PERSON_CATEGORIES.includes(e.categoria)) return;
    const code = finPersonCode(e);
    const name = finNormPerson(e.benef);
    if (!code || !name) return;
    if (!map.has(name)) map.set(name, new Set());
    map.get(name).add(code);
  });
  return map;
}

function finPersonIdentity(entry, nameCodes) {
  const code = finPersonCode(entry);
  const trabalhadores = (typeof DB !== 'undefined' && DB.trabalhadores) || [];
  const worker = trabalhadores.find(t => t && (
    (code && String(t.cod || '') === code)
    || (!code && entry.benef && finNormPerson(t.nome) === finNormPerson(entry.benef))
  ));
  const destino = String(entry.destino || '');
  const name = (worker && worker.nome)
    || entry.benef
    || (destino.startsWith('emp:') ? destino.slice(4) : '')
    || 'Funcionário';
  const normName = finNormPerson(name);
  const codes = nameCodes && nameCodes.get(normName);
  // Código só separa homônimos quando o mesmo nome aparece com mais de
  // um código; fora isso, nome casa presença sem código com adiantamento
  // vinculado pelo código, sem partir a mesma pessoa em dois dropdowns.
  const identity = codes && codes.size > 1 && code ? `cod:${code}` : `nome:${normName}`;
  return {
    key: `${entry.categoria}:${identity}`,
    name,
    funcao: entry.funcao || (worker && (worker.funcao || worker.cargo)) || '',
    code: code || (worker && worker.cod) || ''
  };
}

function finPeopleCount(entries) {
  const nameCodes = finPersonNameCodes(entries);
  return new Set((entries || [])
    .filter(e => FIN_PERSON_CATEGORIES.includes(e.categoria))
    .map(e => finPersonIdentity(e, nameCodes).key)).size;
}

function finGroupCountLabel(unit) {
  const lancamentos = finPlural(unit.entries.length, 'lançamento', 'lançamentos');
  if (finState.groupBy !== 'tipo') return lancamentos;
  const people = unit.peopleCount || 0;
  if (unit.rawKey === 'diaristas' || unit.rawKey === 'clt') {
    return `${finPlural(people, 'funcionário', 'funcionários')} · ${lancamentos}`;
  }
  if (unit.rawKey === 'empreiteiro') return `${finPlural(people, 'empreiteiro', 'empreiteiros')} · ${lancamentos}`;
  if (unit.rawKey === 'adiantamento') return `${finPlural(people, 'beneficiário', 'beneficiários')} · ${lancamentos}`;
  return lancamentos;
}

// Medição quitada com compensação: líquido pago + compensado cobre o
// bruto e não falta nada — o selo é QUITADO, não PARCIAL, mesmo com o
// pgtoStatus gravado como Parcial (só exibição; status gravado intacto).
// Compensável apenas esperado, sem caixa pago nem baixa gravada, ainda
// não quitou: continua Pendente até a baixa registrar a compensação.
function finMedicaoQuitada(entry) {
  if (!entry || entry.source !== 'med') return false;
  if (Number(entry.pendente) > 0.005) return false;
  if (!entry.compensacaoGravada && !(Number(entry.jaPago) > 0)) return false;
  const coberto = (Number(entry.jaPago) || 0) + (Number(entry.compensavel) || 0);
  return coberto >= (Number(entry.valor) || 0) - 0.005;
}

function finPresencaQuitadaDiarista(entry) {
  return entry && entry.source === 'pre'
    && !(Number(entry.pendente) > 0.005)
    && (Number(entry.jaPago) || 0) + (Number(entry.abatidoDiaristaPago) || 0)
      >= (Number(entry.valor) || 0) - 0.005;
}

function finStatusExibicao(entry) {
  if (finMedicaoQuitada(entry) && Number(entry.compensavel) > 0) return 'Quitado';
  if (finMedicaoQuitada(entry)) return 'Pago';
  if (finPresencaQuitadaDiarista(entry)) return 'Pago';
  // Presença coberta só por lançamento ainda pendente: o valor está
  // reservado, nenhum dinheiro saiu — segue Pendente, não Parcial
  // (print 24/12/2026: "Pago R$ 0,00 · abatido R$ 70,00" PARCIAL).
  // Parcial só com dinheiro entregue: baixa na presença ou abatido pago.
  if (entry && entry.source === 'pre' && Number(entry.abatidoDiarista) > 0) {
    const entregue = (Number(entry.jaPago) || 0)
      + (Number(entry.abatidoDiaristaPago) || 0);
    if (entregue > 0.005) return 'Parcial';
    return entry.status === 'Atrasado' ? 'Atrasado' : 'Pendente';
  }
  return entry.status;
}

// Adiantamento já pago e ainda a compensar dentro do recorte exibido
// (saldo a receber de contrato fechado sai: não compensa próxima medição).
function finAdiantamentoPendenteRecorte(entries) {
  return (entries || []).reduce((a, e) => a
    + Math.max(0, (Number(e.adiantamentoACompensar) || 0)
      - (Number(e.adiantamentoSaldoReceber) || 0)), 0);
}

function finDerivedStatus(entries) {
  if (!entries.length) return 'Pendente';
  if (entries.every(e => e.status === 'Pago')) return 'Pago';
  if (entries.every(e => !(Number(e.pendente) > 0.005))
    && entries.some(e => e.jaPago > 0 || Number(e.abatidoDiaristaPago) > 0
      || Number(e.compensado) > 0)
    && !entries.some(e => Number(e.abatidoDiaristaPendente) > 0.005)) return 'Pago';
  if (entries.some(e => e.jaPago > 0 || Number(e.abatidoDiaristaPago) > 0
    || (e.source === 'med' && Number(e.compensado) > 0))) return 'Parcial';
  if (entries.some(e => e.status === 'Atrasado')) return 'Atrasado';
  return 'Pendente';
}

function finStatusMatches(entry, status) {
  if (!status) return true;
  if (status === 'pago') return entry.status === 'Pago' || finMedicaoQuitada(entry) || finPresencaQuitadaDiarista(entry);
  if (status === 'a-pagar') return entry.status !== 'Pago' && entry.pendente > 0;
  if (status === 'parcial') return ((entry.status === 'Parcial'
      && (Number(entry.jaPago) > 0.005 || Number(entry.compensado) > 0.005))
    || Number(entry.abatidoDiaristaPago) > 0.005)
    && !finMedicaoQuitada(entry) && !finPresencaQuitadaDiarista(entry);
  if (status === 'atrasado') return entry.status === 'Atrasado';
  return true;
}

function finBuscaMatches(entry) {
  if (!finState.busca) return true;
  const norm = (v) => String(v || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const hay = [
    entry.data, fmtDate(entry.data), entry.obra, finObraName(entry.obra),
    entry.tipo, entry.desc, entry.benef, entry.forn, entry.destino,
    finCategoryMeta(entry.categoria).label,
    entry.etapa, entry.nf, entry.pgto, entry.obs,
    entry.cltCompetencia, entry.funcao
  ].join(' ');
  return norm(hay).includes(norm(finState.busca));
}

function finValueHtml(entry) {
  const color = entry.valor < 0 ? 'var(--red)' : 'var(--text)';
  let sub = '<span style="color:var(--orange)">A pagar</span>';
  if (finMedicaoQuitada(entry)) {
    sub = '<span style="color:var(--green)">Quitado</span>';
  } else if (entry.status === 'Pago') {
    sub = '<span style="color:var(--green)">Pago</span>';
  } else if (entry.jaPago > 0) {
    sub = `<span style="color:var(--orange)">${fmt(entry.jaPago)} pago · falta ${fmt(entry.pendente)}</span>`;
  }
  if (entry.source === 'pre' && Number(entry.abatidoDiarista) > 0) {
    const abatidoPago = Number(entry.abatidoDiaristaPago) || 0;
    const reservado = Number(entry.abatidoDiaristaPendente) || 0;
    const pago = (Number(entry.jaPago) || 0) + abatidoPago;
    // Abatido ja pago entra no "pago" uma vez so (sem "Pago X - abatido X"
    // duplicado); reservado mantem rotulo proprio, pois o dinheiro nao saiu.
    const partes = [];
    if (pago > 0.005) partes.push(`${fmt(pago)} pago`);
    if (reservado > 0.005) {
      partes.push(`reservado p/ lançamento pendente ${fmt(reservado)}`);
    }
    if (Number(entry.pendente) > 0.005) partes.push(`falta ${fmt(entry.pendente)}`);
    const cor = finPresencaQuitadaDiarista(entry) ? 'var(--green)' : 'var(--orange)';
    sub = `<span style="color:${cor}">${partes.join(' · ')}</span>`;
  }
  // CLT: o destaque é o custo do mês da empresa (o que soma no KPI);
  // líquido é a parte do funcionário e provisão fica fora do caixa —
  // mostrar os três sem somar líquido por cima do custo.
  if (entry.categoria === 'clt' && entry.clt) {
    const c = entry.clt;
    return `<b style="color:${color}">${fmt(entry.valor)}</b> <small class="fin-liquido">custo do mês</small>`
      + `<br><small>líquido ${fmt(c.liquido)} · provisões ${fmt(c.provisoes.total)} fora do caixa</small>`
      + `<br><small>${sub}</small>`;
  }
  // Medição com compensação de adiantamento: o valor em destaque é o
  // líquido (caixa pago/a pagar); o bruto e a parte compensada — gravada
  // na baixa, ou compensável esperada antes dela — vão no detalhe.
  if (entry.source === 'med' && Number(entry.compensavel) > 0) {
    const compensado = Number(entry.compensado) || 0;
    const esperado = Number(entry.compensacaoEsperada) || 0;
    const rotulo = compensado > 0 && esperado > 0
      ? 'compensado/compensável'
      : entry.compensacaoGravada ? 'compensado' : 'compensável';
    if (!finMedicaoQuitada(entry)) {
      const partes = [`${fmt(entry.jaPago)} caixa`];
      if (compensado > 0) partes.push(`${fmt(compensado)} compensado`);
      if (esperado > 0) partes.push(`${fmt(esperado)} compensável`);
      if (Number(entry.pendente) > 0.005) partes.push(`falta ${fmt(entry.pendente)}`);
      sub = `<span style="color:var(--orange)">${partes.join(' · ')}</span>`;
    }
    return `<b style="color:${color}">${fmt(entry.liquido)}</b> <small class="fin-liquido">líquido</small>`
      + `<br><small>bruto ${fmt(entry.valor)} − ${rotulo} ${fmt(entry.compensavel)}</small>`
      + `<br><small>${sub}</small>`;
  }
  return `<b style="color:${color}">${fmt(entry.valor)}</b><br><small>${sub}</small>`;
}

// Selo do adiantamento: a compensar enquanto o pendente dele não é
// compensado nas medições, compensado (total ou parcial) depois.
// Adiantamento ainda não pago não tem selo: é obrigação a pagar, e só
// vira compensável depois de pago. Contrato executado por completo (ou
// obra concluída): a parte não compensada é saldo a receber do
// empreiteiro — caixa antecipado a recuperar, não custo nem receita;
// se uma medição nova surgir, ela compensa este saldo no pagamento parcial ou na baixa.
function finAdiantamentoSeloHtml(entry) {
  if (entry.pagamentoDiarista) {
    const abatidoPago = Number(entry.abatidoDiaristaPago) || 0;
    const reservado = Number(entry.abatidoDiaristaPendente) || 0;
    const excedente = Number(entry.excedenteDiarista) || 0;
    const partes = [];
    if (abatidoPago > 0.005) partes.push(`Abatido do saldo ${fmt(abatidoPago)}`);
    if (reservado > 0.005) {
      partes.push(`Reservado p/ lançamento pendente ${fmt(reservado)}`);
    }
    if (excedente > 0.005) {
      partes.push(partes.length
        ? `excedente ${fmt(excedente)}`
        : `A abater das próximas diárias ${fmt(excedente)}`);
    }
    const cor = reservado > 0.005 || excedente > 0.005
      ? (abatidoPago > 0.005 ? 'badge-yellow' : 'badge-orange')
      : 'badge-green';
    const titulo = reservado > 0.005
      ? 'Valor reservado para este lançamento ainda pendente: abate as diárias em aberto para não contar duas vezes, mas o dinheiro ainda não saiu'
      : 'Valor abatido das diárias em aberto do trabalhador; o excedente abate as próximas';
    return `<span class="badge ${cor} fin-tag fin-selo-compensacao" title="${titulo}">${partes.join(' · ')}</span>`;
  }
  if (entry.categoria !== 'adiantamento' || !entry.adiantamentoEstado) return '';
  const saldoReceber = Number(entry.adiantamentoSaldoReceber) || 0;
  if (entry.adiantamentoEstado === 'compensado') {
    return `<span class="badge badge-green fin-tag fin-selo-compensacao" title="Adiantamento já compensado nas medições baixadas">Compensado ${fmt(entry.adiantamentoCompensado)}</span>`;
  }
  if (entry.adiantamentoEstado === 'parcial') {
    const resto = saldoReceber > 0
      ? `saldo a receber ${fmt(saldoReceber)}`
      : `a compensar ${fmt(entry.adiantamentoACompensar)}`;
    const titulo = saldoReceber > 0
      ? 'Parte do adiantamento já compensada nas medições; o contrato está executado por completo e o resto é saldo a receber do empreiteiro'
      : 'Parte do adiantamento já compensada nas medições; o resto compensa nos próximos pagamentos parciais ou baixas';
    return `<span class="badge badge-yellow fin-tag fin-selo-compensacao" title="${titulo}">Parcialmente compensado</span>`
      + `<small class="fin-compensacao-detalhe">compensado ${fmt(entry.adiantamentoCompensado)} · ${resto}</small>`;
  }
  if (saldoReceber > 0) {
    return `<span class="badge badge-red fin-tag fin-selo-compensacao" title="Contrato executado por completo com adiantamento ainda não compensado: saldo a receber do empreiteiro. Se uma medição nova surgir, ela compensa este saldo no pagamento parcial ou na baixa">Saldo a receber ${fmt(saldoReceber)}</span>`;
  }
  return `<span class="badge badge-orange fin-tag fin-selo-compensacao" title="Adiantamento pago ainda não compensado; compensa no pagamento parcial ou na baixa das próximas medições aprovadas">A compensar ${fmt(entry.adiantamentoACompensar)}</span>`;
}

function renderFinKpis(summary) {
  const el = document.getElementById('fin-kpis');
  if (!el) return;

  const card = (label, value, extraClass, active, onclick, sub) => `
    <div class="ux-kpi fin-kpi ${extraClass || ''} ${active ? 'active' : ''}" onclick="${onclick}" role="button" tabindex="0">
      <div class="ux-kpi-label">${label}</div>
      <div class="ux-kpi-val">${value}</div>
      <small>${sub || ''}</small>
    </div>`;

  const isCustom = document.getElementById('fin-view-type')?.value === 'custom';
  const totalLabel = isCustom ? 'Total do período' : 'Total do mês';
  let html = card(totalLabel, fmt(summary.kpis.total), '', finState.categoria === 'todos' && !finState.status, 'clearFinFilters()', `${finState.periodLabel} · ${summary.kpis.count} lançamentos`);
  html += card('Pago', fmt(summary.kpis.pago), 'fin-kpi-success', finState.status === 'pago', "setFinStatus('pago')", 'Baixas confirmadas');
  const adiantadoACompensar = finAdiantamentoPendenteRecorte(summary.all);
  html += card('A pagar', fmt(summary.kpis.aPagar), 'fin-kpi-danger', finState.status === 'a-pagar', "setFinStatus('a-pagar')",
    adiantadoACompensar > 0.005
      ? `Saldo em aberto · Já adiantado, a compensar na próxima medição: ${fmt(adiantadoACompensar)}`
      : 'Saldo em aberto');

  FIN_TAB_CATEGORIES.forEach(key => {
    const cat = summary.byCategory[key];
    if (!cat) return;
    if (key === 'adiantamento') {
      if (!cat.count) return;
      // Valor de face adiantado no período (caixa pago + a pagar); o
      // custo dele é zero por desenho, então o card explica que não é
      // custo e quanto ainda resta a compensar no recorte.
      html += card(`<span class="material-symbols-outlined md-18" style="vertical-align:middle;">${cat.icon}</span>${cat.label}`,
        fmt(cat.pago + cat.aPagar), '', finState.categoria === key, `setFinCategory('${key}')`,
        `${cat.count} lançamentos · caixa antecipado, não é custo · ${fmt(adiantadoACompensar)} a compensar`);
      return;
    }
    if (key === 'clt') {
      // Total do card é custo do mês; líquido/provisões são leitura do
      // detalhe (provisão não é caixa e não soma no KPI).
      const linhasCLT = (summary.all || []).filter(e => e.categoria === 'clt' && e.clt);
      const liquido = linhasCLT.reduce((acc, e) => acc + (Number(e.clt.liquido) || 0), 0);
      const provisoes = linhasCLT.reduce((acc, e) => acc + (Number(e.clt.provisoes.total) || 0), 0);
      html += card(`<span class="material-symbols-outlined md-18" style="vertical-align:middle;">${cat.icon}</span>${cat.label}`, fmt(cat.total), '', finState.categoria === key, `setFinCategory('${key}')`,
        linhasCLT.length
          ? `${cat.count} lançamento(s) · líquido ${fmt(liquido)} · provisões ${fmt(provisoes)} fora do caixa · ${fmt(cat.aPagar)} a pagar`
          : `${cat.count} lançamentos · ${fmt(cat.aPagar)} a pagar`);
      return;
    }
    // A aba Empreiteiros também mostra os adiantamentos (grupo próprio):
    // contagem e a pagar do card acompanham o que a aba exibe.
    const adiant = key === 'empreiteiro' ? summary.byCategory.adiantamento : null;
    const count = cat.count + (adiant ? adiant.count : 0);
    const aPagar = cat.aPagar + (adiant ? adiant.aPagar : 0);
    html += card(`<span class="material-symbols-outlined md-18" style="vertical-align:middle;">${cat.icon}</span>${cat.label}`, fmt(cat.total), '', finState.categoria === key, `setFinCategory('${key}')`, `${count} lançamentos · ${fmt(aPagar)} a pagar`);
  });

  const outros = summary.byCategory.outros;
  if (outros && outros.count > 0) {
    html += card(`<span class="material-symbols-outlined md-18" style="vertical-align:middle;">${outros.icon}</span>${outros.label}`, fmt(outros.total), '', finState.categoria === 'outros', "setFinCategory('outros')", `${outros.count} lançamentos · ${fmt(outros.aPagar)} a pagar`);
  }

  el.innerHTML = html;
}

function renderFinTabs(summary) {
  const el = document.getElementById('fin-tabs');
  if (!el) return;

  const tabs = [{ key: 'todos', label: 'Todos', icon: 'list_alt', count: summary.all.length }];
  FIN_TAB_CATEGORIES.forEach(key => {
    const cat = summary.byCategory[key];
    if (!cat) return;
    if (key === 'adiantamento' && !cat.count) return;
    const adiant = key === 'empreiteiro' ? summary.byCategory.adiantamento : null;
    tabs.push({
      key, label: cat.label, icon: cat.icon,
      count: cat.count + (adiant ? adiant.count : 0)
    });
  });
  if (summary.byCategory.outros && summary.byCategory.outros.count > 0) {
    tabs.push({ key: 'outros', label: summary.byCategory.outros.label, icon: summary.byCategory.outros.icon, count: summary.byCategory.outros.count });
  }

  el.innerHTML = tabs.map(t => `
    <button type="button" class="fin-tab ${finState.categoria === t.key ? 'active' : ''}" onclick="setFinCategory('${t.key}')" title="${t.count} lançamento(s)" aria-label="${t.label}: ${t.count} lançamento(s)">
      <span class="material-symbols-outlined md-18" style="vertical-align:middle;">${t.icon}</span>${t.label}<span class="count">${t.count}</span>
    </button>`).join('');
}

function finSelectedEntries() {
  const map = finEntriesMap();
  return [...finState.selected].map(k => map.get(k)).filter(Boolean);
}

function renderFinBulkBar() {
  const bar = document.getElementById('fin-bulk-bar');
  if (!bar) return;

  const entries = finSelectedEntries();
  if (!entries.length) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }

  const pendentes = entries.filter(e => e.status !== 'Pago' && e.pendente > 0);
  const pendentesPix = pendentes.filter(e => e.source !== 'clt');
  // Total é custo (adiantamento fora); o caixa a pagar vai ao lado.
  const total = entries.reduce((a, e) => a + (Number(e.custo != null ? e.custo : e.valor) || 0), 0);
  const totalPendente = pendentes.reduce((a, e) => a + (Number(e.pendente) || 0), 0);

  bar.style.display = 'flex';
  bar.innerHTML = `
    <b>${entries.length} selecionado(s)</b>
    <span>Total: ${fmt(total)}</span>
    <span class="fin-bulk-total">A pagar: ${fmt(totalPendente)}</span>
    <div style="flex:1"></div>
    <button class="btn btn-secondary btn-sm" onclick="bulkMarcarPago()" ${pendentes.length ? '' : 'disabled'}><span class="material-symbols-outlined md-16">check_circle</span> Marcar como pago</button>
    <button class="btn btn-primary btn-sm" data-feature="pix.folha" onclick="bulkPagarPix()" ${pendentesPix.length ? '' : 'disabled'}><span class="material-symbols-outlined md-16">payments</span> Pagar por PIX (${pendentesPix.length})</button>
    <button class="btn btn-secondary btn-sm" onclick="clearFinSelection()">Limpar</button>
  `;
}

function finEntryActions(entry) {
  const source = entry.source;
  const idx = entry.idx;
  const key = finKey(entry);
  let items = '';
  const editMap = {
    fin: `editFinanceiro(${idx})`,
    pre: `editPresenca(${idx})`,
    med: `editMedicao(${idx})`,
    alm: `editAlmoco(${idx})`
  };
  if (editMap[source]) items += `<button onclick="${editMap[source]}"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">edit</span>Editar</button>`;

  if (entry.status !== 'Pago' && entry.pendente > 0) {
    // CLT calculado não paga por Pix: o valor da linha é o custo do mês
    // (líquido + guias + benefícios), não o líquido do funcionário.
    if (source !== 'clt') {
      items += `<button data-feature="pix.folha" onclick="initiatePixPayment('${source}', ${idx})"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">payments</span>Pagar via PIX</button>`;
    }
    items += `<button onclick="markFinEntryPaid('${key}')"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">check_circle</span>Marcar como pago</button>`;
  }
  if (source === 'clt') {
    items += `<button onclick="toggleFinDetail('${key}')"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">receipt_long</span>Ver fechamento</button>`;
  } else {
    items += `<button class="danger" onclick="deleteFinEntry('${source}', ${idx})"><span class="material-symbols-outlined md-16" style="vertical-align:middle;">delete</span> Excluir</button>`;
  }

  return `<details class="fin-actions" onclick="event.stopPropagation()">
    <summary title="Ações" aria-label="Ações">⋯</summary>
    <div class="fin-actions-menu">${items || '<button disabled>Sem ações</button>'}</div>
  </details>`;
}

function finCltDetailRow(entry) {
  const c = entry.clt;
  const linha = (rotulo, valor) => `<div>${rotulo}<b>${fmt(valor)}</b></div>`;
  return `<tr class="fin-detail-row">
    <td colspan="7">
      <div class="fin-detail-grid">
        ${linha('Salário base', c.salarioBase)}
        ${c.diasProRata ? linha(`Salário do mês (${c.diasProRata}/30 admissão)`, c.salarioMes) : ''}
        ${c.divisor ? linha(`Jornada ${String(c.jornadaSemanal).replace('.', ',')}h/semana · divisor ${c.divisor}`, c.valorHora) : ''}
        ${c.extraValor ? linha(`Hora extra (${c.horasExtra50}h 50% + ${c.horasExtra100}h 100%)`, c.extraValor) : ''}
        ${c.descontoFalta ? linha(`Desconto falta (${c.faltas} falta(s)${c.meiosPeriodos ? ` + ${c.meiosPeriodos} meio período` : ''})`, -c.descontoFalta) : ''}
        ${linha('Remuneração', c.remuneracao)}
        ${linha(`INSS funcionário (tabela ${c.inssTabelaAno})`, -c.inss)}
        ${c.vtDesconto ? linha('Desconto vale-transporte (até 6%)', -c.vtDesconto) : ''}
        ${linha('Líquido do funcionário', c.liquido)}
        ${linha('FGTS 8%', c.fgts)}
        ${linha(`Encargos patronais ${String(c.patronalPct).replace('.', ',')}%`, c.patronal)}
        ${c.vt ? linha('Vale-transporte', c.vt) : ''}
        ${c.va ? linha('Vale-alimentação', c.va) : ''}
        ${linha('Custo da empresa no mês', c.custoMes)}
        ${linha('Provisão férias + 1/3 (mês)', c.provisoes.ferias)}
        ${linha('Provisão 13º (mês)', c.provisoes.decimoTerceiro)}
        ${linha('Custo com provisões', c.custoComProvisoes)}
      </div>
      ${c.jornadaAcimaDoTeto ? `<small style="color:var(--red)">⚠ Jornada cadastrada de ${String(c.jornadaSemanal).replace('.', ',')}h acima do teto legal de ${c.tetoSemanal}h (escala 5x2): a hora extra foi calculada pelo divisor ${c.divisor}. Ajuste a jornada no cadastro do trabalhador.</small><br>` : ''}
      <small style="color:var(--text3)">Provisões são custo acumulado fora do caixa: não somam no total do mês nem no a pagar. Quando férias/13º forem pagos, entram como lançamento CLT naquele mês.</small>
    </td>
  </tr>`;
}

function finDetailRow(entry) {
  if (entry.clt) return finCltDetailRow(entry);
  const diff = entry.valor - entry.prev;
  const diffColor = diff > 0 ? 'var(--red)' : diff < 0 ? 'var(--green)' : 'var(--text)';
  return `<tr class="fin-detail-row">
    <td colspan="7">
      <div class="fin-detail-grid">
        <div>Etapa<b>${finText(entry.etapa)}</b></div>
        <div>Valor previsto<b>${fmt(entry.prev)}</b></div>
        <div>Forma pgto<b>${finText(entry.pgto)}</b></div>
        <div>NF / Comprovante<b>${finText(entry.nf)}</b></div>
        <div>Observações<b>${finText(entry.obs)}</b></div>
        ${entry.hasPrev ? `<div>Diferença<b style="color:${diffColor}">${fmt(diff)}</b></div>` : ''}
      </div>
    </td>
  </tr>`;
}

function finEntryRow(entry, options = {}) {
  const key = finKey(entry);
  const checked = finState.selected.has(key) ? 'checked' : '';
  const expanded = finState.expanded.has(key);
  const detailToggle = (entry.manual || entry.clt)
    ? `<button class="fin-group-toggle" onclick="toggleFinDetail('${key}')" title="Ver detalhes">${expanded ? '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">expand_more</span>' : '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">chevron_right</span>'}</button>`
    : '';
  const childClass = (options.child ? 'fin-child-row' : 'fin-row')
    + (options.depth ? ` fin-depth-${options.depth}` : '');
  const checkClass = options.depth >= 3 ? 'fin-check fin-check-linha'
    : options.depth === 2 ? 'fin-check fin-check-filho' : 'fin-check';
  const catBadge = finCategoryBadgeClass(entry.categoria);
  const autoTag = entry.auto ? '<span class="badge badge-gray fin-tag">Automático</span>' : '';

  // Dentro da pessoa nao ha coluna Beneficiario vazia: a descricao ocupa
  // as duas colunas e o nome/funcao ficam so no cabecalho da pessoa.
  let html = `<tr class="${childClass}">
    <td data-label="Data" class="fin-data-cell">
      <input type="checkbox" class="${checkClass}" ${checked} onchange="toggleFinSelect('${key}', this.checked)">
      ${detailToggle}${fmtDate(entry.data)}
    </td>
    <td data-label="Obra">${finText(finObraName(entry.obra))}</td>
    <td data-label="Descrição"${options.hideBenef ? ' colspan="2"' : ''}>
      <span class="badge ${catBadge} fin-tag">${finText(entry.tipo)}</span>
      ${finDescricaoHtml(entry, options.hideBenef)}${autoTag}${finAdiantamentoSeloHtml(entry)}
    </td>
    ${options.hideBenef ? '' : `<td data-label="Beneficiário">${finText(entry.benef)}</td>`}
    <td data-label="Valor" style="text-align:right">${finValueHtml(entry)}</td>
    <td data-label="Status">${statusBadge(finStatusExibicao(entry))}</td>
    <td data-label="Ações" style="text-align:center">${finEntryActions(entry)}</td>
  </tr>`;

  if ((entry.manual || entry.clt) && expanded) html += finDetailRow(entry);
  return html;
}

function finLaborGroupHtml(unit, unitIndex, options = {}) {
  const expanded = finState.expanded.has(unit.key);
  const allSelected = unit.entries.every(e => finState.selected.has(finKey(e)));
  const obras = [...new Set(unit.entries.map(e => finObraName(e.obra)))].join(', ');
  const pseudoEntry = {
    source: 'pre',
    valor: unit.valor, jaPago: unit.jaPago, pendente: unit.pendente,
    abatidoDiarista: unit.abatidoDiarista || 0,
    abatidoDiaristaPago: unit.abatidoDiaristaPago || 0,
    abatidoDiaristaPendente: unit.abatidoDiaristaPendente || 0,
    status: finDerivedStatus(unit.entries)
  };

  // Rotulo pelo periodo real das diarias ("21-23/12 - 3 diarias"); a
  // semana do mes fica so como apoio, pois sozinha nao diz nada.
  const periodo = finPeriodoLabel(unit.entries);
  let html = `<tr class="fin-row fin-labor-row fin-depth-2">
    <td data-label="Data" class="fin-data-cell">
      <input type="checkbox" class="fin-check fin-check-filho" ${allSelected ? 'checked' : ''} onchange="toggleFinGroupSelection(${unitIndex}, this.checked)">
      <button class="fin-group-toggle" onclick="toggleFinLabor(${unitIndex})" title="Expandir diárias">${expanded ? '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">expand_more</span>' : '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">chevron_right</span>'}</button>
      ${periodo}
    </td>
    <td data-label="Obra">${finText(obras)}</td>
    <td data-label="Descrição"${options.hideBenef ? ' colspan="2"' : ''}>
      <span class="badge badge-blue fin-tag">Diária</span>
      <b>${periodo}</b>
      <small class="fin-labor-detail">· ${finPlural(unit.entries.length, 'diária', 'diárias')} · ${finText(unit.week)}</small>
    </td>
    ${options.hideBenef ? '' : `<td data-label="Beneficiário">${finText(unit.benef)}</td>`}
    <td data-label="Valor" style="text-align:right">${finValueHtml(pseudoEntry)}</td>
    <td data-label="Status">${statusBadge(pseudoEntry.status)}</td>
    <td data-label="Ações" style="text-align:center">
      <details class="fin-actions" onclick="event.stopPropagation()">
        <summary title="Ações" aria-label="Ações">⋯</summary>
        <div class="fin-actions-menu">
          <button onclick="toggleFinLabor(${unitIndex})">${expanded ? '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">expand_less</span> Recolher' : '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">expand_more</span> Ver'} diárias</button>
          ${unit.pendente > 0 ? `<button onclick="markFinUnitPaid(${unitIndex})"><span class="material-symbols-outlined md-16" style="vertical-align:middle;">check_circle</span> Marcar grupo como pago</button>` : ''}
        </div>
      </details>
    </td>
  </tr>`;

  if (expanded) {
    html += unit.entries.map(e => finEntryRow(e, { child: true, depth: 3, hideBenef: options.hideBenef })).join('');
  }
  return html;
}

function finPersonHeaderHtml(unit, unitIndex) {
  const allSelected = unit.entries.every(e => finState.selected.has(finKey(e)));
  const obras = [...new Set(unit.entries.map(e => finObraName(e.obra)))].join(', ');
  const diarias = unit.entries.filter(e => e.source === 'pre').length;
  const detalhe = [
    unit.funcao,
    finState.groupBy === 'obra' ? finCategoryMeta(unit.category).label : '',
    finPlural(unit.entries.length, 'lançamento', 'lançamentos'),
    diarias ? finPlural(diarias, 'diária', 'diárias') : ''
  ].filter(Boolean).join(' · ');
  // Progresso da pessoa: pago + reservado contra o total. Reservado e o
  // abatido/compensavel de lancamento ainda pendente (dinheiro nao saiu);
  // o resto do coberto (total - a pagar) e pago de verdade.
  // So o lado da presenca/medicao: a linha manual espelha o mesmo
  // abatido e somar os dois duplicaria o reservado.
  const reservado = unit.entries.reduce((a, e) => a
    + (e.source === 'pre' ? (Number(e.abatidoDiaristaPendente) || 0) : 0)
    + (e.source === 'med' ? (Number(e.compensacaoEsperada) || 0) : 0), 0);
  const pago = Math.max(0, (unit.total - unit.aPagar) - reservado);
  const compensado = Math.max(0, unit.adiantado - unit.aCompensar - unit.saldoReceber);
  const valor = unit.category === 'adiantamento'
    ? `Adiantado ${fmt(unit.adiantado)}<br><small>${[
        compensado > 0.005 ? `Compensado ${fmt(compensado)}` : '',
        `A compensar ${fmt(unit.aCompensar)}`,
        unit.saldoReceber > 0 ? `Saldo a receber ${fmt(unit.saldoReceber)}` : ''
      ].filter(Boolean).join(' · ')}</small>${finProgressoHtml(compensado, 0, unit.adiantado)}`
    : `Total ${fmt(unit.total)}<br><small>${[
        pago > 0.005 ? `Pago ${fmt(pago)}` : '',
        reservado > 0.005 ? `Reservado ${fmt(reservado)}` : '',
        `A pagar ${fmt(unit.aPagar)}`
      ].filter(Boolean).join(' · ')}</small>${finProgressoHtml(pago, reservado, unit.total)}`;
  return `<tr class="fin-row fin-person-row fin-depth-1">
    <td data-label="Data" class="fin-data-cell">
      <input type="checkbox" class="fin-check fin-check-pessoa" ${allSelected ? 'checked' : ''} onchange="toggleFinGroupSelection(${unitIndex}, this.checked)" aria-label="Selecionar lançamentos de ${finText(unit.name)}">
      <button class="fin-group-toggle" onclick="toggleFinPerson(${unitIndex})" title="${unit.expanded ? 'Recolher' : 'Expandir'} lançamentos de ${finText(unit.name)}" aria-expanded="${unit.expanded}">${unit.expanded ? '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">expand_more</span>' : '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">chevron_right</span>'}</button>
      ${finPeriodoLabel(unit.entries)}
    </td>
    <td data-label="Obra">${finText(obras)}</td>
    <td data-label="Descrição" colspan="2">
      <b>${finText(unit.name)}</b>
      <small class="fin-person-detail">${finText(detalhe)}</small>
    </td>
    <td data-label="Valor" style="text-align:right"><b>${valor}</b></td>
    <td data-label="Status">${statusBadge(finDerivedStatus(unit.entries))}</td>
    <td data-label="Ações" style="text-align:center">
      ${unit.aPagar > 0 ? `<button class="btn btn-secondary btn-sm fin-pay-btn" onclick="markFinUnitPaid(${unitIndex})" title="Marcar lançamentos pendentes de ${finText(unit.name)} como pagos"><span class="material-symbols-outlined md-16" style="vertical-align:middle;">check_circle</span> Marcar pago</button>` : ''}
      <details class="fin-actions" onclick="event.stopPropagation()">
        <summary title="Ações" aria-label="Ações">⋯</summary>
        <div class="fin-actions-menu">
          <button onclick="toggleFinPerson(${unitIndex})">${unit.expanded ? '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">expand_less</span> Recolher' : '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">expand_more</span> Ver'} lançamentos</button>
          ${unit.aPagar > 0 ? `<button onclick="markFinUnitPaid(${unitIndex})"><span class="material-symbols-outlined md-16" style="vertical-align:middle;">check_circle</span> Marcar funcionário como pago</button>` : ''}
        </div>
      </details>
    </td>
  </tr>`;
}

function finGroupHeaderHtml(unit, unitIndex) {
  const collapsed = finState.collapsedGroups.has(unit.groupKey);
  const allSelected = unit.entries.every(e => finState.selected.has(finKey(e)));
  return `<tr class="fin-group-row">
    <td colspan="7">
      <div class="fin-group-label">
        <input type="checkbox" class="fin-check fin-check-grupo" ${allSelected ? 'checked' : ''} onchange="toggleFinGroupSelection(${unitIndex}, this.checked)" aria-label="Selecionar grupo">
        <button class="fin-group-toggle" onclick="toggleFinGroupCollapse(${unitIndex})" title="Recolher/expandir grupo">${collapsed ? '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">chevron_right</span>' : '<span class="material-symbols-outlined md-16" style="vertical-align:middle;">expand_more</span>'}</button>
        <span>${unit.label}</span>
        <span class="badge badge-gray fin-group-count">${finGroupCountLabel(unit)}</span>
        <span class="fin-group-total">${unit.groupKey === 'tipo:adiantamento'
          ? `Adiantado ${fmt(unit.adiantado)} · A compensar ${fmt(unit.aCompensar)}${unit.saldoReceber > 0 ? ` · Saldo a receber ${fmt(unit.saldoReceber)}` : ''}`
          : `Total ${fmt(unit.total)} · A pagar ${fmt(unit.aPagar)}`}</span>
      </div>
    </td>
  </tr>`;
}

function finBuildUnits(entries) {
  const groups = new Map();
  entries.forEach(e => {
    const rawKey = finState.groupBy === 'obra' ? (e.obra || 'Geral') : e.categoria;
    if (!groups.has(rawKey)) groups.set(rawKey, []);
    groups.get(rawKey).push(e);
  });

  let keys = [...groups.keys()];
  if (finState.groupBy === 'tipo') {
    keys.sort((a, b) => {
      const order = [...FIN_MAIN_CATEGORIES, 'adiantamento', 'outros'];
      return order.indexOf(a) - order.indexOf(b);
    });
  } else {
    keys.sort((a, b) => finObraName(a).localeCompare(finObraName(b)));
  }

  const units = [];
  keys.forEach(rawKey => {
    const groupEntries = groups.get(rawKey);
    const groupKey = `${finState.groupBy}:${rawKey}`;
    units.push({
      kind: 'group',
      groupKey,
      rawKey,
      label: finState.groupBy === 'obra'
        ? `<span class="material-symbols-outlined md-16" style="vertical-align:middle;">construction</span> ${finText(finObraName(rawKey))}`
        : `<span class="material-symbols-outlined md-16" style="vertical-align:middle;">${finCategoryMeta(rawKey).icon}</span> ${finCategoryMeta(rawKey).label}`,
      entries: groupEntries,
      peopleCount: finPeopleCount(groupEntries),
      // Total do grupo é custo; o grupo Adiantamentos (custo zero por
      // desenho) mostra no cabeçalho o adiantado e o que resta a compensar.
      total: groupEntries.reduce((a, e) => a + (Number(e.custo != null ? e.custo : e.valor) || 0), 0),
      aPagar: groupEntries.reduce((a, e) => a + (Number(e.pendente) || 0), 0),
      adiantado: groupEntries.reduce((a, e) => a + (e.categoria === 'adiantamento' ? (Number(e.valor) || 0) : 0), 0),
      // Saldo a receber (contrato fechado) sai do "a compensar" do grupo
      // e aparece ao lado, sem duplicar o mesmo valor nos dois rótulos.
      aCompensar: groupEntries.reduce((a, e) => a
        + Math.max(0, (Number(e.adiantamentoACompensar) || 0)
          - (Number(e.adiantamentoSaldoReceber) || 0)), 0),
      saldoReceber: groupEntries.reduce((a, e) => a + (Number(e.adiantamentoSaldoReceber) || 0), 0)
    });

    if (finState.collapsedGroups.has(groupKey)) return;

    // Pessoa é o dropdown dentro da categoria: diárias, adiantamentos e
    // demais lançamentos do mesmo funcionário ficam juntos, sem repetir
    // o nome em cada linha. Categorias sem pessoa seguem linha a linha.
    const nameCodes = finPersonNameCodes(groupEntries);
    const sequence = [];
    const people = new Map();
    groupEntries.forEach(e => {
      if (!FIN_PERSON_CATEGORIES.includes(e.categoria)) {
        sequence.push({ kind: 'row', key: finKey(e), entry: e });
        return;
      }
      const identity = finPersonIdentity(e, nameCodes);
      const personKey = `person:${groupKey}:${identity.key}`;
      if (!people.has(personKey)) {
        const person = {
          kind: 'person',
          key: personKey,
          category: e.categoria,
          name: identity.name,
          funcao: identity.funcao,
          entries: [],
          latestDate: e.data || ''
        };
        people.set(personKey, person);
        sequence.push(person);
      }
      const person = people.get(personKey);
      person.entries.push(e);
      if (!person.funcao && identity.funcao) person.funcao = identity.funcao;
      if (String(e.data || '') > String(person.latestDate || '')) person.latestDate = e.data;
    });

    const personCount = people.size;
    sequence.forEach(unit => {
      if (unit.kind !== 'person') {
        units.push(unit);
        return;
      }
      unit.total = unit.entries.reduce((a, e) => a + (Number(e.custo != null ? e.custo : e.valor) || 0), 0);
      unit.aPagar = unit.entries.reduce((a, e) => a + (Number(e.pendente) || 0), 0);
      unit.adiantado = unit.entries.reduce((a, e) => a + (e.categoria === 'adiantamento' ? (Number(e.valor) || 0) : 0), 0);
      unit.aCompensar = unit.entries.reduce((a, e) => a
        + Math.max(0, (Number(e.adiantamentoACompensar) || 0)
          - (Number(e.adiantamentoSaldoReceber) || 0)), 0);
      unit.saldoReceber = unit.entries.reduce((a, e) => a + (Number(e.adiantamentoSaldoReceber) || 0), 0);
      // Com vários funcionários, a lista abre como índice de pessoas;
      // busca/status abrem quem casou, e funcionário único não exige
      // um clique extra para ver o único lançamento do grupo.
      unit.expanded = finState.expandedPeople.has(unit.key)
        || (!finState.collapsedPeople.has(unit.key)
          && (personCount === 1 || Boolean(finState.busca) || Boolean(finState.status)));
      units.push(unit);
      if (!unit.expanded) return;

      const childUnits = [];
      const laborGroups = new Map();
      unit.entries.forEach(e => {
        if (e.categoria === 'diaristas' && e.source === 'pre') {
          const wk = finWeekLabel(e.data);
          const k = `${unit.key}|${wk}`;
          if (!laborGroups.has(k)) {
            const labor = {
              kind: 'labor',
              key: `labor:${k}`,
              benef: unit.name,
              week: wk,
              entries: [],
              valor: 0,
              jaPago: 0,
              pendente: 0,
              abatidoDiarista: 0,
              abatidoDiaristaPago: 0,
              abatidoDiaristaPendente: 0,
              latestDate: e.data || ''
            };
            laborGroups.set(k, labor);
            childUnits.push(labor);
          }
          const labor = laborGroups.get(k);
          labor.entries.push(e);
          labor.valor += Number(e.valor) || 0;
          labor.jaPago += Number(e.jaPago) || 0;
          labor.pendente += Number(e.pendente) || 0;
          labor.abatidoDiarista += Number(e.abatidoDiarista) || 0;
          labor.abatidoDiaristaPago += Number(e.abatidoDiaristaPago) || 0;
          labor.abatidoDiaristaPendente += Number(e.abatidoDiaristaPendente) || 0;
          if (String(e.data || '') > String(labor.latestDate || '')) labor.latestDate = e.data;
        } else {
          childUnits.push({
            kind: 'row', key: finKey(e), entry: e,
            hideBenef: true, child: true, latestDate: e.data || ''
          });
        }
      });
      childUnits
        .sort((a, b) => String(b.latestDate || '').localeCompare(String(a.latestDate || '')))
        .forEach(child => units.push(child));
    });
  });
  return units;
}

function renderFinPagination(totalUnits, page, totalPages, start, end) {
  const el = document.getElementById('fin-pagination');
  if (!el) return;
  if (!totalUnits) {
    el.innerHTML = '';
    return;
  }
  el.innerHTML = `
    <span>Exibindo ${start + 1}–${end} de ${totalUnits} linha(s)</span>
    <div class="fin-page-buttons">
      <button class="btn btn-secondary btn-sm" onclick="setFinPage(${page - 1})" ${page <= 1 ? 'disabled' : ''}><span class="material-symbols-outlined md-16" style="vertical-align:middle;">arrow_back_ios</span> Anterior</button>
      <span>Página ${page} de ${totalPages}</span>
      <button class="btn btn-secondary btn-sm" onclick="setFinPage(${page + 1})" ${page >= totalPages ? 'disabled' : ''}>Próxima <span class="material-symbols-outlined md-16" style="vertical-align:middle;">arrow_forward_ios</span></button>
    </div>`;
}

function renderFinTable(summary) {
  const tbody = document.getElementById('fin-tbody');
  if (!tbody) return;
  const tfoot = document.getElementById('fin-tfoot');

  const filtered = (summary.all || []).filter(e => {
    // Empreiteiros é o contrato inteiro: medições (custo) + adiantamentos
    // (caixa antecipado, grupo próprio "Adiantamentos" no agrupamento
    // por tipo, selo a compensar/compensado na linha). Sem isso, buscar
    // o empreiteiro nessa aba escondia o adiantamento dele. O total do
    // filtro continua custo: adiantamento entra com custo zero.
    if (finState.categoria === 'empreiteiro') {
      if (!['empreiteiro', 'adiantamento'].includes(e.categoria)) return false;
    } else if (finState.categoria !== 'todos' && e.categoria !== finState.categoria) return false;
    if (!finStatusMatches(e, finState.status)) return false;
    if (!finBuscaMatches(e)) return false;
    return true;
  });

  filtered.sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')) || String(a.source).localeCompare(String(b.source)) || a.idx - b.idx);

  const units = finBuildUnits(filtered);
  window._finUnits = units;

  const total = filtered.reduce((a, e) => a + (Number(e.custo != null ? e.custo : e.valor) || 0), 0);
  const totalAPagar = filtered.reduce((a, e) => a + (Number(e.pendente) || 0), 0);
  const adiantadoACompensar = finAdiantamentoPendenteRecorte(filtered);

  if (tfoot) {
    tfoot.innerHTML = filtered.length
      ? `<tr style="font-weight:700;background:var(--bg1);border-top:2px solid var(--accent)">
          <td colspan="4" style="text-align:right">Total do filtro (${finPlural(filtered.length, 'lançamento', 'lançamentos')})</td>
          <td style="text-align:right">${fmt(total)}<br><small style="color:var(--orange)">A pagar ${fmt(totalAPagar)}</small>${adiantadoACompensar > 0.005 ? `<br><small class="fin-adiantado-compensar">Já adiantado, a compensar na próxima medição: ${fmt(adiantadoACompensar)}</small>` : ''}</td>
          <td colspan="2"></td>
        </tr>`
      : '';
  }

  if (!units.length) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="7" style="text-align:center;padding:36px;color:var(--text3)">Nenhum lançamento encontrado para os filtros atuais.</td></tr>';
    renderFinPagination(0, 1, 1, 0, 0);
    return;
  }

  const pageSize = finState.pageSize > 0 ? finState.pageSize : units.length;
  const totalPages = Math.max(1, Math.ceil(units.length / pageSize));
  if (finState.page > totalPages) finState.page = totalPages;
  if (finState.page < 1) finState.page = 1;
  const start = (finState.page - 1) * pageSize;
  const end = Math.min(units.length, start + pageSize);

  const indexed = units.map((u, i) => ({ u, i })).slice(start, end);
  tbody.innerHTML = indexed.map(({ u, i }) => {
    if (u.kind === 'group') return finGroupHeaderHtml(u, i);
    if (u.kind === 'person') return finPersonHeaderHtml(u, i);
    if (u.kind === 'labor') return finLaborGroupHtml(u, i, { hideBenef: true });
    return finEntryRow(u.entry, { child: u.child, depth: u.child ? 2 : 0, hideBenef: u.hideBenef });
  }).join('');

  renderFinPagination(units.length, finState.page, totalPages, start, end);
}

function renderFinanceiro() {
  const selMonth = document.getElementById('fin-month');
  const selYear = document.getElementById('fin-year');
  const selView = document.getElementById('fin-view-type');
  if (!selMonth || !selYear || !selView) return;

  if (selYear.options.length === 0) {
    const curY = new Date().getFullYear();
    [curY, curY - 1, curY - 2].forEach(y => {
      const opt = document.createElement('option');
      opt.value = y;
      opt.textContent = y;
      selYear.appendChild(opt);
    });
    selMonth.value = new Date().getMonth() + 1;
    selYear.value = curY;
  }

  const mm = selMonth.value;
  const yy = selYear.value;
  const view = selView.value;
  window.finViewType = view;

  const subtitles = { mes: 'Fluxo Mensal', custom: 'Período Personalizado' };
  const subtitle = document.getElementById('fin-period-subtitle');
  if (subtitle) subtitle.textContent = subtitles[view] || 'Fluxo de Caixa';

  const customIni = document.getElementById('fin-data-ini')?.value;
  const customFim = document.getElementById('fin-data-fim')?.value;

  let options;
  let periodLabel;
  if (view === 'custom' && customIni && customFim) {
    options = { dataInicio: customIni, dataFim: customFim, viewType: 'semanal' };
    periodLabel = `${fmtDate(customIni)} a ${fmtDate(customFim)}`;
  } else {
    const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    options = { ano: yy, mes: mm, viewType: 'semanal' };
    periodLabel = `${monthNames[Number(mm) - 1]}/${yy}`;
  }
  finState.periodLabel = periodLabel;

  const summary = window.summarizeFinanceCosts
    ? window.summarizeFinanceCosts(DB.financeiro, DB.presenca, DB.medicao, DB.almocos, {
      ...options,
      orcamento: DB.orcamento || [], trabalhadores: DB.trabalhadores || [],
      obras: DB.obras || [],
      // Fechamento mensal CLT calculado (custo da empresa, sem rateio).
      incluirCLT: true, config: DB.config || {}
    })
    : { all: [], byCategory: {}, kpis: { total: 0, pago: 0, aPagar: 0, count: 0 } };
  window._finSummary = summary;
  window._allFinRows = summary.all || [];

  // Remove seleções que não existem mais no período
  const validKeys = new Set((summary.all || []).map(finKey));
  [...finState.selected].forEach(k => { if (!validKeys.has(k)) finState.selected.delete(k); });

  if (finState.categoria !== 'todos' && !summary.byCategory[finState.categoria]) {
    finState.categoria = 'todos';
  }
  // Aba que some no período (Adiantamentos/Outros sem lançamento) não
  // pode deixar o filtro preso numa lista vazia sem aba para desfazer.
  if (['adiantamento', 'outros'].includes(finState.categoria)
    && !(summary.byCategory[finState.categoria]
      && summary.byCategory[finState.categoria].count > 0)) {
    finState.categoria = 'todos';
  }

  renderFinKpis(summary);
  renderFinTabs(summary);
  renderFinBulkBar();
  renderFinTable(summary);
  updateFinGroupButtons();

  const statusEl = document.getElementById('fin-status-filter');
  if (statusEl && statusEl.value !== finState.status) statusEl.value = finState.status;
  const buscaEl = document.getElementById('fin-busca');
  if (buscaEl && buscaEl.value !== finState.busca) buscaEl.value = finState.busca;
  const sizeEl = document.getElementById('fin-page-size');
  if (sizeEl) sizeEl.value = String(finState.pageSize);
  if (typeof atualizarBarraFiltrosRecolhiveis === 'function') atualizarBarraFiltrosRecolhiveis('financeiro');
}
window.renderFinanceiro = renderFinanceiro;

function updateFinGroupButtons() {
  const tipo = document.getElementById('fin-group-tipo');
  const obra = document.getElementById('fin-group-obra');
  if (tipo) tipo.classList.toggle('active', finState.groupBy === 'tipo');
  if (obra) obra.classList.toggle('active', finState.groupBy === 'obra');
}

// Filtros
function filterFinanceiro() {
  finState.status = document.getElementById('fin-status-filter')?.value || '';
  finState.busca = document.getElementById('fin-busca')?.value || '';
  finState.page = 1;
  renderFinanceiro();
}
window.filterFinanceiro = filterFinanceiro;

window.setFinCategory = function (key) {
  finState.categoria = finState.categoria === key ? 'todos' : key;
  finState.page = 1;
  renderFinanceiro();
};

window.setFinStatus = function (status) {
  finState.status = finState.status === status ? '' : status;
  finState.page = 1;
  renderFinanceiro();
};

window.clearFinFilters = function () {
  finState.categoria = 'todos';
  finState.status = '';
  finState.page = 1;
  renderFinanceiro();
};

window.setFinGroup = function (groupBy) {
  finState.groupBy = groupBy === 'obra' ? 'obra' : 'tipo';
  finState.page = 1;
  renderFinanceiro();
};

window.setFinPageSize = function (value) {
  finState.pageSize = parseInt(value, 10) || 0;
  finState.page = 1;
  renderFinanceiro();
};

window.setFinPage = function (page) {
  finState.page = Math.max(1, parseInt(page, 10) || 1);
  renderFinanceiro();
};

// Seleção
window.toggleFinSelect = function (key, checked) {
  if (checked) finState.selected.add(key);
  else finState.selected.delete(key);
  renderFinanceiro();
};

window.toggleFinGroupSelection = function (unitIndex, checked) {
  const unit = (window._finUnits || [])[unitIndex];
  if (!unit || !unit.entries) return;
  unit.entries.forEach(e => {
    if (checked) finState.selected.add(finKey(e));
    else finState.selected.delete(finKey(e));
  });
  renderFinanceiro();
};

window.clearFinSelection = function () {
  finState.selected.clear();
  renderFinanceiro();
};

// Expansão
window.toggleFinDetail = function (key) {
  if (finState.expanded.has(key)) finState.expanded.delete(key);
  else finState.expanded.add(key);
  renderFinanceiro();
};

window.toggleFinLabor = function (unitIndex) {
  const unit = (window._finUnits || [])[unitIndex];
  if (!unit) return;
  if (finState.expanded.has(unit.key)) finState.expanded.delete(unit.key);
  else finState.expanded.add(unit.key);
  renderFinanceiro();
};

window.toggleFinPerson = function (unitIndex) {
  const unit = (window._finUnits || [])[unitIndex];
  if (!unit || unit.kind !== 'person') return;
  if (unit.expanded) {
    finState.expandedPeople.delete(unit.key);
    finState.collapsedPeople.add(unit.key);
  } else {
    finState.collapsedPeople.delete(unit.key);
    finState.expandedPeople.add(unit.key);
  }
  renderFinanceiro();
};

window.toggleFinGroupCollapse = function (unitIndex) {
  const unit = (window._finUnits || [])[unitIndex];
  if (!unit || !unit.groupKey) return;
  if (finState.collapsedGroups.has(unit.groupKey)) finState.collapsedGroups.delete(unit.groupKey);
  else finState.collapsedGroups.add(unit.groupKey);
  renderFinanceiro();
};

// Baixas
function finApplyPaid(entry) {
  if (!entry || entry.status === 'Pago' || !(entry.pendente > 0)) return false;
  if (entry.source === 'fin') {
    const f = DB.financeiro[entry.idx];
    if (!f) return false;
    f.status = 'Pago';
    f.valpago = entry.valor;
    return true;
  }
  if (entry.source === 'pre') {
    const p = DB.presenca[entry.idx];
    if (!p) return false;
    p.pgtoStatus = 'Pago';
    p.valpago = entry.valor;
    return true;
  }
  if (entry.source === 'med') {
    const m = DB.medicao[entry.idx];
    if (!m) return false;
    // Baixa da medição compensa o adiantamento pendente do contrato e paga
    // só o líquido (valpago = caixa). Vale para baixa individual, de grupo
    // e em lote, que passam todas por aqui; em lote, cada medição já enxerga
    // a compensação da anterior. Líquido zero quita sem caixa.
    if (typeof window.aplicarCompensacaoMedicao === 'function'
      && window.aplicarCompensacaoMedicao(DB, m, {
        excludeIdx: entry.idx,
        caixaAntes: (m.pgtoStatus === 'Parcial' || m.compensado != null) ? parseMoney(m.valpago) : 0
      })) {
      return true;
    }
    m.pgtoStatus = 'Pago';
    m.valpago = entry.valor;
    return true;
  }
  if (entry.source === 'alm') {
    const a = DB.almocos[entry.idx];
    if (!a) return false;
    a.pgtoStatus = 'Pago';
    a.valpago = entry.valor;
    return true;
  }
  if (entry.source === 'clt') {
    // Baixa do fechamento calculado: grava o lançamento pago do mês com
    // o detalhe congelado. É ele que suprime o calculado na próxima
    // leitura (mesma obrigação, sem dobrar) e que pode ser editado/
    // excluído para desfazer a baixa — aí o calculado volta.
    if (!Array.isArray(DB.financeiro)) DB.financeiro = [];
    const jaBaixado = DB.financeiro.some(f => f && f.cltCompetencia === entry.cltCompetencia
      && String(f.trab || '') === String(entry.trab || ''));
    if (jaBaixado) return false;
    DB.financeiro.push({
      data: entry.data,
      obra: 'Geral',
      etapa: '',
      tipo: 'CLT',
      desc: entry.desc,
      forn: entry.benef,
      trab: entry.trab,
      prev: entry.valor,
      real: entry.valor,
      pgto: '',
      status: 'Pago',
      valpago: entry.valor,
      nf: '',
      obs: `Baixa do fechamento CLT calculado. Líquido do funcionário: ${fmt(entry.clt.liquido)}; custo do mês: ${fmt(entry.clt.custoMes)}.`,
      cltCompetencia: entry.cltCompetencia,
      cltDetalhe: entry.clt
    });
    return true;
  }
  return false;
}

async function finAfterPayment() {
  finState.selected.clear();
  await persistDB();
  renderFinanceiro();
  if (typeof renderDashboard === 'function') renderDashboard();
}

window.markFinEntryPaid = async function (key) {
  const entry = finEntriesMap().get(key);
  if (!finApplyPaid(entry)) { toast('Este lançamento não está pendente.', 'info'); return; }
  await finAfterPayment();
  toast('Lançamento marcado como pago.');
};

window.markFinUnitPaid = async function (unitIndex) {
  const unit = (window._finUnits || [])[unitIndex];
  if (!unit || !unit.entries) return;
  let changed = 0;
  unit.entries.forEach(e => { if (finApplyPaid(e)) changed++; });
  if (!changed) { toast('Nenhum lançamento pendente neste grupo.', 'info'); return; }
  await finAfterPayment();
  toast(`${changed} lançamento(s) marcado(s) como pago.`);
};

window.bulkMarcarPago = async function () {
  const entries = finSelectedEntries().filter(e => e.status !== 'Pago' && e.pendente > 0);
  if (!entries.length) { toast('Nenhum lançamento pendente selecionado.', 'info'); return; }
  let changed = 0;
  entries.forEach(e => { if (finApplyPaid(e)) changed++; });
  await finAfterPayment();
  toast(`${changed} lançamento(s) marcado(s) como pago.`);
};

window.bulkPagarPix = function () {
  if (typeof window.requireFeature === 'function' && !window.requireFeature('pix.folha')) return;
  // CLT fora do Pix em lote: pendente é custo do mês, não o líquido.
  const entries = finSelectedEntries().filter(e => e.status !== 'Pago' && e.pendente > 0 && e.source !== 'clt');
  if (!entries.length) { toast('Nenhum lançamento pendente selecionado.', 'info'); return; }
  window._finPixQueue = entries.map(e => ({ source: e.source, idx: e.idx, amount: e.pendente }));
  openNextFinPix();
};

window.openNextFinPix = function () {
  const queue = window._finPixQueue;
  if (!queue || !queue.length) {
    window._finPixQueue = null;
    finState.selected.clear();
    renderFinanceiro();
    return;
  }
  const item = queue.shift();
  if (typeof initiatePixPayment === 'function') {
    initiatePixPayment(item.source, item.idx, { amount: item.amount, bulk: true });
  }
};

window.cancelFinPixQueue = function () {
  window._finPixQueue = null;
};

window.deleteFinEntry = function (source, idx) {
  const tableMap = { fin: 'financeiro', pre: 'presenca', med: 'medicao', alm: 'almocos' };
  const table = tableMap[source];
  if (!table || typeof deleteItem !== 'function') return;
  deleteItem(table, idx);
};

// Limpar filtro de período (volta para o mês)
function clearFinDateFilter() {
  const ini = document.getElementById('fin-data-ini');
  const fim = document.getElementById('fin-data-fim');
  const view = document.getElementById('fin-view-type');
  if (ini) ini.value = '';
  if (fim) fim.value = '';
  if (view) view.value = 'mes';
  if (typeof toggleFinCustomDates === 'function') toggleFinCustomDates();
  renderFinanceiro();
}
window.clearFinDateFilter = clearFinDateFilter;

// Helper para determinar semana/período de uma data
window.getSemanaPeriodo = function (dataStr, year, month, viewType) {
  if (!dataStr) return null;
  const d = Number(dataStr.split('-')[2]);
  if (viewType === 'quinzenal') {
    return d <= 15 ? '1ª Quinzena' : '2ª Quinzena';
  }
  return `Semana ${Math.ceil(d / 7)}`;
};

// Mantido por compatibilidade com chamadas antigas
window.filtrarSemanaFinanceiro = function (semana) {
  window._finSemanaSelecionada = semana || null;
  renderFinanceiro();
  toast(semana ? `Filtrando: ${semana}` : 'Filtro limpo', 'info');
};

// ==================== ORÇAMENTO ====================
function orcEsc(v) {
  return window.escHtml ? window.escHtml(v) : String(v == null ? '' : v);
}

function orcPct(value) {
  if (value == null || !Number.isFinite(value)) return '—';
  const ex = window.medicaoPctExibicao
    ? window.medicaoPctExibicao(value)
    : { texto: `${Math.min(100, Math.max(0, value)).toFixed(1)}%`, over: value > 100 };
  return ex.texto + (ex.over ? ' <span class="med-tag" title="Quantidade medida acima do previsto">acima do previsto</span>' : '');
}

function renderOrcamento() {
  const sel = document.getElementById('orc-filtro-obra');
  if (sel) {
    const anterior = sel.value;
    sel.innerHTML = '<option value="">Todas as obras</option>' +
      (DB.obras || []).map(o => `<option value="${orcEsc(o.cod)}">${orcEsc(o.nome || o.cod)}</option>`).join('');
    if (anterior && [...sel.options].some(o => o.value === anterior)) sel.value = anterior;
    else if ((DB.obras || []).length && !anterior) sel.value = DB.obras[0].cod;
  }
  const obra = sel?.value || '';
  const board = window.buildOrcamentoBoard
    ? window.buildOrcamentoBoard(DB, { obra })
    : { grupos: [], totais: { qtd: 0, medidoQtd: 0, prev: 0, medido: 0, pago: 0, aPagar: 0 } };

  const html = board.grupos.length
    ? board.grupos.map(g => {
      const gk = orcEsc(g.key);
      const head = `<tr class="orc-group" data-orc-group="${gk}">
        <td colspan="12"><b>${orcEsc(g.etapa || 'Sem etapa')}</b>${g.subEtapa ? ` <span class="orc-subetapa">${orcEsc(g.subEtapa)}</span>` : ''}</td>
      </tr>`;
      const linhas = g.servicos.map(o => {
        const busca = [o.etapa, o.subEtapa, o.desc, o.empreiteiro, o.tipo, o.unid, obName(o.obra)]
          .filter(Boolean).join(' ').toLowerCase();
        // Contrato do empreiteiro (primeira linha dele): contratado, medido
        // acumulado, saldo a executar e o adiantamento pendente real — o
        // que a próxima baixa compensa, no lugar do antigo "A compensar"
        // (pago - medido), que descontava produção ainda não baixada.
        const resumo = o.resumoEmpreiteiro;
        const contratoHtml = resumo ? `<small class="orc-contrato">Contratado ${fmt(resumo.contratado)} · Medido ${fmt(resumo.medidoAcumulado)}</small>`
          + `<small class="orc-contrato">Saldo a executar ${fmt(resumo.saldoExecutar)}</small>`
          + (resumo.saldoReceber > 0
            ? `<small class="orc-saldo-receber" title="Contrato executado por completo (ou obra concluída) com adiantamento ainda não compensado: caixa antecipado a recuperar do empreiteiro, não é custo nem receita. Se uma medição nova surgir, ela compensa este saldo no pagamento parcial ou na baixa">Saldo a receber do empreiteiro: ${fmt(resumo.saldoReceber)}</small>`
            : resumo.adiantamentoPendente > 0
              ? `<small class="orc-compensar" title="Adiantamento pago ainda não compensado; compensa no pagamento parcial ou na baixa das próximas medições aprovadas">Adiantamento pendente ${fmt(resumo.adiantamentoPendente)}</small>`
              : '') : '';
        return `<tr class="orc-service" data-orc-group="${gk}" data-orc-search="${orcEsc(busca)}">
          <td data-label="Etapa / Subetapa">${obra ? orcEsc(g.subEtapa || '—') : `${orcEsc(obName(o.obra))}<br><span class="med-muted">${orcEsc(g.subEtapa || '—')}</span>`}</td>
          <td data-label="Serviço"><b>${orcEsc(o.desc || 'Serviço')}</b></td>
          <td data-label="Empreiteiro">${orcEsc(o.empreiteiro || '—')}${contratoHtml}</td>
          <td data-label="Unid.">${orcEsc(o.unid || '—')}</td>
          <td data-label="Qtd. Prev." class="num">${o.qtd || 0}</td>
          <td data-label="Vl. Unit." class="num">${fmt(o.vunit)}</td>
          <td data-label="Previsto" class="num">${fmt(o.vtotal)}</td>
          <td data-label="Medido" class="num">${fmt(o.medidoValor)}<small class="orc-med-qtd">${o.medidoQtd || 0} ${orcEsc(o.unid || '')}</small>${o.aprovacaoExibicao && o.aprovacaoExibicao.parcial ? `<small class="orc-med-qtd">Aprovada parcial · ${orcEsc(o.aprovacaoExibicao.detalhe)}</small>` : ''}</td>
          <td data-label="Pago" class="num">${fmt(o.pago)}${o.adiantamento ? `<small class="orc-med-qtd">adiant. ${fmt(o.adiantamento)}</small>` : ''}${o.excesso > 0 ? `<small class="orc-excesso">Excesso ${fmt(o.excesso)}</small>` : ''}</td>
          <td data-label="A pagar" class="num">${fmt(o.aPagar)}</td>
          <td data-label="% exec.">${orcPct(o.pct)}</td>
          <td>
            <button class="btn btn-secondary btn-sm" onclick="editOrcamento(${o._idx})" title="Editar serviço">Editar</button>
            <button class="btn btn-danger btn-sm" onclick="deleteItem('orcamento',${o._idx})">Excluir</button>
          </td>
        </tr>`;
      }).join('');
      const st = g.subtotais;
      const semVinculo = g.semVinculo
        ? `<tr class="orc-avulso" data-orc-group="${gk}"><td colspan="8">Custos da etapa sem serviço vinculado</td><td class="num">${fmt(g.semVinculo.pago)}</td><td class="num">${fmt(g.semVinculo.aPagar)}</td><td colspan="2"></td></tr>`
        : '';
      const subtotal = `<tr class="orc-subtotal" data-orc-group="${gk}">
        <td colspan="4">Subtotal ${orcEsc(g.etapa || 'Sem etapa')}${g.subEtapa ? ` · ${orcEsc(g.subEtapa)}` : ''}</td>
        <td class="num">${st.qtd}</td><td></td><td class="num">${fmt(st.prev)}</td>
        <td class="num">${fmt(st.medido)}</td><td class="num">${fmt(st.pago)}${st.excesso > 0 ? `<small class="orc-excesso">Excesso ${fmt(st.excesso)}</small>` : ''}</td><td class="num">${fmt(st.aPagar)}</td>
        <td colspan="2"></td>
      </tr>`;
      return head + linhas + semVinculo + subtotal;
    }).join('')
    : uiEmptyState('Sem Orçamento', 'Cadastre os serviços contratados para comparar previsto, medido e pago.', 'square_foot', 'Novo Serviço', 'openModal(\'modal-orcamento\')');

  safeSetInner('orc-tbody', html);
  filterOrcamento();
}
window.renderOrcamento = renderOrcamento;

function filterOrcamento() {
  const tbody = document.getElementById('orc-tbody');
  if (!tbody) return;
  const termo = (document.getElementById('orc-busca')?.value || '').toLowerCase().trim();
  const servicos = [...tbody.querySelectorAll('tr.orc-service')];
  servicos.forEach(linha => {
    linha.style.display = (!termo || (linha.dataset.orcSearch || '').includes(termo)) ? '' : 'none';
  });
  [...tbody.querySelectorAll('tr.orc-group')].forEach(head => {
    const key = head.dataset.orcGroup;
    const visivel = servicos.some(l => l.dataset.orcGroup === key && l.style.display !== 'none');
    head.style.display = visivel ? '' : 'none';
    [...tbody.querySelectorAll(`tr.orc-subtotal, tr.orc-avulso`)].forEach(extra => {
      if (extra.dataset.orcGroup === key) extra.style.display = visivel ? '' : 'none';
    });
  });
}
window.filterOrcamento = filterOrcamento;

async function renderRelatorios() {
  const sel = document.getElementById('rel-obra');
  const esc = window.escHtml || ((v) => String(v == null ? '' : v));
  if (sel) {
    const current = sel.value;
    sel.innerHTML = '<option value="">-- Escolha uma Obra --</option>' +
      (DB.obras || []).map(o => `<option value="${esc(o.cod)}">${esc(o.nome)}</option>`).join('');
    if (current) sel.value = current;
  }
  const resp = document.getElementById('rel-responsavel');
  if (resp && !resp.value) {
    try {
      const u = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
      resp.value = u.name || '';
    } catch (e) { }
  }
  const dataIni = document.getElementById('rel-data-ini');
  const dataFim = document.getElementById('rel-data-fim');
  if (dataIni && dataFim && !dataIni.value && !dataFim.value) {
    if (typeof setRelPeriodoRapido === 'function') setRelPeriodoRapido('mes');
  }
  checkRelObra();
  if (typeof syncRelTaskFilters === 'function') syncRelTaskFilters();
}

function resetRelatorios() {
  window.__relatorioAtual = null;
  safeSetInner('rel-preview-area', `
    <div class="ui-empty-state">
      <div class="ui-empty-icon"><span class="material-symbols-outlined" style="font-size:34px;">folder_open</span></div>
      <div class="ui-empty-title">Pronto para auditar</div>
      <div class="ui-empty-text">Selecione uma obra e um período para compilar custos, medições, equipe e pendências em um relatório conciliado.</div>
    </div>
  `);
  renderRelatorios();
}

function checkRelObra() {
  const cod = document.getElementById('rel-obra')?.value || '';
  const obra = (DB.obras || []).find(o => o && o.cod === cod);
  const info = document.getElementById('rel-obra-info');
  if (info) {
    info.textContent = obra
      ? `${obra.status || '—'}${obra.mestre ? ' · Mestre: ' + obra.mestre : ' · Sem mestre definido'}`
      : '';
    info.title = info.textContent;
  }
  const btn = document.getElementById('btn-gerar-relatorio');
  if (btn) {
    btn.disabled = !obra;
    btn.style.opacity = obra ? '' : '0.5';
  }
  const resp = document.getElementById('rel-responsavel');
  if (resp && !resp.value) {
    try {
      const u = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
      resp.value = u.name || '';
    } catch (e) { }
  }
}

window.checkRelObra = checkRelObra;
function setRelPeriodoRapido(tipo) {
  const ini = document.getElementById('rel-data-ini');
  const fim = document.getElementById('rel-data-fim');
  if (!ini || !fim) return;
  const hoje = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const fmtD = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fimHoje = fmtD(hoje);
  if (tipo === '7d') {
    const d = new Date(hoje);
    d.setDate(d.getDate() - 6);
    ini.value = fmtD(d);
    fim.value = fimHoje;
  } else if (tipo === 'mes') {
    const d = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
    ini.value = fmtD(d);
    fim.value = fimHoje;
  } else if (tipo === 'tudo') {
    ini.value = '';
    fim.value = '';
  }
  document.querySelectorAll('[data-rel-periodo]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.relPeriodo === tipo);
  });
}
window.setRelPeriodoRapido = setRelPeriodoRapido;


function auditEsc(v) {
  if (window.escHtml) return window.escHtml(v);
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function auditSafeImage(v) {
  const s = String(v == null ? '' : v);
  return /^(https?:\/\/|data:image\/)/i.test(s) ? s : '';
}

/**
 * Nome da empresa no cabeçalho do relatório. Configurações antigas foram
 * cadastradas sem acento ("YURI CONSTRUCAO"); o resto do sistema já usa a
 * grafia correta, então o documento impresso acompanha a mesma grafia.
 */
function auditEmpresaNome(nome) {
  return String(nome == null ? '' : nome).replace(/\bconstruc(?:ao|oes)\b/gi, (palavra) => {
    const maiuscula = palavra === palavra.toUpperCase();
    const capitalizada = palavra[0] === palavra[0].toUpperCase();
    const plural = /oes$/i.test(palavra);
    if (maiuscula) return plural ? 'CONSTRUÇÕES' : 'CONSTRUÇÃO';
    if (capitalizada) return plural ? 'Construções' : 'Construção';
    return plural ? 'construções' : 'construção';
  });
}

function auditBarWidth(valor, previsto) {
  if (!(previsto > 0)) return 0;
  return Math.max(0, Math.min(100, (valor / previsto) * 100));
}

function generateAuditReport() {
  if (typeof window.requireFeature === 'function' && !window.requireFeature('relatorio.marca')) return;
  const obraCod = document.getElementById('rel-obra')?.value;
  if (!obraCod) { toast('Selecione uma obra primeiro!', 'error'); return; }
  if (typeof window.buildObraReport !== 'function') {
    toast('Recarregue a página para atualizar o gerador de relatórios.', 'error');
    return;
  }

  const obra = (DB.obras || []).find(o => o.cod === obraCod);
  if (!obra) { toast('Obra não encontrada.', 'error'); return; }

  const dataInicio = document.getElementById('rel-data-ini')?.value || '';
  const dataFim = document.getElementById('rel-data-fim')?.value || '';
  if (dataInicio && dataFim && dataInicio > dataFim) {
    toast('A data inicial não pode ser maior que a final.', 'error');
    return;
  }

  const responsavel = document.getElementById('rel-responsavel')?.value || '';
  const numero = `REL-${obra.cod}-${getTodayBR().replace(/-/g, '')}`;

  const report = window.buildObraReport(DB, obraCod, { dataInicio, dataFim, responsavel, numero });
  const esc = auditEsc;
  const r = report.resumo;
  const logo = auditSafeImage(report.logoUrl);
  const empresa = auditEmpresaNome(report.empresa);
  const semOrcamento = r.totalPrevisto <= 0;
  const orcamentoParcial = Boolean(r.orcamentoParcial);
  const comparavel = !semOrcamento && !orcamentoParcial;
  const pctExibicao = (!semOrcamento && !orcamentoParcial && r.pct != null)
    ? (window.medicaoPctExibicao
      ? window.medicaoPctExibicao(r.pct)
      : { texto: `${Math.min(100, r.pct).toFixed(1)}%`, over: r.pct > 100 })
    : null;
  const pctTexto = semOrcamento ? 'Sem orçamento'
    : orcamentoParcial ? `${r.coberturaOrcamento.toFixed(1)}% de cobertura`
      : `${pctExibicao.texto} do orçamento`;
  const pctBarra = semOrcamento ? 0 : Math.min(100, Math.max(0, orcamentoParcial ? r.coberturaOrcamento : r.pct));
  const pctOver = comparavel && Number(r.pct) > 100 ? ' is-over' : '';
  const fisicoTexto = r.fisico == null ? '—' : `${r.fisico.toFixed(1)}%`;
  const fisicoBarra = r.fisico == null ? 0 : Math.min(100, Math.max(0, r.fisico));
  const saldoClasse = r.saldo < 0 ? ' audit-value-negative' : ' audit-value-positive';
  const dupTotal = (report.duplicados || []).reduce((a, e) => a + (Number(e.valorRealizado) || 0), 0);
  const dupEtapas = [...new Set((report.duplicados || []).map(e => e.etapa).filter(Boolean))];

  // CLT é custo da empresa, sem rateio: a linha CLT da obra zerada sai
  // (enganosa) e o custo da empresa entra separado, fora do total.
  const cltEmpresa = report.cltEmpresa || null;
  const categoriasHtml = report.categorias
    .filter(c => !(c.key === 'clt' && !c.previsto && !c.realizado && !c.pago && !c.aPagar))
    .map(c => {
    const temPrevisto = c.previsto > 0;
    const barra = auditBarWidth(c.realizado, c.previsto);
    return `<tr>
      <td><span class="material-symbols-outlined audit-cat-icon">${esc(c.icon)}</span> <b>${esc(c.label)}</b></td>
      <td class="num">${temPrevisto ? fmt(c.previsto) : '<span class="audit-muted">sem orçamento</span>'}</td>
      <td class="num">${fmt(c.realizado)}</td>
      <td class="num">${fmt(c.pago)}</td>
      <td class="num">${fmt(c.aPagar)}</td>
      <td class="num">${temPrevisto ? `${((c.realizado / c.previsto) * 100).toFixed(1)}%` : '—'}</td>
      <td><div class="audit-bar${temPrevisto && c.realizado > c.previsto ? ' is-over' : ''}"><i style="width:${barra}%"></i></div></td>
    </tr>`;
    }).join('') + (cltEmpresa ? `
    <tr class="audit-clt-empresa">
      <td><span class="material-symbols-outlined audit-cat-icon">badge</span> <b>CLT (empresa, não rateado)</b></td>
      <td class="num"><span class="audit-muted">sem rateio</span></td>
      <td class="num">${fmt(cltEmpresa.total)}</td>
      <td class="num">${fmt(cltEmpresa.pago)}</td>
      <td class="num">${fmt(cltEmpresa.aPagar)}</td>
      <td class="num">—</td>
      <td><span class="audit-muted">fora do total da obra</span></td>
    </tr>` : '');

  const medicoesHtml = report.medicoes.length
    ? report.medicoes.map(m => {
      const photos = fotosDeRegistro(m).map(auditSafeImage).filter(Boolean);
      const aprovEx = m.aprovacaoExibicao || { rotulo: m.aprovacao || 'Aprovada', detalhe: '' };
      const aprov = aprovEx.rotulo;
      const aprovCls = aprov === 'Rejeitada' ? 'audit-value-negative' : (aprov === 'Pendente' || aprov === 'Aprovada parcial' ? '' : 'audit-value-positive');
      const thumbs = photos.slice(0, 3).map(u =>
        `<img class="audit-thumb" src="${esc(u)}" alt="Evidência" data-photo="${esc(u)}" onclick="openLightbox(this.dataset.photo)">`
      ).join('');
      const extra = photos.length > 3 ? `<span class="audit-muted">+${photos.length - 3}</span>` : '';
      return `<tr>
        <td class="audit-date">${m.semana ? esc(fmtDate(m.semana)) : '—'}</td>
        <td><b>${esc(m.etapa || m.frente || 'Etapa')}</b><br><span class="audit-muted">${esc(m.servico || '—')}</span></td>
        <td>${esc(m.equipe || '—')}</td>
        <td class="num">${m.qprev || 0}</td>
        <td class="num">${m.qreal || 0}</td>
        <td class="num">${m.qacum == null ? (m.qreal || 0) : m.qacum}</td>
        <td class="num">${m.pctAcum == null ? '—' : `${m.pctAcum.toFixed(1)}%`}</td>
        <td class="num">${fmt(m.valor)}</td>
        <td class="${aprovCls}">${esc(aprov)}${aprovEx.detalhe ? `<br><span class="audit-muted">${esc(aprovEx.detalhe)}</span>` : ''}</td>
        <td>${esc(m.pgtoStatus || 'Pendente')}</td>
        <td>${thumbs || '<span class="audit-muted">—</span>'}${extra}</td>
      </tr>`;
    }).join('')
    : '<tr><td colspan="11" class="audit-empty">Nenhuma medição no período selecionado.</td></tr>';

  const equipeHtml = report.equipe.length
    ? report.equipe.map(e => `<tr>
        <td><b>${esc(e.nome)}</b></td>
        <td class="num">${e.dias}</td>
        <td class="num">${fmt(e.total)}</td>
        <td class="num">${fmt(e.pago)}</td>
        <td class="num">${fmt(e.aPagar)}</td>
      </tr>`).join('')
    : '<tr><td colspan="5" class="audit-empty">Nenhuma presença no período.</td></tr>';

  const pendenciasHtml = report.pendencias.length
    ? report.pendencias.map(p => `<tr>
        <td>${esc(p.tipo)}</td>
        <td>${esc(p.desc)}</td>
        <td class="audit-date">${p.data ? esc(fmtDate(p.data)) : '—'}</td>
        <td>${esc(p.status)}</td>
      </tr>`).join('')
    : '<tr><td colspan="4" class="audit-empty">Nenhuma pendência encontrada.</td></tr>';

  const extratoHtml = report.entradas.length
    ? report.entradas.map(e => {
      const cat = window.financeCategoryLabel ? window.financeCategoryLabel(e.categoria) : (e.categoria || 'Outros');
      return `<tr>
        <td class="audit-date">${e.data ? esc(fmtDate(e.data)) : '—'}</td>
        <td>${esc(e.origem || '—')}</td>
        <td>${esc(e.desc || '—')}</td>
        <td>${esc(cat)}</td>
        <td>${esc(e.status || '—')}</td>
        <td class="num">${fmt(e.custoRealizado != null ? e.custoRealizado : e.valorRealizado)}</td>
        <td class="num">${fmt(e.reportPago)}</td>
        <td class="num">${fmt(e.reportAPagar)}</td>
      </tr>`;
    }).join('')
    : '<tr><td colspan="8" class="audit-empty">Nenhum lançamento realizado no período.</td></tr>';

  const incResumo = document.getElementById('rel-sec-resumo') ? document.getElementById('rel-sec-resumo').checked : true;
  const incCategorias = document.getElementById('rel-sec-categorias') ? document.getElementById('rel-sec-categorias').checked : true;
  const incMedicoes = document.getElementById('rel-sec-medicoes') ? document.getElementById('rel-sec-medicoes').checked : true;
  const incEquipe = document.getElementById('rel-sec-equipe') ? document.getElementById('rel-sec-equipe').checked : true;
  const incPendencias = document.getElementById('rel-sec-pendencias') ? document.getElementById('rel-sec-pendencias').checked : true;
  const incExtrato = document.getElementById('rel-sec-extrato') ? document.getElementById('rel-sec-extrato').checked : true;
  const incFotosTarefas = document.getElementById('rel-sec-fotos-tarefas') ? document.getElementById('rel-sec-fotos-tarefas').checked : true;
  const tarefasStatusFiltro = incFotosTarefas && document.getElementById('rel-tarefas-status') ? document.getElementById('rel-tarefas-status').value : 'todas';
  const tarefasComFotosOnly = incFotosTarefas && document.getElementById('rel-tarefas-com-fotos-only') ? document.getElementById('rel-tarefas-com-fotos-only').checked : false;

  let tarefasParaRelatorio = (report.tarefas || []).filter(t => {
    if (tarefasStatusFiltro === 'concluidas' && !t.isExecutada) return false;
    if (tarefasComFotosOnly && (!t.photos || !t.photos.length)) return false;
    return true;
  });

  tarefasParaRelatorio.sort((a, b) => {
    const da = a.conclusao || a.prazo || a.criacao || '';
    const db = b.conclusao || b.prazo || b.criacao || '';
    return db.localeCompare(da);
  });

  // Fotos de obra enviadas pelo WhatsApp (bot), no mesmo período/obra.
  const fotosWhatsApp = (DB.fotos_obra || []).filter(f => f && f.url &&
    String(f.obra) === String(obraCod) &&
    (!dataInicio || String(f.data || '') >= dataInicio) &&
    (!dataFim || String(f.data || '') <= dataFim));
  const fotosWhatsAppHtml = fotosWhatsApp.length ? `
        <div style="font-size:11px; font-weight:600; color:#475569; margin:14px 0 4px; display:flex; align-items:center; gap:4px;">
          <span class="material-symbols-outlined" style="font-size:15px; color:var(--accent);">photo_camera</span>
          Fotos da obra via WhatsApp (${fotosWhatsApp.length})
        </div>
        <div class="audit-task-photos-grid">
          ${fotosWhatsApp.map(f => {
            const legenda = f.legenda || 'Foto da obra';
            const meta = [f.autorNome ? `por ${f.autorNome}` : '', f.data ? fmtDate(f.data) : '']
              .filter(Boolean).join(' · ');
            return `
            <figure class="audit-task-photo-card" data-photo="${esc(f.url)}" onclick="openLightbox(this.dataset.photo)">
              <div class="audit-task-photo-frame">
                <img src="${esc(f.url)}" class="audit-task-photo-img" alt="${esc(legenda)}" loading="eager">
                <div class="audit-task-photo-zoom"><span class="material-symbols-outlined md-16">zoom_in</span> Ampliar</div>
              </div>
              <figcaption class="audit-task-photo-caption" title="${esc(legenda)}">${esc(legenda)}${meta ? ` — ${esc(meta)}` : ''}</figcaption>
            </figure>`;
          }).join('')}
        </div>` : '';

  const fotosTarefasHtml = incFotosTarefas ? `
    <section class="audit-block" id="sec-fotos-tarefas">
      <h2>Registro Fotográfico das Tarefas Executadas</h2>
      <p class="audit-note" style="margin-bottom:14px;">Fotos e evidências organizadas por tarefa. Cada imagem usa a descrição da tarefa como legenda.</p>
      ${tarefasParaRelatorio.length ? `
        <div class="audit-tarefas-grid">
          ${tarefasParaRelatorio.map(t => {
            const photos = t.photos || [];
            const thumbsHtml = photos.length
              ? `<div class="audit-task-photos-grid">
                  ${photos.map((p, i) => {
                    const legenda = window.taskPhotoCaption ? window.taskPhotoCaption(t, i, photos.length) : t.desc;
                    return `
                    <figure class="audit-task-photo-card" data-photo="${esc(p)}" onclick="openLightbox(this.dataset.photo)">
                      <div class="audit-task-photo-frame">
                        <img src="${esc(p)}" class="audit-task-photo-img" alt="${esc(legenda)}" loading="eager">
                        <div class="audit-task-photo-zoom"><span class="material-symbols-outlined md-16">zoom_in</span> Ampliar</div>
                      </div>
                      <figcaption class="audit-task-photo-caption" title="${esc(legenda)}">${esc(legenda)}</figcaption>
                    </figure>`;
                  }).join('')}
                </div>`
              : `<div class="audit-muted" style="font-size:12px; font-style:italic; padding:6px 0;">Sem evidência fotográfica anexada a esta tarefa.</div>`;

            return `
              <div class="audit-task-box">
                <div class="audit-task-box-header">
                  <div class="audit-task-box-title">
                    <span class="audit-task-cod">${esc(t.cod || 'TF')}</span>
                    <strong>${esc(t.desc)}</strong>
                  </div>
                  <div class="audit-task-badges">
                    <span class="badge ${t.isExecutada ? 'badge-green' : 'badge-blue'}">${esc(t.status || (t.isExecutada ? 'Concluída' : 'Em andamento'))}</span>
                    ${t.perc != null ? `<span class="badge badge-gray" style="margin-left:4px;">${t.perc}%</span>` : ''}
                  </div>
                </div>
                <div class="audit-task-box-meta">
                  ${t.etapa ? `<span><b>Etapa:</b> ${esc(t.etapa)}${t.frente ? ' / ' + esc(t.frente) : ''}</span>` : ''}
                  ${t.resp ? `<span><b>Responsável:</b> ${esc(t.resp)}</span>` : ''}
                  ${t.conclusao ? `<span><b>Conclusão:</b> ${fmtDate(t.conclusao)}</span>` : (t.prazo ? `<span><b>Prazo:</b> ${fmtDate(t.prazo)}</span>` : '')}
                </div>
                ${t.obs ? `<div class="audit-task-obs"><em>Obs: ${esc(t.obs)}</em></div>` : ''}
                <div class="audit-task-photos-wrap">
                  <div style="font-size:11px; font-weight:600; color:#475569; margin:8px 0 4px; display:flex; align-items:center; gap:4px;">
                    <span class="material-symbols-outlined" style="font-size:15px; color:var(--accent);">photo_camera</span>
                    Evidências Fotográficas (${photos.length})
                  </div>
                  ${thumbsHtml}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      ` : '<div class="audit-empty" style="padding:16px; text-align:center;">Nenhuma tarefa encontrada com os filtros selecionados.</div>'}
      ${fotosWhatsAppHtml}
    </section>
  ` : '';

  const html = `
    <div id="print-area" class="audit-report">
      <div class="audit-actions audit-actions-top audit-no-print">
        <button class="btn btn-primary" onclick="printAuditReport()"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">print</span> Imprimir / Salvar PDF</button>
        <button class="btn btn-secondary" onclick="shareRelatorioWhatsApp()" style="background:#25d366;border-color:#25d366;color:#fff;"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">chat</span> Enviar por WhatsApp</button>
        <button class="btn btn-secondary" onclick="resetRelatorios()"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">arrow_back</span> Voltar</button>
      </div>

      <header class="audit-header">
        <div class="audit-brand">
          ${logo ? `<img src="${esc(logo)}" alt="${esc(empresa)}">` : '<div class="audit-brand-mark"><span class="material-symbols-outlined" style="font-size:26px;">construction</span></div>'}
          <div>
            <strong>${esc(empresa)}</strong>
            <span>Gestão de obras</span>
          </div>
        </div>
        <div class="audit-title">
          <h1>RELATÓRIO DE VISTORIA E ACOMPANHAMENTO</h1>
          <p>Nº ${esc(report.numero)} · Emitido em ${esc(fmtDate(report.hoje))}</p>
        </div>
      </header>

      <div class="audit-meta">
        <div><span>Obra</span><b>${esc(obra.nome)}</b></div>
        <div><span>Status da obra</span><b>${esc(obra.status || '—')}</b></div>
        <div><span>Mestre responsável</span><b>${esc(obra.mestre || 'Não definido')}</b></div>
        <div><span>Período</span><b class="audit-date">${esc(report.periodoLabel)}</b></div>
        <div><span>Responsável pelo relatório</span><b>${esc(responsavel || 'Não informado')}</b></div>
        <div><span>${orcamentoParcial ? 'Orçamento cadastrado' : 'Orçamento total'}</span><b>${semOrcamento ? 'Não definido' : fmt(r.totalPrevisto)}</b></div>
      </div>

      ${incResumo ? `
      <section class="audit-block" id="sec-resumo">
        <h2>Resumo financeiro</h2>
        <div class="audit-summary">
          <div class="audit-card"><span>Previsto</span><b>${semOrcamento ? '—' : fmt(r.totalPrevisto)}</b></div>
          <div class="audit-card"><span>Realizado</span><b>${fmt(r.totalRealizado)}</b></div>
          <div class="audit-card"><span>Pago</span><b>${fmt(r.totalPago)}</b></div>
          <div class="audit-card"><span>A pagar</span><b>${fmt(r.totalAPagar)}</b></div>
          <div class="audit-card"><span>Saldo do orçamento</span><b class="${saldoClasse}">${comparavel ? fmt(r.saldo) : '—'}</b></div>
          <div class="audit-card"><span>Situação</span><b class="audit-status">${esc(r.status)}</b></div>
        </div>

        <div class="audit-progress">
          <div>
            <div class="audit-progress-head"><span>Avanço físico (medições)</span><b>${fisicoTexto}</b></div>
            <div class="audit-bar"><i style="width:${fisicoBarra}%"></i></div>
          </div>
          <div>
            <div class="audit-progress-head"><span>Avanço financeiro</span><b>${pctTexto}</b></div>
            <div class="audit-bar${pctOver}"><i style="width:${pctBarra}%"></i></div>
          </div>
        </div>
        <p class="audit-note">
          ${esc(r.status)}. ${semOrcamento
      ? 'Defina linhas no orçamento da obra para comparar previsto e realizado.'
      : orcamentoParcial
        ? `Há ${fmt(r.realizadoSemPrevisto)} de custo no período em categorias sem orçamento. O previsto cadastrado (${fmt(r.totalPrevisto)}) equivale a ${r.coberturaOrcamento.toFixed(1)}% do realizado (${fmt(r.totalRealizado)}); a comparação de estouro só é válida quando as etapas faltantes estiverem cadastradas.`
        : 'O percentual financeiro é calculado sobre o orçamento total da obra; saldo negativo indica gasto acima do previsto e o avanço físico é ponderado pelo valor das medições.'}
        </p>
      </section>
      ` : ''}

      ${incCategorias ? `
      <section class="audit-block" id="sec-categorias">
        <h2>Custos por categoria</h2>
        <div class="audit-table-wrap">
        <table class="audit-table">
          <thead>
            <tr>
              <th>Categoria</th>
              <th class="num">Previsto</th>
              <th class="num">Realizado</th>
              <th class="num">Pago</th>
              <th class="num">A pagar</th>
              <th class="num">%</th>
              <th>Execução</th>
            </tr>
          </thead>
          <tbody>${categoriasHtml}</tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td class="num">${semOrcamento ? '—' : fmt(r.totalPrevisto)}</td>
              <td class="num">${fmt(r.totalRealizado)}</td>
              <td class="num">${fmt(r.totalPago)}</td>
              <td class="num">${fmt(r.totalAPagar)}</td>
              <td class="num">${pctTexto}</td>
              <td><div class="audit-bar${pctOver}"><i style="width:${pctBarra}%"></i></div></td>
            </tr>
          </tfoot>
        </table>
        </div>
        ${cltEmpresa ? '<p class="audit-note">CLT (empresa, não rateado) é o custo mensal dos funcionários registrados da empresa no período, exibido só como informação: não entra no total nem nos percentuais desta obra.</p>' : ''}
        <p class="audit-note">Compras não são somadas ao custo realizado para evitar duplicidade com lançamentos de Material. O custo vem da mesma fonte do Financeiro: lançamentos manuais, presença, medições e almoços.</p>
        ${dupEtapas.length ? `<p class="audit-note audit-warn"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:2px;">warning</span>${report.duplicados.length} lançamento(s) de Empreiteiro (${fmt(dupTotal)}) não foram somados ao realizado porque o serviço já foi medido: ${esc(dupEtapas.join(', '))}.</p>` : ''}
      </section>
      ` : ''}

      ${incMedicoes ? `
      <section class="audit-block" id="sec-medicoes">
        <h2>Avanço por etapa (medições)</h2>
        <div class="audit-table-wrap">
        <table class="audit-table">
          <thead>
            <tr>
              <th class="audit-date">Data</th>
              <th>Etapa / serviço</th>
              <th>Equipe</th>
              <th class="num">Qtd. prev.</th>
              <th class="num">Qtd. atual</th>
              <th class="num">Acum.</th>
              <th class="num">% acum.</th>
              <th class="num">Valor</th>
              <th>Aprovação</th>
              <th>Pagamento</th>
              <th>Evidências</th>
            </tr>
          </thead>
          <tbody>${medicoesHtml}</tbody>
        </table>
        </div>
      </section>
      ` : ''}

      ${fotosTarefasHtml}

      ${(incEquipe || incPendencias) ? `
      <section class="audit-block ${incEquipe && incPendencias ? 'audit-grid-2' : ''}">
        ${incEquipe ? `
        <div>
          <h2>Equipe no período</h2>
          <div class="audit-table-wrap">
          <table class="audit-table">
            <thead><tr><th>Profissional</th><th class="num">Dias</th><th class="num">Custo</th><th class="num">Pago</th><th class="num">A pagar</th></tr></thead>
            <tbody>${equipeHtml}</tbody>
          </table>
          </div>
        </div>
        ` : ''}
        ${incPendencias ? `
        <div>
          <h2>Pendências</h2>
          <div class="audit-table-wrap">
          <table class="audit-table">
            <thead><tr><th>Tipo</th><th>Descrição</th><th class="audit-date">Data</th><th>Status</th></tr></thead>
            <tbody>${pendenciasHtml}</tbody>
          </table>
          </div>
        </div>
        ` : ''}
      </section>
      ` : ''}

      ${incExtrato ? `
      <section class="audit-block" id="sec-extrato">
        <h2>Extrato conciliado</h2>
        <div class="audit-table-wrap">
        <table class="audit-table">
          <thead>
            <tr>
              <th class="audit-date">Data</th>
              <th>Origem</th>
              <th>Descrição</th>
              <th>Categoria</th>
              <th>Status</th>
              <th class="num">Realizado</th>
              <th class="num">Pago</th>
              <th class="num">A pagar</th>
            </tr>
          </thead>
          <tbody>${extratoHtml}</tbody>
          <tfoot>
            <tr>
              <td colspan="5">Total conciliado</td>
              <td class="num">${fmt(r.totalRealizado)}</td>
              <td class="num">${fmt(r.totalPago)}</td>
              <td class="num">${fmt(r.totalAPagar)}</td>
            </tr>
          </tfoot>
        </table>
        </div>
        <p class="audit-note">Conferência: pago + a pagar = ${fmt(r.totalPago + r.totalAPagar)} · realizado = ${fmt(r.totalRealizado)}.</p>
      </section>
      ` : ''}

      <section class="audit-signatures">
        <div>
          ${esc(responsavel || 'Responsável pelo acompanhamento')}
          <small>Responsável pelo acompanhamento</small>
        </div>
        <div>
          ${esc(empresa)}
          <small>Contratante / empresa</small>
        </div>
      </section>

      <footer class="audit-footer">
        Documento gerado por ${esc(empresa)} em ${esc(fmtDate(report.hoje))}.<br>
        Relatório para fins de vistoria e acompanhamento técnico interno.
      </footer>

      <div class="audit-actions audit-no-print">
        <button class="btn btn-primary" onclick="printAuditReport()"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">print</span> Imprimir / Salvar PDF</button>
        <button class="btn btn-secondary" onclick="shareRelatorioWhatsApp()" style="background:#25d366;border-color:#25d366;color:#fff;"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">chat</span> Enviar por WhatsApp</button>
        <button class="btn btn-secondary" onclick="resetRelatorios()"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">arrow_back</span> Voltar</button>
      </div>
    </div>
  `;

  // Guarda o relatório gerado para o botão de WhatsApp (a página de relatórios
  // é o único lugar com ações de exportação/impressão).
  window.__relatorioAtual = report;
  safeSetInner('rel-preview-area', html);
}

function toggleAllRelSections(check) {
  ['rel-sec-resumo', 'rel-sec-categorias', 'rel-sec-medicoes', 'rel-sec-equipe', 'rel-sec-pendencias', 'rel-sec-extrato', 'rel-sec-fotos-tarefas'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.checked = !!check;
  });
  syncRelTaskFilters();
}
window.toggleAllRelSections = toggleAllRelSections;

/**
 * Os subfiltros de tarefas só fazem sentido quando a seção de fotos está
 * marcada. Enquanto ela estiver desmarcada, ficam desabilitados e com
 * aparência apagada para não sugerir um filtro que não será aplicado.
 */
function syncRelTaskFilters() {
  const master = document.getElementById('rel-sec-fotos-tarefas');
  const status = document.getElementById('rel-tarefas-status');
  const fotosOnly = document.getElementById('rel-tarefas-com-fotos-only');
  const wrap = document.querySelector('.rel-task-filter');
  const ativo = master ? master.checked : true;
  if (status) status.disabled = !ativo;
  if (fotosOnly) fotosOnly.disabled = !ativo;
  if (wrap) {
    wrap.classList.toggle('is-disabled', !ativo);
    wrap.setAttribute('aria-disabled', ativo ? 'false' : 'true');
  }
  return ativo;
}
window.syncRelTaskFilters = syncRelTaskFilters;

function printAuditReport() {
  document.body.classList.add('audit-print');
  const cleanup = () => document.body.classList.remove('audit-print');
  window.addEventListener('afterprint', cleanup, { once: true });
  window.print();
  setTimeout(cleanup, 1500);
}
window.printAuditReport = printAuditReport;

/**
 * Compartilha o relatório gerado via WhatsApp. Abre o seletor de contato
 * (wa.me sem número) para o usuário escolher o destinatário.
 */
function shareRelatorioWhatsApp() {
  const r = window.__relatorioAtual;
  if (!r) {
    toast('Gere um relatório antes de compartilhar.', 'error');
    return;
  }

  const resumo = r.resumo || {};
  const pctEx = resumo.pct == null ? null : (window.medicaoPctExibicao
    ? window.medicaoPctExibicao(Number(resumo.pct))
    : { texto: `${Math.min(100, Number(resumo.pct)).toFixed(1)}%`, over: Number(resumo.pct) > 100 });
  const pct = pctEx ? pctEx.texto : '—';
  const fisico = resumo.fisico == null ? '—' : `${Number(resumo.fisico).toFixed(1)}%`;
  const obraNome = r.obra ? (r.obra.nome || '—') : '—';
  const obraCod = r.obra ? (r.obra.cod || '') : '';

  const msg = [
    `📄 *Relatório de Vistoria - ${r.numero || 'ObraReal'}*`,
    `🏗️ Obra: ${obraNome}${obraCod ? ` (${obraCod})` : ''}`,
    `📅 ${r.periodoLabel || ''}`,
    '',
    `💰 Previsto: ${fmt(resumo.totalPrevisto || 0)}`,
    `🧾 Realizado: ${fmt(resumo.totalRealizado || 0)} (${pct})`,
    `📊 Progresso físico: ${fisico}`,
    `⚖️ Saldo: ${fmt(resumo.saldo || 0)}`,
    '',
    '🚀 _Enviado via sistema ObraReal._'
  ].join('\n').trim();

  window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
}
window.shareRelatorioWhatsApp = shareRelatorioWhatsApp;



// ==================== MEDIÇÃO / PRODUÇÃO ====================
function medicaoEsc(v) {
  return window.escHtml ? window.escHtml(v) : String(v == null ? '' : v);
}

function medicaoOptions(select, values, current, placeholder) {
  if (!select) return;
  const keep = current != null ? current : select.value;
  const opts = [];
  if (placeholder) opts.push(`<option value="">${medicaoEsc(placeholder)}</option>`);
  values.forEach(v => {
    const value = typeof v === 'object' ? v.value : v;
    const label = typeof v === 'object' ? v.label : v;
    opts.push(`<option value="${medicaoEsc(value)}">${medicaoEsc(label)}</option>`);
  });
  select.innerHTML = opts.join('');
  if (keep && [...select.options].some(o => o.value === keep)) select.value = keep;
}

function medicaoBudgetLines(obra) {
  return (DB.orcamento || [])
    .map((o, i) => ({ ...o, _idx: i }))
    .filter(o => o && o.obra === obra);
}

function populateMedicaoFiltroEtapas() {
  const obra = document.getElementById('med-filter-obra')?.value || '';
  const sel = document.getElementById('med-filter-etapa');
  if (!sel) return;
  const etapas = new Set();
  (obra ? medicaoBudgetLines(obra) : (DB.orcamento || [])).forEach(o => { if (o && o.etapa) etapas.add(o.etapa); });
  (DB.medicao || []).filter(m => m && (!obra || m.obra === obra)).forEach(m => { if (m.etapa) etapas.add(m.etapa); });
  medicaoOptions(sel, [...etapas].sort((a, b) => a.localeCompare(b)), sel.value, 'Todas as etapas');
}

function setMedicaoView(view) {
  window._medView = view === 'financeiro' ? 'financeiro' : 'canteiro';
  document.querySelectorAll('#med-view-toggle .view-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.medView === window._medView);
  });
  renderMedicao();
}
window.setMedicaoView = setMedicaoView;

function medicaoFotosHtml(lista) {
  const fotos = [];
  (lista || []).forEach(m => {
    const encontradas = Array.isArray(m.photos)
      ? m.photos.filter(Boolean)
      : (m.photoUrl ? [m.photoUrl] : []);
    encontradas.forEach(u => { if (!fotos.includes(u)) fotos.push(u); });
  });
  if (!fotos.length) return '<span class="med-muted">—</span>';
  return `<div class="med-row-photos">${fotos.slice(0, 3).map(u =>
    `<img class="med-thumb" src="${medicaoEsc(u)}" alt="Evidência" loading="lazy">`
  ).join('')}${fotos.length > 3 ? `<span class="med-photo-more">+${fotos.length - 3}</span>` : ''}</div>`;
}

// Compensação de adiantamento por medição (branch 4, só exibição): a mesma
// fonte do Financeiro — compensado gravado na baixa ou compensável
// esperado antes dela, alocado FIFO sem gravar nada. Mapa índice -> entrada.
function medicaoCompensacaoPorIdx() {
  const map = new Map();
  if (!window.buildFinanceEntries) return map;
  const fin = window.buildFinanceEntries(DB.financeiro || [], [], DB.medicao || [], [], {
    orcamento: DB.orcamento || [], trabalhadores: DB.trabalhadores || []
  });
  (fin.all || []).forEach(e => { if (e.source === 'med') map.set(e.idx, e); });
  return map;
}

// Quebra bruto/compensado/líquido de uma lista de medições do serviço.
// `rotulo` distingue compensado já gravado de compensável esperado.
function medicaoQuebraCompensacao(lista, compMap) {
  let bruto = 0;
  let compensavel = 0;
  let compensado = 0;
  let esperado = 0;
  (lista || []).forEach(m => {
    bruto += parseMoney(m.vtotal);
    const entrada = compMap.get(m._idx);
    if (entrada && Number(entrada.compensavel) > 0) {
      compensavel += Number(entrada.compensavel);
      compensado += Number(entrada.compensado) || 0;
      esperado += Number(entrada.compensacaoEsperada) || 0;
    }
  });
  const rotulo = compensado > 0 && esperado > 0 ? 'Compensado/compensável'
    : compensado > 0 ? 'Compensado' : 'Compensável';
  return {
    bruto, compensavel, compensado, esperado,
    liquido: bruto - compensavel, rotulo
  };
}

// Rótulo de pagamento da medição alinhado ao Financeiro: falta zero com
// compensação é QUITADO, não PARCIAL (só exibição).
function medicaoPgtoExibicao(m, entrada) {
  if (entrada && typeof finMedicaoQuitada === 'function' && finMedicaoQuitada(entrada)
    && Number(entrada.compensavel) > 0) return 'Quitado';
  if (entrada && entrada.status) return entrada.status;
  return (m && m.pgtoStatus) || 'Pendente';
}

function medicaoQuebraHtml(quebra) {
  if (!quebra || !(quebra.compensavel > 0)) return '';
  return `<small class="med-compensacao">${quebra.rotulo} ${fmt(quebra.compensavel)} · Líquido ${fmt(quebra.liquido)}</small>`;
}

// Alerta de adiantamento pendente do contrato (obra + empreiteiro): o valor
// que o pagamento parcial ou a baixa das próximas medições aprovadas vai compensar. Contrato
// executado por completo (ou obra concluída): o alerta vira saldo a
// receber do empreiteiro, que uma medição nova ainda compensa no pagamento parcial ou na baixa.
function medicaoPendenteAlertaHtml(obra, empreiteiro) {
  const saldoReceber = window.saldoReceberEmpreiteiro
    ? window.saldoReceberEmpreiteiro(DB, obra, empreiteiro) : 0;
  if (saldoReceber > 0) {
    return `<span class="badge badge-red med-pendente-alerta" title="Contrato executado por completo (ou obra concluída) com adiantamento ainda não compensado: caixa antecipado a recuperar do empreiteiro. Se uma medição nova surgir, ela compensa este saldo no pagamento parcial ou na baixa">Saldo a receber do empreiteiro: ${fmt(saldoReceber)}</span>`;
  }
  const pendente = window.adiantamentoPendente
    ? window.adiantamentoPendente(DB, obra, empreiteiro) : 0;
  if (!(pendente > 0)) return '';
  return `<span class="badge badge-orange med-pendente-alerta" title="Adiantamento pago ainda não compensado; compensa no pagamento parcial ou na baixa das próximas medições aprovadas deste contrato">Adiantamento pendente ${fmt(pendente)}</span>`;
}

// Correção de medição (regra do Tony, 22/12/2026): encarregado/engenheiro
// submete, admin decide. A medição original não muda até a aprovação.
function medicaoSolicitacoesPendentes(obra) {
  const todas = (typeof DB !== 'undefined' && DB && DB.aprovacoes) || {};
  return Object.values(todas).filter(ap => {
    if (!ap || ap.status !== 'pendente') return false;
    if (ap.tipo !== 'medicao_correcao' && ap.tipo !== 'medicao_fechamento') return false;
    const p = ap.payload || {};
    const obraAp = p.obra || (p.item && p.item.obra) || '';
    return !obra || String(obraAp) === String(obra);
  });
}
window.medicaoSolicitacoesPendentes = medicaoSolicitacoesPendentes;

function medicaoCorrecoesPendentes(obra) {
  return medicaoSolicitacoesPendentes(obra)
    .filter(ap => ap.tipo === 'medicao_correcao');
}
window.medicaoCorrecoesPendentes = medicaoCorrecoesPendentes;

/** Selo pendente do serviço: casa por índice da medição ou pela chave do serviço. */
function medicaoPendenteDoServico(pendentes, servicoKey, obra) {
  return (pendentes || []).some(ap => {
    const p = (ap && ap.payload) || {};
    const alvo = p.item || p.depois || p.antes
      || (p.indice != null && DB.medicao ? DB.medicao[p.indice] : null);
    if (!alvo) return false;
    const chave = window.medicaoServiceKey
      ? window.medicaoServiceKey({ obra, ...alvo }) : '';
    return chave && String(chave) === String(servicoKey);
  });
}
window.medicaoPendenteDoServico = medicaoPendenteDoServico;

function medicaoPapelSessao() {
  try {
    const u = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
    return u.role === 'mestre' ? 'encarregado' : (u.role || '');
  } catch (e) { return ''; }
}

function renderMedicao() {
  const obraSel = document.getElementById('med-filter-obra');
  if (obraSel) {
    medicaoOptions(
      obraSel,
      (DB.obras || []).map(o => ({ value: o.cod, label: `${o.cod} — ${o.nome}` })),
      obraSel.value,
      'Todas as obras'
    );
    if (!obraSel.value && (DB.obras || []).length) obraSel.value = DB.obras[0].cod;
  }
  populateMedicaoFiltroEtapas();

  const obra = obraSel?.value || '';
  const bannerCorrecoes = document.getElementById('med-correcoes-pendentes');
  if (bannerCorrecoes) {
    const pendentes = medicaoSolicitacoesPendentes(obra);
    bannerCorrecoes.style.display = pendentes.length ? '' : 'none';
    bannerCorrecoes.textContent = pendentes.length
      ? `⏳ ${pendentes.length} solicitação(ões) de medição aguardando aprovação do administrador — toque para abrir Aprovações`
      : '';
  }
  const dataInicio = document.getElementById('med-filter-ini')?.value || '';
  const dataFim = document.getElementById('med-filter-fim')?.value || '';
  const etapa = document.getElementById('med-filter-etapa')?.value || '';
  const empreiteiro = document.getElementById('med-filter-empreiteiro')?.value || '';
  const aprovacao = document.getElementById('med-filter-aprovacao')?.value || '';
  const view = window._medView === 'financeiro' ? 'financeiro' : 'canteiro';
  if (typeof atualizarBarraFiltrosRecolhiveis === 'function') atualizarBarraFiltrosRecolhiveis('medicao');

  const head = view === 'financeiro'
    ? '<tr><th>Serviço</th><th class="num">Valor medido</th><th class="num">Aprovado</th><th class="num">Pago</th><th class="num">A pagar</th><th>Pagamento</th><th>Fotos</th><th>Ações</th></tr>'
    : '<tr><th>Serviço</th><th>Subetapa / Equipe</th><th>Unid.</th><th class="num">Previsto</th><th class="num">Acumulado</th><th>% executado</th><th>Aprovação</th><th>Ações</th></tr>';
  safeSetInner('med-head', head);
  const titulo = document.getElementById('med-titulo');
  if (titulo) titulo.textContent = view === 'financeiro' ? 'Valor medido e pagamento' : 'Avanço por serviço';
  const descricao = document.getElementById('med-descricao');
  if (descricao) descricao.textContent = view === 'financeiro'
    ? 'Pagamento vem do Financeiro e aparece aqui somente em leitura.'
    : 'Clique na medição do serviço para editar ou adicionar as medições feitas. Medição nova nasce do orçamento.';

  if (!obra) {
    safeSetInner('med-kpis', '');
    safeSetInner('med-tbody', `<tr><td colspan="8" class="med-empty">Selecione uma obra.</td></tr>`);
    const countEl = document.getElementById('med-count');
    if (countEl) countEl.textContent = '';
    return;
  }

  const resumo = window.buildMedicaoResumo
    ? window.buildMedicaoResumo(DB, obra, { dataInicio, dataFim, etapa, empreiteiro, aprovacao })
    : { servicos: [], medicoes: [], totais: { valorMedido: 0, aAprovar: 0, aprovado: 0, rejeitado: 0, fisico: null, retrabalho: 0, count: 0 } };
  const t = resumo.totais;
  const board = window.buildOrcamentoBoard ? window.buildOrcamentoBoard(DB, { obra }) : { linhas: [] };
  const financeiroPorChave = new Map(board.linhas.map(l => [l.key, l]));
  const compMap = medicaoCompensacaoPorIdx();

  const porChave = new Map();
  (resumo.medicoes || []).forEach(m => {
    const key = window.medicaoServiceKey ? window.medicaoServiceKey(m) : '';
    if (!porChave.has(key)) porChave.set(key, []);
    porChave.get(key).push(m);
  });

  const fisicoTxt = t.fisico == null ? '—' : `${t.fisico.toFixed(1)}%`;
  const retrTxt = Number.isFinite(t.retrabalho) ? String(parseFloat(Number(t.retrabalho).toFixed(2))) : '0';
  safeSetInner('med-kpis', `
    <div class="ux-kpi"><span class="ux-kpi-label">Avanço físico acumulado</span><div class="ux-kpi-val">${fisicoTxt}</div><small>ponderado pelo orçamento</small></div>
    <div class="ux-kpi"><span class="ux-kpi-label">Medido no período</span><div class="ux-kpi-val">${fmt(t.valorMedido)}</div><small>${t.count} medição(ões)</small></div>
    <div class="ux-kpi is-warn"><span class="ux-kpi-label">A aprovar</span><div class="ux-kpi-val">${fmt(t.aAprovar)}</div><small>aguardando aprovação física</small></div>
    <div class="ux-kpi"><span class="ux-kpi-label">Retrabalho no período</span><div class="ux-kpi-val">${retrTxt}</div><small>qtd. refeita</small></div>
  `);

  const servicos = resumo.servicos || [];
  // Visão financeira: com filtro de aprovação, a tabela mostra só os serviços
  // com medições no filtro e o "Valor medido" é a soma dessas medições — o
  // acumulado histórico (s.valorAcum) ignora o filtro e era exibido cheio.
  // A visão canteiro mantém o acumulado histórico por desenho.
  const servicosVisiveis = (view === 'financeiro' && aprovacao)
    ? servicos.filter(s => (porChave.get(s.key) || []).length > 0)
    : servicos;
  safeSetInner('med-tbody', servicosVisiveis.length
    ? servicosVisiveis.map(s => {
      const medicoes = porChave.get(s.key) || [];
      const valorFiltrado = medicoes.reduce((a, m) => a + (parseFloat(m.vtotal) || 0), 0);
      const financeiro = financeiroPorChave.get(s.key) || {};
      const aprovado = medicoes
        .filter(m => (window.medicaoAprovacao ? window.medicaoAprovacao(m) : 'Aprovada') === 'Aprovada')
        .reduce((a, m) => a + parseMoney(m.vtotal), 0);
      const pago = parseMoney(financeiro.pago);
      const aPagar = parseMoney(financeiro.aPagar);
      const listaQuebraPgto = aprovacao ? medicoes : (DB.medicao || [])
        .map((m, i) => ({ ...m, _idx: i }))
        .filter(m => m && m.obra === obra && window.medicaoServiceKey
          && window.medicaoServiceKey(m) === s.key
          && (window.medicaoAprovacao ? window.medicaoAprovacao(m) : 'Aprovada') !== 'Rejeitada');
      const quebraPgto = medicaoQuebraCompensacao(listaQuebraPgto, compMap);
      const pgtoTxt = (pago > 0 || quebraPgto.compensado > 0) && aPagar > 0 ? 'Parcial'
        : aPagar <= 0 && medicoes.length && (pago > 0 || quebraPgto.compensavel > 0)
          ? (quebraPgto.compensavel > 0 ? 'Quitado' : 'Pago')
          : 'Pendente';
      const aprovLista = medicoes.map(m => window.medicaoAprovacao ? window.medicaoAprovacao(m) : 'Aprovada');
      const aprovBase = aprovLista.includes('Rejeitada') ? 'Rejeitada'
        : aprovLista.includes('Pendente') ? 'Pendente'
          : medicoes.length ? 'Aprovada' : '—';
      // Aprovar uma fracao nao aprova o servico: com saldo a executar o
      // selo e "Aprovada parcial" com fracao/percentual/saldo (historico
      // aprovado do servico, nao so o periodo filtrado).
      const aprovEx = aprovBase === 'Aprovada' && s.aprovacaoExibicao
        ? s.aprovacaoExibicao : { rotulo: aprovBase, detalhe: '', parcial: false };
      const aprov = aprovEx.rotulo;
      const aprovClass = aprov === 'Aprovada' ? 'badge-green' : aprov === 'Rejeitada' ? 'badge-red' : 'badge-orange';
      const aprovDetalheHtml = aprovEx.detalhe
        ? `<br><span class="med-muted">${medicaoEsc(aprovEx.detalhe)}</span>` : '';
      const pct = s.pct == null ? null : s.pct;
      const fill = pct == null ? 0 : Math.max(0, Math.min(100, pct));
      const over = pct != null && pct > 100;
      const pctEx = pct == null ? null : (window.medicaoPctExibicao ? window.medicaoPctExibicao(pct) : { texto: `${Math.min(100, Math.max(0, pct)).toFixed(1)}%`, over: pct > 100 });
      const acoes = `${s.temOrcamento ? `<button class="btn btn-primary btn-sm" data-key="${medicaoEsc(s.key)}" onclick="openNovaMedicaoServico(this.dataset.key)">Medir</button> ` : ''}<button class="btn btn-secondary btn-sm" data-key="${medicaoEsc(s.key)}" onclick="openMedicaoHistorico(this.dataset.key)">Histórico</button>`;
      const aguardandoAprovacao = medicaoPendenteDoServico(
        medicaoSolicitacoesPendentes(obra), s.key, obra);
      const seloAguardando = aguardandoAprovacao
        ? '<br><span class="badge badge-orange" title="Alteração enviada, aguardando decisão do administrador">Aguardando aprovação</span>'
        : '';
      const tagRevisar = medicoes.some(m => m.serviceIdReview)
        ? ' <span class="med-tag" title="Há medições ligadas a este serviço por aproximação (mesmo nome em mais de uma frente). Abra o Histórico para confirmar.">vínculo a revisar</span>'
        : '';
      const alertaPendente = medicaoPendenteAlertaHtml(obra, financeiro.empreiteiro || s.empreiteiro || '');
      // A quebra acompanha o bruto exibido: com filtro de aprovação, as
      // medições do filtro; sem filtro, o histórico acumulado do serviço.
      const listaQuebra = aprovacao ? medicoes : (DB.medicao || [])
        .map((m, i) => ({ ...m, _idx: i }))
        .filter(m => m && m.obra === obra && window.medicaoServiceKey
          && window.medicaoServiceKey(m) === s.key
          && (window.medicaoAprovacao ? window.medicaoAprovacao(m) : 'Aprovada') !== 'Rejeitada');
      const quebraHtml = medicaoQuebraHtml(medicaoQuebraCompensacao(listaQuebra, compMap));

      if (view === 'financeiro') {
        return `<tr class="med-row" data-key="${medicaoEsc(s.key)}" title="Clique para adicionar medição neste serviço" onclick="medicaoServicoClick(event, this.dataset.key)">
          <td data-label="Serviço"><b>${medicaoEsc(s.desc || '—')}</b>${tagRevisar}<br><span class="med-muted">${medicaoEsc(s.etapa || '—')}${s.subEtapa ? ` · ${medicaoEsc(s.subEtapa)}` : ''}</span>${alertaPendente ? `<br>${alertaPendente}` : ''}</td>
          <td class="num" data-label="Valor medido">${fmt(aprovacao ? valorFiltrado : s.valorAcum)}${quebraHtml}</td>
          <td class="num" data-label="Aprovado">${fmt(aprovado)}${aprov === 'Aprovada parcial' ? `<br><span class="badge badge-orange">Aprovada parcial</span>${aprovDetalheHtml}` : ''}${seloAguardando}</td>
          <td class="num" data-label="Pago">${fmt(pago)}</td>
          <td class="num" data-label="A pagar">${fmt(aPagar)}</td>
          <td data-label="Pagamento"><span class="med-tag">${pgtoTxt}</span> <span class="med-muted">(somente leitura)</span></td>
          <td data-label="Fotos">${medicaoFotosHtml(medicoes)}</td>
          <td data-label="Ações">${acoes}</td>
        </tr>`;
      }
      return `<tr class="med-row" data-key="${medicaoEsc(s.key)}" title="Clique para adicionar medição neste serviço" onclick="medicaoServicoClick(event, this.dataset.key)">
        <td data-label="Serviço"><b>${medicaoEsc(s.desc || '—')}</b>${s.temOrcamento ? '' : ' <span class="med-tag">sem orçamento</span>'}${tagRevisar}<br><span class="med-muted">${medicaoEsc(s.etapa || '—')}${s.subEtapa ? ` · ${medicaoEsc(s.subEtapa)}` : ''}</span></td>
        <td data-label="Subetapa / Equipe">${medicaoEsc(s.frente || '—')}<br><span class="med-muted">${medicaoEsc(s.empreiteiro || '—')}</span>${alertaPendente ? `<br>${alertaPendente}` : ''}</td>
        <td data-label="Unid.">${medicaoEsc(s.unid || '—')}</td>
        <td class="num" data-label="Previsto">${s.qprev || 0}</td>
        <td class="num ${s.saldo < 0 ? 'med-negative' : ''}" data-label="Acumulado">${s.qacum || 0}</td>
        <td data-label="% executado"><div class="med-progress"><div class="med-progress-bar${over ? ' is-over' : ''}"><i style="width:${fill}%"></i></div><span>${pctEx == null ? 'sem orçamento' : pctEx.texto}${pctEx && pctEx.over ? ' <span class="med-tag" title="Quantidade medida acima do previsto">acima do previsto</span>' : ''}</span></div></td>
        <td data-label="Aprovação">${aprov === '—' ? '—' : `<span class="badge ${aprovClass}">${aprov}</span>${aprovDetalheHtml}`}${seloAguardando}</td>
        <td data-label="Ações">${acoes}</td>
      </tr>`;
    }).join('')
    : `<tr><td colspan="8" class="med-empty">${(etapa || empreiteiro || aprovacao || dataInicio || dataFim) ? 'Nenhum serviço para os filtros selecionados.' : 'Nenhum serviço medido nesta obra.'}</td></tr>`);

  const countEl = document.getElementById('med-count');
  const nRevisar = (DB.medicao || []).filter(m => m && m.obra === obra && m.serviceIdReview).length;
  if (countEl) countEl.textContent = `${servicosVisiveis.length} serviço(s) · ${t.count} medição(ões) no período${nRevisar ? ` · ${nRevisar} com vínculo a revisar` : ''}`;
}
window.renderMedicao = renderMedicao;

// Ajuste lógico (Tony, 23/12/2026): é válido o orçamento passar direto
// para a medição zerada na lista. Não há botão de adicionar medição solta:
// toda medição nasce de um serviço/orçamento. Clicar no item abre o modal
// já nesse serviço para editar/adicionar as medições feitas (saveMedicao
// exige quantidade > 0 e desvia encarregado/engenheiro para aprovação).
async function openNovaMedicaoServico(key) {
  const obra = document.getElementById('med-filter-obra')?.value || '';
  const editIdxEl = document.getElementById('md-edit-idx');
  if (editIdxEl) editIdxEl.value = '-1';
  if (typeof openModal === 'function') await openModal('modal-medicao');
  const obraEl = document.getElementById('md-obra');
  if (obraEl && obra) obraEl.value = obra;
  if (typeof populateMedicaoServicos === 'function') populateMedicaoServicos();
  if (typeof populateMedicaoDatalists === 'function') populateMedicaoDatalists();
  const sel = document.getElementById('md-orc-servico');
  if (sel && key && [...sel.options].some(o => o.value === key)) sel.value = key;
  if (typeof onMedicaoServicoChange === 'function') onMedicaoServicoChange();
  const qreal = document.getElementById('md-qreal');
  if (qreal && typeof qreal.focus === 'function') qreal.focus();
}
window.openNovaMedicaoServico = openNovaMedicaoServico;

function medicaoServicoClick(event, key) {
  // Cliques em botões/campos da linha têm ação própria (Medir/Histórico).
  if (event && event.target && event.target.closest
    && event.target.closest('button, a, input, select, textarea, label')) return;
  const obra = document.getElementById('med-filter-obra')?.value || '';
  const resumo = window.buildMedicaoResumo
    ? window.buildMedicaoResumo(DB, obra)
    : { servicos: [] };
  const servico = (resumo.servicos || []).find(s => s.key === key);
  // Serviço do orçamento: clicar adiciona a medição feita. Avulso sem
  // orçamento não tem item para medir: abre o histórico para editar o que há.
  if (servico && servico.temOrcamento) openNovaMedicaoServico(key);
  else openMedicaoHistorico(key);
}
window.medicaoServicoClick = medicaoServicoClick;

function openMedicaoHistorico(key) {
  const panel = document.getElementById('med-historico');
  if (!panel) return;
  const obra = document.getElementById('med-filter-obra')?.value || '';
  const resumo = window.buildMedicaoResumo
    ? window.buildMedicaoResumo(DB, obra)
    : { servicos: [] };
  const servico = (resumo.servicos || []).find(s => s.key === key);
  const lista = (DB.medicao || [])
    .map((m, i) => ({ ...m, _idx: i }))
    .filter(m => m && m.obra === obra && window.medicaoServiceKey && window.medicaoServiceKey(m) === key)
    .sort((a, b) => (b.semana || '').localeCompare(a.semana || ''));
  const pctEx = servico && servico.pct != null
    ? (window.medicaoPctExibicao
      ? window.medicaoPctExibicao(servico.pct)
      : { texto: `${Math.min(100, Math.max(0, servico.pct)).toFixed(1)}%`, over: servico.pct > 100 })
    : null;
  const pct = pctEx ? pctEx.texto : 'sem orçamento';
  const compMap = medicaoCompensacaoPorIdx();
  const alertaPendente = medicaoPendenteAlertaHtml(
    obra, servico?.empreiteiro || (lista[0] && lista[0].equipe) || '');

  panel.style.display = '';
  panel.innerHTML = `
    <div class="med-history-head">
      <div>
        <b>Histórico do serviço</b>
        <span>${medicaoEsc(servico?.etapa || '—')} · ${medicaoEsc(servico?.desc || 'Serviço')}</span>
      </div>
      <div>${servico && servico.temOrcamento ? `<button class="btn btn-primary btn-sm" data-key="${medicaoEsc(key)}" onclick="openNovaMedicaoServico(this.dataset.key)">Adicionar medição</button> ` : ''}<button class="btn btn-secondary btn-sm" onclick="closeMedicaoHistorico()">Fechar</button></div>
    </div>
    <div class="med-history-summary">
      <div><span>Previsto</span><b>${servico ? servico.qprev : 0} ${medicaoEsc(servico?.unid || '')}</b></div>
      <div><span>Acumulado</span><b>${servico ? servico.qacum : 0}</b></div>
      <div><span>Saldo</span><b>${servico ? servico.saldo : 0}</b></div>
      <div><span>Executado</span><b>${pct}${pctEx && pctEx.over ? ' <span class="med-tag" title="Quantidade medida acima do previsto">acima do previsto</span>' : ''}</b></div>
      <div><span>Valor medido</span><b>${fmt(servico ? servico.valorAcum : 0)}</b></div>
    </div>
    ${alertaPendente ? `<div class="med-pendente-linha">${alertaPendente}</div>` : ''}
    <div class="table-wrap med-history-wrap">
      <table class="med-history-table">
        <thead><tr><th>Data</th><th>Qtd. atual</th><th>Acum.</th><th>Valor</th><th>Equipe</th><th>Aprovação</th><th>Pagamento</th><th>Evidências</th><th>Obs.</th><th>Ações</th></tr></thead>
        <tbody>${lista.length ? lista.map(m => {
    const photos = Array.isArray(m.photos) ? m.photos.filter(Boolean) : (m.photoUrl ? [m.photoUrl] : []);
    const aprovMed = window.medicaoAprovacao ? window.medicaoAprovacao(m) : 'Aprovada';
    const correcaoPendente = medicaoSolicitacoesPendentes(obra)
      .some(ap => Number(ap.payload && ap.payload.indice) === m._idx);
    return `<tr>
            <td data-label="Data">${medicaoEsc(fmtDate(m.semana || m.data))}${m.serviceIdReview ? '<br><span class="med-tag" title="Ligada a este serviço por aproximação">vínculo a revisar</span>' : ''}</td>
            <td class="num" data-label="Qtd. atual">${m.qreal || 0}</td>
            <td class="num" data-label="Acum.">${m.qacum || ((parseFloat(m.qant) || 0) + (parseFloat(m.qreal) || 0))}</td>
            <td class="num" data-label="Valor">${fmt(m.vtotal || 0)}${medicaoQuebraHtml(medicaoQuebraCompensacao([m], compMap))}</td>
            <td data-label="Equipe">${medicaoEsc(m.equipe || '—')}</td>
            <td data-label="Aprovação">${(() => { const ex = aprovMed === 'Aprovada' && servico && servico.aprovacaoExibicao ? servico.aprovacaoExibicao : { rotulo: aprovMed, detalhe: '' }; return medicaoEsc(ex.rotulo) + (ex.detalhe ? `<br><span class="med-muted">${medicaoEsc(ex.detalhe)}</span>` : ''); })()}${correcaoPendente ? '<br><span class="med-tag" title="Alteração submetida, aguardando decisão do administrador">Aguardando aprovação</span>' : ''}</td>
            <td data-label="Pagamento">${medicaoEsc(medicaoPgtoExibicao(m, compMap.get(m._idx)))}</td>
            <td data-label="Evidências">${photos.length
        ? `<div class="med-history-photos">
            ${photos.slice(0, 3).map((u, i) => {
              const legenda = medicaoPhotoCaption(m, i, photos.length);
              return `<div class="med-history-photo"><img class="med-history-thumb" src="${medicaoEsc(u)}" alt="${medicaoEsc(legenda)}" title="${medicaoEsc(legenda)}" onclick="openMedicaoFotos(${m._idx}, ${i})"><span class="med-history-photo-caption">${medicaoEsc(legenda)}</span></div>`;
            }).join('')}
            ${photos.length > 3 ? `<button type="button" class="med-history-photo-more" onclick="openMedicaoFotos(${m._idx})" title="Ver todas as fotos">+${photos.length - 3}</button>` : ''}
          </div>`
        : '—'}</td>
            <td data-label="Obs.">${medicaoEsc(m.obs || '—')}</td>
            <td data-label="Ações"><div class="med-actions">
              ${medicaoPapelSessao() === 'admin' || medicaoPapelSessao() === 'super_admin' ? `
              ${aprovMed !== 'Aprovada' ? `<button class="btn btn-secondary btn-sm" onclick="setMedicaoAprovacao(${m._idx},'Aprovada')">Aprovar</button>` : ''}
              ${aprovMed !== 'Rejeitada' ? `<button class="btn btn-secondary btn-sm" onclick="setMedicaoAprovacao(${m._idx},'Rejeitada')">Rejeitar</button>` : ''}` : ''}
              ${m.serviceIdReview ? `<button class="btn btn-secondary btn-sm" onclick="confirmMedicaoVinculo(${m._idx})">Confirmar vínculo</button>` : ''}
              <button class="btn btn-secondary btn-sm" onclick="editMedicao(${m._idx})">Editar</button>
              <button class="btn btn-danger btn-sm" onclick="deleteItem('medicao',${m._idx})">Excluir</button>
            </div></td>
          </tr>`;
  }).join('') : '<tr><td colspan="10" class="med-empty">Nenhuma medição registrada para este serviço.</td></tr>'}</tbody>
      </table>
    </div>
  `;
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
window.openMedicaoHistorico = openMedicaoHistorico;

function closeMedicaoHistorico() {
  const panel = document.getElementById('med-historico');
  if (panel) {
    panel.style.display = 'none';
    panel.innerHTML = '';
  }
}
window.closeMedicaoHistorico = closeMedicaoHistorico;

function medicaoRowClick(event, idx) {
  // Cliques em botões, links ou campos da linha não abrem a galeria.
  if (event && event.target && event.target.closest('button, a, input, select, textarea, label')) return;
  openMedicaoFotos(idx);
}
window.medicaoRowClick = medicaoRowClick;

function medicaoPhotoList(m) {
  if (!m) return [];
  return Array.isArray(m.photos) && m.photos.length ? m.photos.filter(Boolean) : (m.photoUrl ? [m.photoUrl] : []);
}

/** A legenda da foto vem da descrição do serviço medido. */
function medicaoPhotoCaption(m, index = 0, total = 1) {
  const desc = String((m && (m.servico || m.etapa)) || '').trim() || 'Medição';
  return total > 1 ? `${desc} · Foto ${index + 1}/${total}` : desc;
}
window.medicaoPhotoCaption = medicaoPhotoCaption;

function openMedicaoFotos(idx, startIndex = 0) {
  const m = DB.medicao[idx];
  if (!m) return;
  const photos = medicaoPhotoList(m);
  if (!photos.length) { toast('Nenhuma foto registrada nesta medição.', 'error'); return; }
  const index = Math.max(0, Math.min(Number(startIndex) || 0, photos.length - 1));
  window._medicaoGallery = {
    photos,
    index,
    title: `${m.etapa || 'Medição'} · ${m.servico || 'Serviço'}`,
    meta: [fmtDate(m.semana || m.data), m.equipe].filter(Boolean).join(' · '),
    heading: 'Evidências da medição',
    label: 'Fotos da medição',
    captionFn: (i, total) => medicaoPhotoCaption(m, i, total)
  };
  renderMedicaoGallery();
  document.addEventListener('keydown', medicaoGalleryKeydown);
}
window.openMedicaoFotos = openMedicaoFotos;

function renderMedicaoGallery() {
  const g = window._medicaoGallery;
  if (!g) return;
  let overlay = document.getElementById('med-photo-modal');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'med-photo-modal';
    overlay.className = 'med-gallery-overlay';
    overlay.onclick = (e) => { if (e.target === overlay) closeMedicaoGallery(); };
    document.body.appendChild(overlay);
  }
  const total = g.photos.length;
  const current = g.photos[g.index] || '';
  const legenda = typeof g.captionFn === 'function' ? g.captionFn(g.index, total) : '';
  overlay.innerHTML = `
    <div class="med-gallery-box" role="dialog" aria-modal="true" aria-label="${medicaoEsc(g.label || 'Fotos da medição')}">
      <div class="med-gallery-head">
        <div>
          <b>${medicaoEsc(g.heading || 'Evidências da medição')}</b>
          <span>${medicaoEsc(g.title)}${g.meta ? ` — ${medicaoEsc(g.meta)}` : ''}</span>
        </div>
        <button type="button" class="med-gallery-close" onclick="closeMedicaoGallery()" title="Fechar" aria-label="Fechar"><span class="material-symbols-outlined md-18">close</span></button>
      </div>
      <div class="med-gallery-stage">
        ${total > 1 ? '<button type="button" class="med-gallery-nav prev" onclick="medicaoGalleryNav(-1)" title="Foto anterior" aria-label="Foto anterior">‹</button>' : ''}
        <img src="${medicaoEsc(current)}" alt="${medicaoEsc(legenda || `Evidência ${g.index + 1} de ${total}`)}" data-photo="${medicaoEsc(current)}" onclick="openLightbox(this.dataset.photo)">
        ${total > 1 ? '<button type="button" class="med-gallery-nav next" onclick="medicaoGalleryNav(1)" title="Próxima foto" aria-label="Próxima foto">›</button>' : ''}
      </div>
      ${legenda ? `<div class="med-gallery-caption">${medicaoEsc(legenda)}</div>` : ''}
      <div class="med-gallery-count">Foto ${g.index + 1} de ${total}</div>
      ${total > 1 ? `<div class="med-gallery-thumbs">${g.photos.map((u, i) =>
    `<img src="${medicaoEsc(u)}" alt="Miniatura ${i + 1}" title="${medicaoEsc(typeof g.captionFn === 'function' ? g.captionFn(i, total) : `Foto ${i + 1}`)}" class="${i === g.index ? 'active' : ''}" onclick="medicaoGallerySelect(${i})">`
  ).join('')}</div>` : ''}
    </div>
  `;
  overlay.classList.add('open');
}
window.renderMedicaoGallery = renderMedicaoGallery;

function medicaoGalleryNav(delta) {
  const g = window._medicaoGallery;
  if (!g || g.photos.length < 2) return;
  g.index = (g.index + delta + g.photos.length) % g.photos.length;
  renderMedicaoGallery();
}
window.medicaoGalleryNav = medicaoGalleryNav;

function medicaoGallerySelect(i) {
  const g = window._medicaoGallery;
  if (!g || !g.photos[i]) return;
  g.index = i;
  renderMedicaoGallery();
}
window.medicaoGallerySelect = medicaoGallerySelect;

function closeMedicaoGallery() {
  const overlay = document.getElementById('med-photo-modal');
  if (overlay) {
    overlay.classList.remove('open');
    overlay.innerHTML = '';
  }
  window._medicaoGallery = null;
  document.removeEventListener('keydown', medicaoGalleryKeydown);
}
window.closeMedicaoGallery = closeMedicaoGallery;

function medicaoGalleryKeydown(e) {
  if (!window._medicaoGallery) return;
  if (e.key === 'Escape') closeMedicaoGallery();
  else if (e.key === 'ArrowLeft') medicaoGalleryNav(-1);
  else if (e.key === 'ArrowRight') medicaoGalleryNav(1);
}

async function setMedicaoAprovacao(idx, status) {
  const m = DB.medicao[idx];
  if (!m) return;
  // Validar medição é do administrador: encarregado/engenheiro submete,
  // admin aprova/rejeita. A matriz de permissões não delega isto; as
  // rules também barram a mudança do campo por não-admin.
  const papelValidacao = medicaoPapelSessao();
  if (papelValidacao !== 'admin' && papelValidacao !== 'super_admin') {
    toast('Só o administrador pode aprovar ou rejeitar medição.', 'error');
    return;
  }
  const historico = document.getElementById('med-historico');
  const atualizarHistorico = Boolean(historico && historico.style.display !== 'none');
  const chave = window.medicaoServiceKey ? window.medicaoServiceKey(m) : '';
  // Rejeitar medição já compensada reverte a compensação (branch 5): o
  // pendente volta, o líquido em caixa é estornado e reaprovar depois não
  // ressuscita o desconto velho — a próxima baixa compensa de novo contra
  // o pendente atual. A confirmação diz os valores.
  const compensadoRejeicao = status === 'Rejeitada' ? Math.max(0, parseMoney(m.compensado)) : 0;
  const caixaRejeicao = compensadoRejeicao > 0 && (m.pgtoStatus === 'Pago' || m.pgtoStatus === 'Quitado')
    ? Math.max(0, parseMoney(m.valpago)) : 0;
  const caixaParcialRejeicao = compensadoRejeicao > 0 && m.pgtoStatus === 'Parcial'
    ? Math.max(0, parseMoney(m.valpago)) : 0;
  const mensagemRejeicao = compensadoRejeicao > 0
    ? `Rejeitar esta medição? Ela deixa de contar como custo e como avanço físico, `
      + `os ${fmt(compensadoRejeicao)} de adiantamento já compensados voltam a ficar pendentes`
      + `${caixaRejeicao > 0 ? ` e o líquido pago em caixa (${fmt(caixaRejeicao)}) é estornado` : ''}`
      + `${caixaParcialRejeicao > 0 ? `; o caixa parcial já entregue (${fmt(caixaParcialRejeicao)}) permanece registrado` : ''}.`
    : 'Rejeitar esta medição? Ela deixa de contar como custo e como avanço físico.';
  if (status === 'Rejeitada' && !await confirmarAcao({ titulo: 'Rejeitar medição', mensagem: mensagemRejeicao, rotuloConfirmar: 'Rejeitar', destrutivo: true })) return;
  let user = {};
  try { user = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}'); } catch (e) { }
  if (status === 'Rejeitada' && typeof window.reverterCompensacaoMedicao === 'function') {
    window.reverterCompensacaoMedicao(m);
  }
  m.aprovacao = status;
  m.aprovadoPor = user.name || m.aprovadoPor || '';
  m.aprovadoEm = getTodayBR();
  // Aprovação pendente não compensava: se já havia pagamento parcial em
  // caixa, aprovar é o ato que registra a compensação (fila respeitada).
  // Medição antiga paga pelo bruto sem campo não é reescrita.
  if (status === 'Aprovada' && typeof window.aplicarCompensacaoMedicao === 'function') {
    if (m.pgtoStatus === 'Parcial') {
      window.aplicarCompensacaoMedicao(DB, m, {
        excludeIdx: idx, parcial: true, caixaTotal: parseMoney(m.valpago),
        caixaAntes: parseMoney(m.valpago)
      });
    } else if ((m.pgtoStatus === 'Pago' || m.pgtoStatus === 'Quitado')
      && (m.compensado != null
        || (parseMoney(m.valpago) > 0 && parseMoney(m.valpago) < parseMoney(m.vtotal)))) {
      window.aplicarCompensacaoMedicao(DB, m, {
        excludeIdx: idx, caixaAntes: parseMoney(m.valpago), caixaAgora: 0
      });
    }
  }
  window.carimbarAlteracao?.(m);
  await persistDB();
  renderMedicao();
  if (atualizarHistorico && chave) openMedicaoHistorico(chave);
  if (typeof renderFinanceiro === 'function') renderFinanceiro();
  if (typeof renderDashboard === 'function') renderDashboard();
  toast(`Medição ${status.toLowerCase()}!`);
}
window.setMedicaoAprovacao = setMedicaoAprovacao;

// Confirma que o serviço ligado a esta medição está certo (some o aviso "vínculo a revisar").
async function confirmMedicaoVinculo(idx) {
  const m = DB.medicao[idx];
  if (!m) return;
  const historico = document.getElementById('med-historico');
  const atualizarHistorico = Boolean(historico && historico.style.display !== 'none');
  const chave = window.medicaoServiceKey ? window.medicaoServiceKey(m) : '';
  delete m.serviceIdReview;
  window.carimbarAlteracao?.(m);
  await persistDB();
  renderMedicao();
  if (atualizarHistorico && chave) openMedicaoHistorico(chave);
  toast('Vínculo confirmado!');
}
window.confirmMedicaoVinculo = confirmMedicaoVinculo;

// ---------- Modal de medição ----------
function medicaoSessionName() {
  try {
    const u = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
    return u.name || '';
  } catch (e) { return ''; }
}

function medicaoLinhaOrcamento(key) {
  if (!key) return null;
  const obra = document.getElementById('md-obra')?.value || '';
  const linhas = medicaoBudgetLines(obra);
  return linhas.find(o => (window.budgetServiceKey ? window.budgetServiceKey(o) : '') === key) || null;
}

function populateMedicaoServicos() {
  const sel = document.getElementById('md-orc-servico');
  if (!sel) return;
  const obra = document.getElementById('md-obra')?.value || '';
  const actual = sel.value;
  const linhas = medicaoBudgetLines(obra);
  sel.innerHTML = '<option value="">— Selecione o serviço do orçamento —</option>' + linhas.map(o => {
    const key = window.budgetServiceKey ? window.budgetServiceKey(o) : '';
    const sub = o.subEtapa || o.subetapa ? ` · ${o.subEtapa || o.subetapa}` : '';
    const equipe = o.empreiteiro || o.equipe ? ` · ${o.empreiteiro || o.equipe}` : '';
    const label = `${o.etapa || 'Sem etapa'}${sub} — ${o.desc || 'Serviço'}${equipe}`;
    return `<option value="${medicaoEsc(key)}">${medicaoEsc(label)}</option>`;
  }).join('');
  if (actual && [...sel.options].some(o => o.value === actual)) sel.value = actual;
}

function populateMedicaoDatalists() {
  const obra = document.getElementById('md-obra')?.value || '';
  const etapas = new Set(['Fundação', 'Estrutura', 'Alvenaria', 'Acabamento', 'Instalações']);
  medicaoBudgetLines(obra).forEach(o => { if (o.etapa) etapas.add(o.etapa); });
  (DB.medicao || []).filter(m => m && m.obra === obra).forEach(m => { if (m.etapa) etapas.add(m.etapa); });

  const frentes = new Set();
  (DB.medicao || []).filter(m => m && m.obra === obra).forEach(m => { if (m.frente) frentes.add(m.frente); });

  const equipes = new Set();
  // Só equipes/nomes vinculados à obra selecionada — nunca o cadastro inteiro.
  trabalhadoresDaObraTela(obra).forEach(t => {
    if (t.equipe && t.equipe !== 'Própria') equipes.add(t.equipe);
    if (t.nome) equipes.add(t.nome);
  });
  (DB.medicao || []).filter(m => m && m.obra === obra).forEach(m => { if (m.equipe) equipes.add(m.equipe); });
  (DB.almocos || []).filter(a => a && a.obra === obra).forEach(a => { if (a.empreiteiro) equipes.add(a.empreiteiro); });

  const fill = (id, values) => {
    const dl = document.getElementById(id);
    if (dl) dl.innerHTML = [...values].sort((a, b) => a.localeCompare(b)).map(v => `<option value="${medicaoEsc(v)}">`).join('');
  };
  fill('md-etapas-list', etapas);
  fill('md-frentes-list', frentes);
  fill('md-equipes-list', equipes);
}

function medicaoSetInfo(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value || '—';
}

function onMedicaoObraChange() {
  populateMedicaoServicos();
  populateMedicaoDatalists();
  const sel = document.getElementById('md-orc-servico');
  if (sel) sel.value = '';
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  set('md-orc-key', '');
  set('md-servico', '');
  onMedicaoServicoChange();
}
window.onMedicaoObraChange = onMedicaoObraChange;

function onMedicaoServicoChange() {
  const key = document.getElementById('md-orc-servico')?.value || '';
  const line = medicaoLinhaOrcamento(key);
  const avulsoGrp = document.getElementById('md-servico-avulso-grp');
  const avulsoDados = document.getElementById('md-avulso-dados');
  const hint = document.getElementById('md-orc-hint');
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value ?? ''; };
  set('md-orc-key', line ? key : '');

  if (line) {
    if (avulsoGrp) avulsoGrp.style.display = 'none';
    if (avulsoDados) avulsoDados.style.display = 'none';
    set('md-servico', line.desc || '');
    set('md-unid', line.unid || '');
    set('md-qprev', line.qtd || '');
    const vunit = Number(line.vunit) > 0
      ? line.vunit
      : (Number(line.qtd) > 0 && Number(line.vtotal) > 0 ? Number(line.vtotal) / Number(line.qtd) : 0);
    setMoneyInput('md-vunit', vunit);
    medicaoSetInfo('md-info-etapa', line.etapa);
    medicaoSetInfo('md-info-subetapa', line.subEtapa || line.subetapa);
    medicaoSetInfo('md-info-equipe', line.empreiteiro || line.equipe);
    medicaoSetInfo('md-info-unid', line.unid);
    if (hint) hint.textContent = `Herança do orçamento: ${line.etapa || 'Sem etapa'}${line.subEtapa ? ` · ${line.subEtapa}` : ''}. Etapa, equipe, unidade e valores não são digitados aqui.`;
  } else {
    if (avulsoGrp) avulsoGrp.style.display = '';
    if (avulsoDados) avulsoDados.style.display = '';
    set('md-unid', '');
    set('md-qprev', '');
    set('md-vunit', '');
    medicaoSetInfo('md-info-etapa', '—');
    medicaoSetInfo('md-info-subetapa', '—');
    medicaoSetInfo('md-info-equipe', '—');
    medicaoSetInfo('md-info-unid', '—');
    if (hint) hint.textContent = 'Selecione o serviço do orçamento: medição nova nasce dele. Campos avulsos só aparecem editando medição antiga sem vínculo.';
  }
  updateMedicaoAnterior();
}
window.onMedicaoServicoChange = onMedicaoServicoChange;

function updateMedicaoAnterior() {
  const idx = parseEditIdx(document.getElementById('md-edit-idx')?.value);
  const obra = document.getElementById('md-obra')?.value || '';
  const serviceId = document.getElementById('md-orc-key')?.value || '';
  const servico = document.getElementById('md-servico')?.value || '';
  const qant = window.medicaoQuantidadeAnterior
    ? window.medicaoQuantidadeAnterior(DB, { obra, serviceId, servico, excludeIdx: idx })
    : 0;
  const el = document.getElementById('md-qant');
  if (el) el.value = qant;
  recalcMedicao();
  renderMedicaoPhotoPreview(); // mantém as legendas sincronizadas com a descrição do serviço
}
window.updateMedicaoAnterior = updateMedicaoAnterior;

function recalcMedicao() {
  const num = (id) => parseFloat(document.getElementById(id)?.value) || 0;
  const qprev = num('md-qprev');
  const qant = num('md-qant');
  const qreal = num('md-qreal');
  const vunit = parseMoney(document.getElementById('md-vunit')?.value);
  const qacum = qant + qreal;
  const saldo = qprev - qacum;
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  set('md-qacum', qacum);
  set('md-qsaldo', saldo);
  set('md-avanco', qprev > 0 ? (qacum / qprev * 100).toFixed(1) : '');
  set('md-vtotal', formatMoneyBR(qreal * vunit));
  if (typeof window.syncValpagoPorStatus === 'function') window.syncValpagoPorStatus('md');
}
window.recalcMedicao = recalcMedicao;

function syncMedicaoRetrabalho() {
  const el = document.getElementById('md-retr-qtd');
  if (!el) return;
  const qtd = parseFloat(el.value) || 0;
  // Quantidade de retrabalho nunca e negativa.
  if (qtd < 0) el.value = '0';
  // Compatibilidade: o select md-retr (Sim/Nao) nao existe no modal atual;
  // se voltar a existir, acompanha a quantidade digitada.
  const sel = document.getElementById('md-retr');
  if (sel) sel.value = qtd > 0 ? 'Sim' : 'Não';
}
window.syncMedicaoRetrabalho = syncMedicaoRetrabalho;

function medicaoFormDescription() {
  return (document.getElementById('md-servico')?.value || '').trim() || 'Medição';
}

function renderMedicaoPhotoPreview() {
  const box = document.getElementById('md-photo-preview');
  if (!box) return;
  const photos = Array.isArray(window._medicaoPhotos) ? window._medicaoPhotos : [];
  box.style.display = photos.length ? 'grid' : 'none';
  box.innerHTML = photos.map((u, i) => {
    const legenda = medicaoPhotoCaption({ servico: medicaoFormDescription() }, i, photos.length);
    return `<div class="md-photo-card">
      <img src="${medicaoEsc(u)}" alt="${medicaoEsc(legenda)}" data-photo="${medicaoEsc(u)}" onclick="openLightbox(this.dataset.photo)" title="Clique para ampliar" loading="lazy">
      <button type="button" class="md-photo-remove" onclick="removeMedicaoPhoto(${i})" title="Remover foto ${i + 1}" aria-label="Remover foto ${i + 1}"><span class="material-symbols-outlined md-16">close</span></button>
      <span class="md-photo-caption" title="${medicaoEsc(legenda)}">${medicaoEsc(legenda)}</span>
    </div>`;
  }).join('');
}
window.renderMedicaoPhotoPreview = renderMedicaoPhotoPreview;

function removeMedicaoPhoto(idx) {
  if (!Array.isArray(window._medicaoPhotos)) return;
  window._medicaoPhotos.splice(idx, 1);
  const fileInput = document.getElementById('md-photos-input');
  if (fileInput) fileInput.value = '';
  renderMedicaoPhotoPreview();
}
window.removeMedicaoPhoto = removeMedicaoPhoto;

async function handleMedicaoPhotos(input) {
  const files = Array.from(input.files || []);
  if (!files.length) return;
  if (!Array.isArray(window._medicaoPhotos)) window._medicaoPhotos = [];
  const room = Math.max(0, 6 - window._medicaoPhotos.length);
  const selected = files.slice(0, room);
  if (files.length > room) toast(`Limite de 6 fotos por medição. ${files.length - room} arquivo(s) ignorado(s).`, 'error');

  const optimizer = window.optimizeImageFile || (typeof optimizeImageFile === 'function' ? optimizeImageFile : null);

  for (const rawFile of selected) {
    toast('Otimizando foto...', 'info');
    try {
      const { file: optimizedFile, dataUrl } = optimizer
        ? await optimizer(rawFile, { maxDim: 1280, quality: 0.75 })
        : { file: rawFile, dataUrl: null };

      let url = '';
      try {
        url = await uploadEvidenceFile(optimizedFile || rawFile);
      } catch (storageErr) {
        console.warn('Storage indisponível para medição, usando foto otimizada:', storageErr);
        if (dataUrl) {
          url = dataUrl;
        } else {
          throw storageErr;
        }
      }
      window._medicaoPhotos.push(url);
      renderMedicaoPhotoPreview();
    } catch (err) {
      console.error('Upload Error:', err);
      toast(`${uploadErrorMessage(err)} (${err.code || 'Ver console'})`, 'error');
      break;
    }
  }
  input.value = '';
  if (window._medicaoPhotos.length) toast(`${window._medicaoPhotos.length} foto(s) anexada(s) com legenda do serviço.`, 'success');
}
window.handleMedicaoPhotos = handleMedicaoPhotos;

// ==================== ADMINISTRAÇÃO ====================
// Lista de usuarios vazia nao e erro de carregamento: o cadastro nao cria a
// lista `usuarios` e o admin da conta nunca entra nela (o sentinel de
// auth_core.js pula admins), entao toda conta nova cairia no texto de erro.
// Com a lista vazia, mostra o usuario da sessao (somente leitura) ou um
// estado vazio honesto. Nao grava nada: nao muda convite, edicao ou exclusao.
function htmlUsuariosVazio() {
  let usuarioSessao = null;
  try { usuarioSessao = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}'); } catch (e) { /* sem sessao */ }
  if (usuarioSessao && usuarioSessao.email) {
    const papel = usuarioSessao.role || 'admin';
    return `<tr>
        <td data-label="E-mail do Usuário"><b>${usuarioSessao.email}</b></td><td data-label="Nome Completo">${usuarioSessao.name || ''}</td>
        <td data-label="Nível de Acesso (Perfil)"><span class="badge ${papel === 'admin' ? 'badge-red' : papel === 'rh' ? 'badge-purple' : papel === 'engenheiro' ? 'badge-blue' : papel === 'pendente' ? 'badge-orange' : 'badge-green'}">${papel === 'rh' ? 'RH' : papel.toUpperCase()}</span></td>
        <td><span style="color:var(--text3)">Sessão atual</span></td>
      </tr>`;
  }
  return '<tr><td colspan="4">Nenhum usuário cadastrado.</td></tr>';
}

function renderAdmin() {
  if (DB.config) {
    const cfg = DB.config;
    safeSetValue('cfg-empresa', cfg.nomeEmpresa || '');
    safeSetValue('cfg-tema', cfg.tema || 'dark');
    safeSetValue('cfg-slug', cfg.slug || '');
    safeSetValue('cfg-logo-url', cfg.logoUrl || '');
    const marcaApp = document.getElementById('cfg-marca-app');
    const marcaRel = document.getElementById('cfg-marca-relatorios');
    if (marcaApp) marcaApp.checked = cfg.marcaDaguaApp === true;
    if (marcaRel) marcaRel.checked = cfg.marcaDaguaRelatorios === true;

    const cfgClt = document.getElementById('cfg-clt-encargos');
    if (cfgClt) {
      cfgClt.value = cfg.encargosPatronaisPct != null
        ? cfg.encargosPatronaisPct
        : (window.CLT_ENCARGOS_PATRONAIS_PADRAO_PCT ?? 28.8);
    }
    if (cfg.logoUrl) {
      safeSetStyle('cfg-logo-preview', 'display', 'block');
      const previewImg = document.querySelector('#cfg-logo-preview img');
      if (previewImg) previewImg.src = cfg.logoUrl;
    }
  }

  safeSetInner('usuarios-tbody', (DB.usuarios && DB.usuarios.length)
    ? DB.usuarios.map((u, i) => `<tr>
        <td data-label="E-mail do Usuário"><b>${u.email || u.username}</b></td><td data-label="Nome Completo">${u.name}${u.acessoObras === 'especificas' ? ` <span class="badge badge-orange" title="Acesso restrito às obras designadas">${(u.obrasPermitidas || []).length} obra(s)</span>` : ''}</td>
        <td data-label="Nível de Acesso (Perfil)"><span class="badge ${u.role === 'admin' ? 'badge-red' : u.role === 'rh' ? 'badge-purple' : u.role === 'engenheiro' ? 'badge-blue' : u.role === 'pendente' ? 'badge-orange' : 'badge-green'}">${u.role === 'rh' ? 'RH' : u.role.toUpperCase()}</span></td>
        <td>
           <button class="btn btn-secondary btn-sm" onclick="editUsuario(${i})" title="Editar usuário" aria-label="Editar usuário" style="margin-right:8px"><span class="material-symbols-outlined md-16">edit</span> Editar</button>
           <button class="btn btn-danger btn-sm" onclick="deleteUsuario(${i})">Excluir</button>
        </td>
      </tr>`).join('')
    : htmlUsuariosVazio());

  if (typeof renderBillingSection === 'function') renderBillingSection();
  if (typeof window.renderWhatsappAdmin === 'function') window.renderWhatsappAdmin();
  if (typeof window.renderPermissoesAdmin === 'function') window.renderPermissoesAdmin();
}

// ==================== FOTOS (RELATÓRIO FOTOGRÁFICO) ====================
function renderFotos() {
  const obraFilter = document.getElementById('fotos-obra-filter');
  if (typeof popularFiltroObra === 'function') popularFiltroObra('fotos-obra-filter');
  const selectedObra = typeof obraFiltroTela === 'function'
    ? obraFiltroTela('fotos-obra-filter') : (obraFilter ? obraFilter.value : '');
  const origemFilter = document.getElementById('fotos-origem-filter') ? document.getElementById('fotos-origem-filter').value : '';

  let allPhotos = [];

  // 1. Coleta das Tarefas
  (DB.tarefas || []).forEach(t => {
    const rawPhotos = taskPhotoList(t);
    rawPhotos.forEach((url, i) => {
      allPhotos.push({
        url,
        legenda: taskPhotoCaption(t, i, rawPhotos.length),
        obra: t.obra,
        origem: 'Tarefa',
        cod: t.cod || 'TF',
        desc: t.desc || 'Tarefa',
        etapa: t.etapa || '',
        frente: t.frente || '',
        status: t.status || 'A fazer',
        data: t.conclusao || t.prazo || t.criacao || ''
      });
    });
  });

  // 2. Coleta das Medições (suporta múltiplas fotos e o formato antigo)
  const exibicaoFotoPorServico = new Map();
  [...new Set((DB.medicao || []).map(m => m && m.obra).filter(Boolean))].forEach(codObra => {
    const r = window.buildMedicaoResumo ? window.buildMedicaoResumo(DB, codObra) : { servicos: [] };
    (r.servicos || []).forEach(sv => exibicaoFotoPorServico.set(`${codObra}|${sv.key}`, sv.aprovacaoExibicao));
  });
  (DB.medicao || []).forEach(m => {
    const rawPhotos = medicaoPhotoList(m);
    rawPhotos.forEach((url, i) => {
      allPhotos.push({
        url,
        legenda: medicaoPhotoCaption(m, i, rawPhotos.length),
        obra: m.obra,
        origem: 'Medição',
        cod: m.cod || 'MED',
        desc: m.servico || m.etapa || 'Medição',
        etapa: m.etapa || '',
        frente: m.frente || '',
        status: (() => {
          const base = window.medicaoAprovacao ? window.medicaoAprovacao(m) : (m.aprovacao || 'Aprovada');
          const ex = window.medicaoServiceKey
            ? exibicaoFotoPorServico.get(`${m.obra}|${window.medicaoServiceKey(m)}`) : null;
          return base === 'Aprovada' && ex ? ex.rotulo : base;
        })(),
        data: m.semana || m.data || ''
      });
    });
  });

  // 3. Coleta das fotos de obra enviadas pelo WhatsApp (bot)
  (DB.fotos_obra || []).forEach(f => {
    if (!f || !f.url) return;
    allPhotos.push({
      url: f.url,
      legenda: f.legenda || 'Foto da obra',
      obra: f.obra,
      origem: 'WhatsApp',
      cod: 'WA',
      desc: f.legenda || 'Foto da obra',
      etapa: '',
      frente: '',
      status: f.autorNome ? `por ${f.autorNome}` : 'WhatsApp',
      data: f.data || ''
    });
  });

  // Filtragem
  if (selectedObra) {
    allPhotos = allPhotos.filter(p => p.obra === selectedObra);
  }
  if (origemFilter) {
    allPhotos = allPhotos.filter(p => p.origem === origemFilter);
  }

  // Ordenação segura por data (mais recentes primeiro)
  allPhotos.sort((a, b) => {
    const da = a.data ? String(a.data) : '';
    const db = b.data ? String(b.data) : '';
    return db.localeCompare(da);
  });

  const grid = document.getElementById('fotos-grid');
  if (!grid) return;

  grid.innerHTML = allPhotos.length
    ? allPhotos.map(p => `
      <div class="photo-card" data-photo="${auditEsc(p.url)}" onclick="openLightbox(this.dataset.photo)">
        <img src="${p.url}" class="photo-card-img" alt="${auditEsc(p.legenda || p.desc)}" loading="lazy" onerror="this.onerror=null;this.style.opacity='0.5'">
        <div class="photo-card-info">
          <div class="photo-card-title" title="${auditEsc(p.legenda || p.desc)}">${auditEsc(p.legenda || p.desc)}</div>
          <div class="photo-card-meta">
            <span>${auditEsc(obName(p.obra))} · <b style="color:var(--accent)">${auditEsc(p.origem)}</b></span>
            <span>${p.data ? fmtDate(p.data) : '—'}</span>
          </div>
          ${p.etapa ? `<div style="font-size:11px; color:var(--text3); margin-top:4px;">${auditEsc(p.etapa)}${p.frente ? ' / ' + auditEsc(p.frente) : ''} · <span class="badge ${p.status === 'Concluída' ? 'badge-green' : 'badge-gray'}" style="font-size:10px;">${auditEsc(p.status)}</span></div>` : ''}
        </div>
      </div>
    `).join('')
    : '<div style="color:var(--text3); padding: 40px; text-align: center; grid-column: 1/-1;"><span class="material-symbols-outlined md-18" style="vertical-align:middle;">photo_camera</span> Nenhuma foto ou evidência encontrada para esta consulta.</div>';
}

// SaaS: renderBilling é fornecida por renderBillingSection() em data_core.js
// Mantém alias para compatibilidade de chamadas legadas
function renderBilling() {
  if (typeof renderBillingSection === 'function') renderBillingSection();
}

// startKiwifyCheckout é fornecida por js/plans.js (window.startKiwifyCheckout)
// Removida duplicata local para evitar sobrescrita

// ==================== SUPER ADMIN (MASTER) ====================
// Tudo que vem do banco (nome da empresa, slug, e-mail, IDs) é digitado por usuários de fora:
// aqui nunca entra em innerHTML/onclick sem escape, senão vira XSS contra o Master.
function _escMaster(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// Argumento de string para onclick="fn(...)": literal JS seguro, depois escapado para atributo HTML.
function _jsArgMaster(v) {
  return _escMaster(JSON.stringify(String(v == null ? '' : v)));
}

// Avisa o Master e atualiza as tabelas quando uma empresa nova é criada (ex.: auto-cadastro com slug).
function watchNewTenants() {
  if (window._masterTenantsWatching) return;
  window._masterTenantsWatching = true;
  firebase.database().ref('tenants').on('child_added', (snap) => {
    const known = window.globalTenantsDataCache || {};
    if (known[snap.key]) return; // já estava na tela
    const t = snap.val() || {};
    known[snap.key] = t;
    window.globalTenantsDataCache = known;
    if (t.origem === 'self_signup') {
      toast(`Nova empresa cadastrada: ${_escMaster(t.nomeEmpresa || snap.key)}`);
    }
    renderSuperAdmin();
  }, (err) => {
    console.warn('Observador de novas empresas indisponível:', err);
    window._masterTenantsWatching = false;
  });
}

async function renderSuperAdmin() {
  const tbody = document.getElementById('master-tenants-tbody');
  const tbodyUsers = document.getElementById('master-users-tbody');
  const totalTenantsEl = document.getElementById('master-total-tenants');
  const totalUsersEl = document.getElementById('master-total-users');

  try {
    // Busca todos os Tenants, Perfis e Convites de uma vez (Visão Global)
    const [tenantsSnap, profilesSnap, invitesSnap] = await Promise.all([
      firebase.database().ref('tenants').once('value'),
      firebase.database().ref('profiles').once('value'),
      firebase.database().ref('invites').once('value')
    ]);

    const tenants = tenantsSnap.val() || {};
    const profiles = profilesSnap.val() || {};
    const invites = invitesSnap.val() || {};
    window.globalInvitesDataCache = invites;
    window.globalTenantsDataCache = tenants;

    const tenantIds = Object.keys(tenants);
    const profileList = Object.entries(profiles).map(([uidKey, p]) => ({
      uid: uidKey,
      ...(p || {})
    }));

    if (totalTenantsEl) totalTenantsEl.textContent = tenantIds.length;
    if (totalUsersEl) totalUsersEl.textContent = profileList.length;

    tbody.innerHTML = tenantIds.map(tid => {
      const t = tenants[tid];
      const config = t.config || {};
      // Busca o admin principal no nó Profilies
      const adminProfile = profileList.find(p => p.tenantId === tid && p.role === 'admin');
      let adminEmail = adminProfile ? (adminProfile.email || '') : '';
      let displayEmail = adminEmail ? _escMaster(adminEmail) : 'N/A';

      // Se o cliente ainda não se cadastrou (Perfil não existe), procura no nó Invites para exibir como "Pendente"
      const invitesData = window.globalInvitesDataCache || {}; // Necessita do fetch de convites acima
      if (!adminProfile) {
        const pendingKey = Object.keys(invitesData).find(k => invitesData[k].tenantId === tid && invitesData[k].role === 'admin');
        if (pendingKey) displayEmail = _escMaster(pendingKey.replace(/,/g, '.')) + ' <span style="font-size:10px; color:var(--orange)">(Convite)</span>';
      }

      // Origem e ativação
      const origem = t.origemAtivacao || t.origem || 'manual';
      let origemBadge = `<span class="badge badge-gray" style="font-size:10px;">${_escMaster(origem.toUpperCase())}</span>`;
      if (origem === 'kiwify') {
        origemBadge = `<span class="badge" style="background:#10b981;color:#fff;font-size:10px;font-weight:600;">KIWIFY</span>`;
      } else if (origem === 'self_signup') {
        origemBadge = `<span class="badge" style="background:#3b82f6;color:#fff;font-size:10px;">AUTO-CADASTRO</span>`;
      }

      // Último pagamento
      const ultimoPgto = t.ultimoPagamento;
      let pgtoInfo = '<span style="opacity:0.5;font-size:11px;">Nenhum</span>';
      if (ultimoPgto) {
        const dtPgto = ultimoPgto.data ? new Date(ultimoPgto.data).toLocaleDateString('pt-BR') : '';
        const vlPgto = ultimoPgto.valor ? fmt(ultimoPgto.valor) : '';
        const statusPgto = ultimoPgto.status || ultimoPgto.eventType || '';
        pgtoInfo = `<div><b style="font-size:11px;color:var(--text);">${vlPgto}</b> <span style="font-size:10px;opacity:0.7;">(${dtPgto})</span></div>
                    <div style="font-size:10px;opacity:0.75;">${_escMaster(statusPgto)}</div>`;
      }

      // Status / Vencimento (billingState é a autoridade do ciclo de cobrança)
      let statusBadge = '';
      const estado = t.billingState || t.status || 'ativo';
      if (estado === 'bloqueado' || t.status === 'bloqueado_pagamento' || t.status === 'bloqueado') {
        statusBadge = '<span class="badge" style="background:#ef4444;color:#fff;font-size:9px;">BLOQUEADO</span>';
      } else if (estado === 'somente_leitura') {
        statusBadge = '<span class="badge" style="background:#f97316;color:#fff;font-size:9px;">SOMENTE LEITURA</span>';
      } else if (estado === 'carencia' || t.status === 'carencia') {
        statusBadge = '<span class="badge" style="background:#f59e0b;color:#fff;font-size:9px;">EM CARÊNCIA</span>';
      } else {
        statusBadge = '<span class="badge" style="background:#10b981;color:#fff;font-size:9px;">ATIVO</span>';
      }
      const tenantBloqueado = estado === 'bloqueado' || t.status === 'bloqueado_pagamento' || t.status === 'bloqueado';

      let vencTxt = '';
      if (t.planoVencimento) {
        vencTxt = `<div style="font-size:10px;opacity:0.7;">Vence: ${new Date(t.planoVencimento).toLocaleDateString('pt-BR')}</div>`;
      }

      return `<tr>
            <td data-label="Empresa / Tenant ID">
                <div style="font-weight:600">${_escMaster(config.nomeEmpresa || 'Sem Nome')}</div>
                <div style="font-size:10px; opacity:0.6">${_escMaster(config.slug || t.slug || tid)}.obrareal.com · <b>${_escMaster(t.plano || 'free_trial')}</b></div>
                ${vencTxt}
            </td>
            <td data-label="E-mail Admin">${displayEmail}</td>
            <td data-label="Origem / Ativação">
                <div>${origemBadge}</div>
                <div style="margin-top:3px;">${statusBadge}</div>
            </td>
            <td data-label="Último Pagamento">${pgtoInfo}</td>
            <td data-label="Limites (Obras/Usr)">
                <div style="font-size:11px;"><b>Obras:</b> ${_escMaster(config.limiteObras || 2)}</div>
                <div style="font-size:11px;"><b>Usuários:</b> ${_escMaster(config.limiteUsuarios || 2)}</div>
            </td>
            <td>
                <button class="btn btn-primary btn-sm" onclick="openMasterUpgradeModal(${_jsArgMaster(tid)}, ${_jsArgMaster(config.nomeEmpresa || tid)}, ${_jsArgMaster(adminEmail)})" title="Upgrade ou ajuste de plano"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">upgrade</span> Upgrade</button>
                <button class="btn btn-secondary btn-sm" onclick="openMasterTenantModal(${_jsArgMaster(tid)})" style="margin-left: 4px;" title="Editar dados e limites"><span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">settings</span> Ajustar</button>
                <button class="btn ${tenantBloqueado ? 'btn-primary' : 'btn-secondary'} btn-sm" onclick="masterToggleTenantBlock(${_jsArgMaster(tid)}, ${tenantBloqueado ? 'false' : 'true'})" style="margin-left: 4px;" title="${tenantBloqueado ? 'Liberar acesso da empresa' : 'Bloquear acesso da empresa'}">${tenantBloqueado ? 'Liberar' : 'Bloquear'}</button>
                <button class="btn btn-danger btn-sm" onclick="deleteTenant(${_jsArgMaster(tid)})" style="margin-left: 4px;">Excluir</button>
            </td>
        </tr>`;
    }).join('');

    if (tbodyUsers) {
      // Ordena usuários pelo nome ou e-mail
      profileList.sort((a, b) => (a.name || a.email || '').localeCompare(b.name || b.email || ''));

      tbodyUsers.innerHTML = profileList.map(p => {
        let nomeEmp = 'Sem Vínculo / Mestre';
        let extraInfo = '';

        if (p.tenantId !== 'MASTER_SYSTEM') {
          const t = tenants[p.tenantId] || {};
          const config = t.config || {};
          nomeEmp = _escMaster(config.nomeEmpresa || 'Empresa Excluída/Não Encontrada');
          const slugTxt = config.slug ? `(<b>${_escMaster(config.slug)}</b>)` : '';
          extraInfo = `<div style="font-size:10px; opacity:0.6">ID: ${_escMaster(p.tenantId)} ${slugTxt}</div>`;
        }

        const pBloqueado = p.status === 'bloqueado';
        let pStatusBadge = '<span class="badge" style="background:#10b981;color:#fff;font-size:9px;">ATIVO</span>';
        if (pBloqueado) {
          pStatusBadge = '<span class="badge" style="background:#ef4444;color:#fff;font-size:9px;">BLOQUEADO</span>';
        } else if (p.status === 'pendente') {
          pStatusBadge = '<span class="badge" style="background:#f59e0b;color:#fff;font-size:9px;">PENDENTE</span>';
        }

        return `<tr>
                <td data-label="Nome do Usuário"><div style="font-weight:600">${_escMaster(p.name || 'Sem Nome')}</div></td>
                <td data-label="E-mail">${_escMaster(p.email || 'N/A')}</td>
                <td data-label="Cargo (Role)"><span class="badge badge-gray">${_escMaster((p.role || '').toUpperCase())}</span></td>
                <td data-label="Empresa (Slug) / Tenant ID">
                    <div style="font-weight:600">${nomeEmp}</div>
                    ${extraInfo}
                </td>
                <td data-label="Status">
                    ${pStatusBadge}
                </td>
                <td>
                    <button class="btn btn-secondary btn-sm" onclick="masterResetUserPassword(${_jsArgMaster(p.uid)}, ${_jsArgMaster(p.email || '')})" title="Gerar link de redefinição de senha"><span class="material-symbols-outlined md-16">key</span> Senha</button>
                    <button class="btn ${pBloqueado ? 'btn-primary' : 'btn-secondary'} btn-sm" onclick="masterToggleUserBlock(${_jsArgMaster(p.uid)}, ${_jsArgMaster(p.email || '')}, ${pBloqueado ? 'false' : 'true'})" style="margin-left:4px;" title="${pBloqueado ? 'Desbloquear usuário' : 'Bloquear usuário'}">${pBloqueado ? 'Desbloquear' : 'Bloquear'}</button>
                    <button class="btn btn-danger btn-sm" onclick="masterDeleteUserApi(${_jsArgMaster(p.uid)}, ${_jsArgMaster(p.email || '')}, ${_jsArgMaster(p.tenantId || '')})" style="margin-left:4px;" title="Excluir conta e credenciais"><span class="material-symbols-outlined md-16">delete</span> Excluir</button>
                </td>
            </tr>`;
      }).join('');
    }

    // Observa empresas novas (auto-cadastro) para aparecerem aqui sem recarregar
    watchNewTenants();

    // Chama a auditoria de Webhooks
    renderWebhookLogs();

    // Chama a gestão de Super Admins e a auditoria das ações do painel
    renderMasterUsers();
    loadAdminAudit();

  } catch (err) {
    console.error('Erro Super Admin:', err);
    tbody.innerHTML = '<tr><td colspan="6">Erro de permissão ou conexão.</td></tr>';
  }
}

async function renderWebhookLogs() {
  const tbody = document.getElementById('webhook-logs-tbody');
  if (!tbody) return;

  try {
    const [debugSnap, billingSnap] = await Promise.all([
      firebase.database().ref('webhook_debug').limitToLast(25).once('value').catch(() => null),
      firebase.database().ref('billing_events').limitToLast(25).once('value').catch(() => null)
    ]);

    const debugLogs = (debugSnap && debugSnap.val()) || {};
    const billingLogs = (billingSnap && billingSnap.val()) || {};

    const items = [];

    // Adiciona logs do webhook_debug
    for (const [k, log] of Object.entries(debugLogs)) {
      if (!log) continue;
      items.push({
        id: k,
        timestamp: log.timestamp || Date.now(),
        payload: log.payload || {},
        status: log.status || (log.payload && (log.payload.order_status || log.payload.status)) || 'N/A',
        email: log.email || (log.payload && (log.payload.email || (log.payload.Customer && log.payload.Customer.email))) || 'N/A',
        tenantId: log.tenantId || (log.payload && (log.payload.external_reference || log.payload.external_id)) || 'N/A',
        result: log.result || 'Recebido',
        signatureValid: log.signatureValid
      });
    }

    // Adiciona eventos de billing_events (se não já presentes)
    for (const [orderId, events] of Object.entries(billingLogs)) {
      if (!events || typeof events !== 'object') continue;
      for (const [evKey, ev] of Object.entries(events)) {
        if (!ev || typeof ev !== 'object') continue;
        const jaExiste = items.some(it => it.payload && it.payload.order_id === orderId);
        if (!jaExiste) {
          items.push({
            id: `${orderId}_${evKey}`,
            // Pendente nao tem processedAt: sem claimedAt caia em Date.now()
            // e toda linha antiga aparecia carimbada com a hora da abertura.
            timestamp: ev.processedAt || ev.claimedAt || ev.updatedAt || ev.receivedAt || 0,
            payload: ev.payload || { order_id: orderId },
            status: ev.orderStatus || ev.status || 'PROCESSED',
            email: ev.customerEmail || 'N/A',
            tenantId: ev.tenantId || 'N/A',
            result: ev.status === 'success'
              ? `Success: Ativado (R$ ${ev.chargeAmount || 0})`
              : ev.status === 'pending_tenant'
                ? 'Aviso: aguardando criação de conta (pending_tenant)'
                : (ev.status || 'Processado'),
            signatureValid: true
          });
        }
      }
    }

    items.sort((a, b) => b.timestamp - a.timestamp);

    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:24px; opacity:0.6;">Nenhum evento registrado ainda. Quando a Kiwify enviar um teste ou venda, ele aparecerá aqui automaticamente.</td></tr>';
      return;
    }

    tbody.innerHTML = items.slice(0, 25).map(log => {
      const p = log.payload || {};
      const statusRaw = String(log.status || p.order_status || p.status || 'N/A').toUpperCase();
      const email = _escMaster(log.email);
      const tenantId = _escMaster(log.tenantId);
      const result = _escMaster(log.result || 'Pendente/Processado');
      const dateStr = new Date(log.timestamp).toLocaleString('pt-BR');

      let badgeClass = 'badge-gray';
      let badgeStyle = '';
      if (statusRaw.includes('APPROVED') || statusRaw.includes('PAID') || statusRaw.includes('SUCCESS')) {
        badgeStyle = 'background:#10b981;color:#fff;';
      } else if (statusRaw.includes('TEST') || statusRaw.includes('TESTE')) {
        badgeStyle = 'background:#3b82f6;color:#fff;';
      } else if (statusRaw.includes('WAITING') || statusRaw.includes('PENDING') || statusRaw.includes('LATE') || statusRaw.includes('CARENCIA')) {
        badgeStyle = 'background:#f59e0b;color:#fff;';
      } else if (statusRaw.includes('REFUND') || statusRaw.includes('CHARGE') || statusRaw.includes('REJECT') || statusRaw.includes('401')) {
        badgeStyle = 'background:#ef4444;color:#fff;';
      }

      // Pagina clara (ux-light-page): --text e o branco do shell escuro e
      // sumia no fundo claro. Usar as variaveis ux, que seguem o tema.
      let resColor = 'var(--ux-ink)';
      if (result.includes('Success')) resColor = 'var(--ux-green)';
      else if (result.includes('Rejeitado') || result.includes('Falha') || result.includes('401')) resColor = 'var(--ux-red)';
      else if (result.includes('Aviso')) resColor = 'var(--ux-amber)';

      return `<tr style="font-size:12px;">
        <td data-label="Data/Hora">${dateStr}</td>
        <td data-label="Status Evento"><span class="badge ${badgeClass}" style="${badgeStyle}">${statusRaw}</span></td>
        <td data-label="E-mail"><b>${email}</b></td>
        <td data-label="Tenant ID"><code>${tenantId}</code></td>
        <td data-label="Resultado Processamento" style="color:${resColor}; font-weight:500;">${result}</td>
      </tr>`;
    }).join('');

  } catch (e) {
    console.error('Erro ao listar logs:', e);
    tbody.innerHTML = '<tr><td colspan="5" style="color:var(--red);padding:16px;">Falha ao carregar logs: ' + _escMaster(e.message || e) + '</td></tr>';
  }
}
window.renderWebhookLogs = renderWebhookLogs;

// ==================== API DO SUPER ADMIN (SERVER-SIDE) ====================
// Operações sensíveis (Auth, planos, bloqueios e leitura da Kiwify) nunca são
// feitas diretamente pelo navegador. O token é enviado ao endpoint e validado
// no servidor com Admin SDK; o papel é reconfirmado no banco.
const ADMIN_API_URL = '/api/admin/conta';
// Cargos/tenant nunca são escritos pelo navegador: essa API usa Admin SDK.
const CARGO_API_URL = '/api/admin/cargo';
const ADMIN_ERRO_SESSAO = 'Sua sessão expirou. Entre novamente para continuar.';

async function _adminToken() {
  const user = firebase.auth().currentUser;
  if (!user) throw new Error(ADMIN_ERRO_SESSAO);
  return user.getIdToken();
}

async function _adminResponse(resposta) {
  let dados = null;
  try { dados = await resposta.json(); } catch (e) { /* resposta sem JSON */ }
  if (resposta.status === 401) throw new Error(ADMIN_ERRO_SESSAO);
  if (resposta.status === 404) {
    throw new Error('API do painel não encontrada (404). Implante as funções de administração e o rewrite do Hosting.');
  }
  if (!resposta.ok || !dados || dados.ok === false) {
    const codigo = dados && dados.erro;
    let mensagem = (dados && (dados.mensagem || codigo)) || `Falha no servidor (HTTP ${resposta.status}).`;
    // Em 5xx o backend mascara a mensagem para não vazar detalhes. O código é
    // seguro e essencial para distinguir falha de OAuth, escopo, rate limit etc.
    if (resposta.status >= 500 && codigo && codigo !== 'erro_interno' && !mensagem.includes(codigo)) {
      mensagem += ` Código: ${codigo}.`;
    }
    throw new Error(mensagem);
  }
  return dados;
}

async function adminApiRequest(payload) {
  const token = await _adminToken();
  let resposta;
  try {
    resposta = await fetch(ADMIN_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify(payload || {})
    });
  } catch (e) {
    throw new Error('Não foi possível contatar o servidor. Verifique sua conexão.');
  }
  return _adminResponse(resposta);
}

async function cargoApiRequest(payload) {
  const token = await _adminToken();
  let resposta;
  try {
    resposta = await fetch(CARGO_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify(payload || {})
    });
  } catch (e) {
    throw new Error('Não foi possível contatar o servidor. Verifique sua conexão.');
  }
  return _adminResponse(resposta);
}

async function adminKiwifyRequest(recurso, params) {
  const token = await _adminToken();
  const query = new URLSearchParams();
  query.set('recurso', recurso);
  query.set('tipo', recurso);
  for (const [chave, valor] of Object.entries(params || {})) {
    if (valor != null && String(valor).trim() !== '') query.set(chave, String(valor));
  }
  let resposta;
  try {
    resposta = await fetch(`${ADMIN_API_URL}?${query.toString()}`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${token}`, 'Cache-Control': 'no-store' }
    });
  } catch (e) {
    throw new Error('Não foi possível contatar o servidor. Verifique sua conexão.');
  }
  return _adminResponse(resposta);
}

function _kiwifyLinhaVazia(colunas, mensagem) {
  return `<tr><td colspan="${colunas}" style="text-align:center;padding:20px;opacity:0.7;">${_escMaster(mensagem)}</td></tr>`;
}

function _kiwifyTabela(cabecalhos, linhas) {
  // Os data-labels alimentam os cards do celular (mesmo padrao das outras
  // tabelas): cada celula recebe o titulo da sua coluna, na ordem. Linha de
  // estado vazio (colspan) fica sem rotulo.
  const rotuladas = linhas.map(linha => {
    let coluna = 0;
    return linha.replace(/<td(?=[ >])/g, (trecho, posicao, inteiro) => {
      if (inteiro.slice(posicao, posicao + 40).includes('colspan')) return trecho;
      const rotulo = cabecalhos[coluna++];
      return rotulo ? `<td data-label="${_escMaster(rotulo)}"` : trecho;
    });
  });
  return '<div class="table-wrap kiwify-table-wrap"><table class="kiwify-table" style="font-size:12px;">' +
    '<thead><tr>' + cabecalhos.map(h => `<th>${_escMaster(h)}</th>`).join('') + '</tr></thead>' +
    '<tbody>' + rotuladas.join('') + '</tbody></table></div>';
}

function _renderKiwifyProducts(dados) {
  const itens = Array.isArray(dados.data) ? dados.data : [];
  if (itens.length) {
    return _kiwifyTabela(
      ['Produto Kiwify', 'Plano local', 'Preço', 'Recorrência', 'Limites', 'Checkout'],
      itens.map(p => `<tr>
        <td><b>${_escMaster(p.nome || p.id || '—')}</b><br><small style="opacity:0.6">${_escMaster(p.status || '')}</small></td>
        <td><span class="badge badge-gray">${_escMaster(p.planoNome || p.planoLocal || '—')}</span></td>
        <td>${_escMaster(p.precoExibicao || (p.preco != null ? fmt(p.preco) : '—'))}</td>
        <td>${_escMaster(p.recorrencia || '—')}</td>
        <td style="font-size:11px;">${_escMaster(p.limites ? `Obras ${p.limites.obras} · Usuários ${p.limites.usuarios}` : '—')}</td>
        <td>${p.checkout ? `<a href="${_escMaster(p.checkout)}" target="_blank" rel="noopener noreferrer">Abrir checkout</a>` : '—'}</td>
      </tr>`)
    );
  }

  // API sem produtos cadastrados: mostra o catálogo local como referência.
  const catalogo = (Array.isArray(dados.catalogoLocal) ? dados.catalogoLocal : [])
    .filter(p => p.familia !== 'sistema');
  if (!catalogo.length) return _kiwifyLinhaVazia(6, 'Nenhum produto encontrado na Kiwify.');
  return '<p style="font-size:11px;opacity:0.7;">Nenhum produto na API; exibindo o catálogo local:</p>' +
    _kiwifyTabela(
      ['Plano', 'Preço', 'Validade', 'Limites (obras/usuários)', 'Checkout', ''],
      catalogo.map(p => `<tr>
        <td><b>${_escMaster(p.nome)}</b></td>
        <td>${_escMaster(p.preco)}</td>
        <td>${_escMaster(p.dias)} dias</td>
        <td>${_escMaster(p.limites.obras)} / ${_escMaster(p.limites.usuarios)}</td>
        <td>${p.checkout ? `<a href="${_escMaster(p.checkout)}" target="_blank" rel="noopener noreferrer">Abrir checkout</a>` : '—'}</td>
        <td></td>
      </tr>`)
    );
}

function _renderKiwifySales(dados) {
  const itens = Array.isArray(dados.data) ? dados.data : [];
  if (!itens.length) return _kiwifyLinhaVazia(8, 'Nenhuma venda no período (últimos 30 dias).');
  return _kiwifyTabela(
    ['Venda', 'Data', 'Cliente', 'Produto', 'Plano', 'Valor', 'Status', 'Tenant (external_reference)'],
    itens.map(v => `<tr>
      <td>${_escMaster(v.id || '—')}</td>
      <td>${_escMaster(v.criadoEm ? new Date(v.criadoEm).toLocaleString('pt-BR') : '—')}</td>
      <td>${_escMaster(v.clienteNome || '—')}<br><small style="opacity:0.6">${_escMaster(v.clienteEmail || '')}</small></td>
      <td>${_escMaster(v.produtoNome || '—')}</td>
      <td><span class="badge badge-gray">${_escMaster(v.planoLocal || '—')}</span></td>
      <td>${v.valor != null ? _escMaster(fmt(v.valor)) : '—'}</td>
      <td>${_escMaster(v.status || '—')}</td>
      <td><code>${_escMaster(v.tenantRef || '—')}</code></td>
    </tr>`)
  );
}

function _renderKiwifyAccount(dados) {
  const conta = dados.data || {};
  const entidades = Array.isArray(conta.entidades) ? conta.entidades : [];
  let html = '<div style="display:flex;gap:24px;flex-wrap:wrap;">';
  html += `<div><div style="opacity:0.6;font-size:11px;">ID da conta</div><b>${_escMaster(conta.id || '—')}</b></div>`;
  html += `<div><div style="opacity:0.6;font-size:11px;">Nome</div><b>${_escMaster(conta.nomeEmpresa || '—')}</b></div>`;
  html += '</div>';
  if (entidades.length) {
    html += '<div style="margin-top:14px;">' + _kiwifyTabela(
      ['Entidade', 'Nome', 'Ativa'],
      entidades.map(e => `<tr><td>${_escMaster(e.id || '—')}</td><td>${_escMaster(e.nomeEmpresa || '—')}</td><td>${e.ativa ? 'Sim' : 'Não'}</td></tr>`)
    ) + '</div>';
  }
  return html;
}

async function loadKiwifyData(tipo) {
  const statusEl = document.getElementById('master-kiwify-status');
  const dataEl = document.getElementById('master-kiwify-data');
  const recurso = String(tipo || 'products');
  if (statusEl) statusEl.textContent = 'Consultando Kiwify...';
  if (dataEl) dataEl.innerHTML = '<span style="opacity:0.6;">Carregando...</span>';

  try {
    const dados = await adminKiwifyRequest(recurso);
    if (statusEl) {
      statusEl.textContent = dados.configurado
        ? `Conectado · ${recurso.toUpperCase()} · ${new Date().toLocaleTimeString('pt-BR')}`
        : 'Integração não configurada no servidor';
    }
    if (!dataEl) return dados;

    if (!dados.configurado) {
      dataEl.innerHTML = `<div style="padding:12px;border:1px solid var(--orange,#f59e0b);border-radius:6px;font-size:12px;">${_escMaster(dados.mensagem || 'Credenciais não configuradas.')}</div>`;
      return dados;
    }

    if (recurso === 'products') dataEl.innerHTML = _renderKiwifyProducts(dados);
    else if (recurso === 'sales') dataEl.innerHTML = _renderKiwifySales(dados);
    else if (recurso === 'account') dataEl.innerHTML = _renderKiwifyAccount(dados);
    else dataEl.innerHTML = `<pre style="font-size:11px;overflow:auto;">${_escMaster(JSON.stringify(dados.data, null, 2))}</pre>`;
    return dados;
  } catch (err) {
    if (statusEl) statusEl.textContent = 'Falha ao consultar a Kiwify';
    if (dataEl) dataEl.innerHTML = `<div style="padding:12px;border:1px solid var(--red,#ef4444);border-radius:6px;font-size:12px;">${_escMaster(err.message || err)}</div>`;
    toast('Erro ao consultar Kiwify: ' + (err.message || err), 'error');
    return null;
  }
}

async function loadAdminAudit() {
  const tbody = document.getElementById('admin-audit-tbody');
  if (!tbody) return;
  try {
    const snap = await firebase.database().ref('admin_audit').limitToLast(30).once('value');
    const itens = Object.entries(snap.val() || {}).map(([k, v]) => ({ id: k, ...(v || {}) }));
    itens.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    if (!itens.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:20px;opacity:0.7;">Nenhuma ação registrada.</td></tr>';
      return;
    }
    tbody.innerHTML = itens.map(item => `<tr style="font-size:12px;">
      <td data-label="Data/Hora">${_escMaster(item.timestamp ? new Date(item.timestamp).toLocaleString('pt-BR') : '—')}</td>
      <td data-label="Mestre">${_escMaster(item.atorEmail || item.atorUid || '—')}</td>
      <td data-label="Ação"><code>${_escMaster(item.acao || '—')}</code></td>
      <td data-label="Alvo">${_escMaster(item.alvo || '—')}</td>
      <td data-label="Resultado" style="color:${item.sucesso ? 'var(--ux-green)' : 'var(--ux-red)'};">
        ${item.sucesso ? 'Sucesso' : 'Falha'}${item.detalhes ? ' · ' + _escMaster(item.detalhes) : ''}
      </td>
    </tr>`).join('');
  } catch (err) {
    console.error('Erro ao carregar auditoria:', err);
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--orange,#f59e0b);padding:16px;">Auditoria indisponível: ${_escMaster(err.message || err)}. Verifique se as regras do Realtime Database foram implantadas.</td></tr>`;
  }
}

function openMasterModal(html) {
  const container = document.getElementById('modal-content');
  if (!container) return toast('Não foi possível abrir o painel.', 'error');
  container.innerHTML = html;
  document.getElementById('modal-container').classList.add('open');
}

function openMasterUpgradeModal(tid, nome, emailAdmin) {
  const template = document.getElementById('modal-master-upgrade');
  if (!template) return toast('Modal de upgrade indisponível.', 'error');
  openMasterModal(template.innerHTML);
  const modal = document.getElementById('modal-content');
  modal.querySelector('#mu-tenant-id').value = tid || '';
  const info = modal.querySelector('#mu-tenant-nome');
  if (info) info.textContent = `${nome || tid || ''}${emailAdmin ? ' · ' + emailAdmin : ''}`;
}

async function masterApplyPlan() {
  const modal = document.getElementById('modal-content');
  const tenantId = modal.querySelector('#mu-tenant-id').value;
  const plano = modal.querySelector('#mu-plano').value;
  const diasRaw = modal.querySelector('#mu-dias').value;
  const usuariosRaw = modal.querySelector('#mu-usuarios').value;
  if (!tenantId || !plano) return toast('Informe a empresa e o plano.', 'error');

  const payload = { acao: 'definir_plano', tenantId, plano };
  if (diasRaw !== '') payload.dias = Number(diasRaw);
  if (usuariosRaw !== '') payload.limites = { usuarios: Number(usuariosRaw) };

  try {
    const r = await adminApiRequest(payload);
    toast(`Plano ${r.plano} aplicado até ${new Date(r.planoVencimento).toLocaleDateString('pt-BR')}.`);
    closeModal();
    renderSuperAdmin();
  } catch (err) {
    toast(err.message || 'Erro ao aplicar plano.', 'error');
  }
}

function masterOpenCheckout() {
  const modal = document.getElementById('modal-content');
  const tenantId = modal.querySelector('#mu-tenant-id').value;
  const plano = modal.querySelector('#mu-plano').value;
  if (typeof window.startKiwifyCheckoutFor !== 'function') {
    return toast('Checkout indisponível no momento.', 'error');
  }
  window.startKiwifyCheckoutFor(plano, tenantId);
}

async function masterResetUserPassword(uid, email) {
  if (!email) return toast('Este usuário não tem e-mail cadastrado.', 'error');
  if (!await confirmarAcao({ titulo: 'Redefinir senha', mensagem: `Gerar um link de redefinição de senha para ${email}?`, rotuloConfirmar: 'Gerar link' })) return;

  try {
    const r = await adminApiRequest({ acao: 'reset_password', uid, email });
    window._masterResetLink = r.link || '';
    window._masterResetEmail = r.email || email;

    const template = document.getElementById('modal-master-reset');
    if (!template) {
      window.prompt('Copie o link de redefinição:', r.link || '');
      return;
    }
    openMasterModal(template.innerHTML);
    const info = document.querySelector('#modal-content #mr-email');
    if (info) info.textContent = window._masterResetEmail;
    const input = document.querySelector('#modal-content #mr-link');
    if (input) input.value = r.link || '';
  } catch (err) {
    toast(err.message || 'Erro ao gerar link de senha.', 'error');
  }
}

async function masterCopyResetLink() {
  const input = document.querySelector('#modal-content #mr-link');
  const link = (input && input.value) || window._masterResetLink || '';
  if (!link) return toast('Link indisponível.', 'error');
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(link);
    } else if (input) {
      input.select();
      document.execCommand('copy');
    }
    toast('Link copiado. Envie apenas ao titular da conta.');
  } catch (err) {
    toast('Não foi possível copiar. Selecione o link manualmente.', 'error');
  }
}

function masterSendResetEmail() {
  const email = window._masterResetEmail || (document.querySelector('#modal-content #mr-email')?.textContent || '');
  if (!email) return toast('E-mail indisponível.', 'error');
  return sendMasterPasswordReset(email);
}

async function masterToggleUserBlock(uid, email, bloquear) {
  const alvo = email || uid;
  const verbo = bloquear ? 'Bloquear' : 'Desbloquear';
  if (!await confirmarAcao({ titulo: `${verbo} usuário`, mensagem: `${verbo} o usuário ${alvo}?`, rotuloConfirmar: verbo })) return;
  try {
    await adminApiRequest({ acao: 'bloquear_usuario', uid, email, bloqueado: bloquear === true });
    toast(bloquear ? 'Usuário bloqueado e sessões revogadas.' : 'Usuário desbloqueado.');
    renderSuperAdmin();
  } catch (err) {
    toast(err.message || 'Erro ao alterar bloqueio.', 'error');
  }
}

async function masterDeleteUserApi(uid, email, tenantId) {
  const alvo = email || uid;
  if (!await confirmarAcao({ titulo: 'Excluir conta', mensagem: `EXCLUIR totalmente a conta de ${alvo}?\nPerfil, credenciais e vínculos serão removidos.`, rotuloConfirmar: 'Excluir', destrutivo: true })) return;
  try {
    await adminApiRequest({ acao: 'excluir_usuario', uid, email, tenantId });
    toast('Conta excluída com sucesso.');
    renderSuperAdmin();
  } catch (err) {
    toast(err.message || 'Erro ao excluir conta.', 'error');
  }
}

async function masterToggleTenantBlock(tenantId, bloquear) {
  const verbo = bloquear ? 'Bloquear' : 'Liberar';
  if (!await confirmarAcao({ titulo: `${verbo} empresa`, mensagem: `${verbo} o acesso da empresa ${tenantId}?`, rotuloConfirmar: verbo })) return;
  try {
    await adminApiRequest({ acao: 'bloquear_tenant', tenantId, bloqueado: bloquear === true });
    toast(bloquear ? 'Empresa bloqueada.' : 'Empresa liberada.');
    renderSuperAdmin();
  } catch (err) {
    toast(err.message || 'Erro ao alterar status da empresa.', 'error');
  }
}

window.adminApiRequest = adminApiRequest;
window.adminKiwifyRequest = adminKiwifyRequest;
window.loadKiwifyData = loadKiwifyData;
window.loadAdminAudit = loadAdminAudit;
window.openMasterUpgradeModal = openMasterUpgradeModal;
window.masterApplyPlan = masterApplyPlan;
window.masterOpenCheckout = masterOpenCheckout;
window.masterResetUserPassword = masterResetUserPassword;
window.masterCopyResetLink = masterCopyResetLink;
window.masterSendResetEmail = masterSendResetEmail;
window.masterToggleUserBlock = masterToggleUserBlock;
window.masterDeleteUserApi = masterDeleteUserApi;
window.masterToggleTenantBlock = masterToggleTenantBlock;

async function renderMasterUsers() {
  const tbody = document.getElementById('master-admins-tbody');
  if (!tbody) return;

  try {
    const snap = await firebase.database().ref('users').once('value');
    const allUsers = snap.val() || {};
    const masters = Object.entries(allUsers)
      .filter(([email, data]) => data.role === 'super_admin')
      .map(([email, data]) => ({ email: email.replace(/,/g, '.'), ...data }));

    tbody.innerHTML = masters.map(m => `
    <tr>
      <td data-label="Nome / E-mail">
         <b>${_escMaster(m.nome || 'Sem Nome')}</b><br>
         <small style="opacity:0.6">${_escMaster(m.email)}</small>
      </td>
      <td data-label="Origem"><span class="badge badge-gray">${_escMaster(m.origem || 'N/A')}</span></td>
      <td>
         <button class="btn btn-secondary btn-sm" onclick="sendMasterPasswordReset(${_jsArgMaster(m.email)})" title="Enviar link de criação/redefinição de senha por e-mail"><span class="material-symbols-outlined md-16">key</span> Senha</button>
         <button class="btn btn-danger btn-sm" onclick="deleteMasterUser(${_jsArgMaster(m.email)})" style="margin-left:4px;" title="Remover acesso master" aria-label="Remover acesso master"><span class="material-symbols-outlined md-16">delete</span> Excluir</button>
      </td>
    </tr>
  `).join('');

  } catch (e) {
    console.error('Erro ao renderizar mestres:', e);
    tbody.innerHTML = '<tr><td colspan="3">Sem permissão para listar mestres.</td></tr>';
  }
}

async function sendMasterPasswordReset(email) {
  if (!email) return;
  if (!await confirmarAcao({ titulo: 'Enviar e-mail de senha', mensagem: `Enviar e-mail para criar ou redefinir a senha de ${email}?`, rotuloConfirmar: 'Enviar e-mail' })) return;

  try {
    await firebase.auth().sendPasswordResetEmail(email);
    toast(`Link para definir/redefinir senha enviado para ${email}!`);
  } catch (err) {
    console.error('Erro ao enviar reset:', err);
    if (err.code === 'auth/user-not-found') {
      toast(`O e-mail ${email} ainda não tem conta no Firebase Auth. O usuário pode criar a senha pelo "Primeiro Acesso" na tela de login.`, 'warning');
    } else {
      toast('Erro ao enviar e-mail de senha: ' + (err.message || err), 'error');
    }
  }
}
window.sendMasterPasswordReset = sendMasterPasswordReset;

async function addMasterUser() {
  const emailInput = document.getElementById('new-master-email');
  const passInput = document.getElementById('new-master-pass');
  const email = emailInput?.value.trim().toLowerCase();
  const pass = passInput?.value.trim();

  if (!email) return toast('Informe o e-mail do novo Super Admin.', 'error');
  if (pass && pass.length < 6) return toast('A senha deve ter pelo menos 6 caracteres.', 'error');

  if (!await confirmarAcao({ titulo: 'Dar acesso total', mensagem: `Deseja realmente dar acesso TOTAL e GLOBAL para ${email}?`, rotuloConfirmar: 'Dar acesso total' })) return;

  try {
    // 1. Credencial (quando informada) via app secundário isolado.
    if (pass) {
      try {
        const secAppName = 'SecAuth_' + Date.now();
        const secApp = firebase.initializeApp(firebase.app().options, secAppName);
        await secApp.auth().createUserWithEmailAndPassword(email, pass);
        await secApp.auth().signOut();
        await secApp.delete();
        toast(`Conta criada com sucesso com a senha inicial para ${email}!`);
      } catch (authErr) {
        if (authErr.code === 'auth/email-already-in-use') {
          await firebase.auth().sendPasswordResetEmail(email).catch(() => { });
          toast(`Conta já existia no Auth. Um link para definir a senha foi enviado para ${email}.`, 'warning');
        } else {
          console.warn('Aviso ao criar usuário no Auth:', authErr);
          toast(`Aviso ao criar credencial: ${authErr.message || authErr}`, 'warning');
        }
      }
    }

    // 2. O cargo é concedido SOMENTE pelo servidor (Admin SDK).
    await cargoApiRequest({
      acao: 'definir_cargo',
      email,
      role: 'super_admin',
      tenantId: 'MASTER_SYSTEM',
      nome: 'Administrador Mestre'
    });

    // Sem senha digitada: o e-mail cria a própria senha pelo primeiro acesso.
    if (!pass) await firebase.auth().sendPasswordResetEmail(email).catch(() => { });

    toast(`Sucesso! ${email} agora é Super Admin.`);
    emailInput.value = '';
    if (passInput) passInput.value = '';
    renderMasterUsers();
  } catch (e) {
    console.error('Erro ao adicionar mestre:', e);
    toast('Erro ao autorizar novo mestre: ' + (e.message || e), 'error');
  }
}

async function deleteMasterUser(email) {
  const sessionUser = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
  if (email === sessionUser.email) return toast('Você não pode remover seu próprio acesso master!', 'error');

  if (!await confirmarAcao({ titulo: 'Remover acesso global', mensagem: `Deseja REMOVER o acesso global de ${email}?`, rotuloConfirmar: 'Remover', destrutivo: true })) return;

  try {
    await cargoApiRequest({ acao: 'definir_cargo', email, role: 'admin' });
    toast(`Acesso master removido de ${email}.`);
    renderMasterUsers();
  } catch (e) {
    console.error('Erro ao remover mestre:', e);
    toast('Erro ao remover acesso master: ' + (e.message || e), 'error');
  }
}

function openMasterTenantModal(tid) {
  // Injeta a estrutura limpa no modal principal
  const contentOrig = document.getElementById('modal-master-tenant').innerHTML;
  const container = document.getElementById('modal-content');
  container.innerHTML = contentOrig;

  const tData = (window.globalTenantsDataCache && window.globalTenantsDataCache[tid]) || {};
  const config = tData.config || {};

  container.querySelector('#mt-tenant-id').value = tid || '';
  container.querySelector('#mt-old-slug').value = config.slug || '';
  container.querySelector('#mt-nome').value = config.nomeEmpresa || '';
  container.querySelector('#mt-slug').value = config.slug || '';
  container.querySelector('#mt-email').value = '';
  container.querySelector('#mt-limite-obras').value = config.limiteObras || 0;
  container.querySelector('#mt-limite-usr').value = config.limiteUsuarios || 0;

  // Novos campos de controle de Plano
  if (container.querySelector('#mt-plano')) container.querySelector('#mt-plano').value = tData.plano || 'free_trial';
  const bloqueado = tData.billingState === 'bloqueado' ||
    tData.status === 'bloqueado_pagamento' || tData.status === 'bloqueado';
  if (container.querySelector('#mt-status')) {
    container.querySelector('#mt-status').value = bloqueado ? 'bloqueado_pagamento' : 'ativo';
  }
  if (container.querySelector('#mt-dias')) container.querySelector('#mt-dias').value = '';
  if (container.querySelector('#mt-limite-trab')) {
    container.querySelector('#mt-limite-trab').value = config.limiteTrabalhadores || 9999;
  }

  document.getElementById('modal-container').classList.add('open');
}

async function saveMasterTenant() {
  const modal = document.getElementById('modal-content');
  const tid = modal.querySelector('#mt-tenant-id').value;
  const oldSlug = modal.querySelector('#mt-old-slug').value;
  const nome = modal.querySelector('#mt-nome').value.trim();
  let slugVal = modal.querySelector('#mt-slug').value.trim().toLowerCase();
  const emailOwner = modal.querySelector('#mt-email').value.trim().toLowerCase();
  const lobras = parseInt(modal.querySelector('#mt-limite-obras').value);
  const lusr = parseInt(modal.querySelector('#mt-limite-usr').value);
  const ltrabRaw = modal.querySelector('#mt-limite-trab')?.value;
  const ltrab = ltrabRaw === '' || ltrabRaw == null ? 9999 : parseInt(ltrabRaw);
  const diasRaw = modal.querySelector('#mt-dias')?.value;
  const plano = modal.querySelector('#mt-plano')?.value || 'free_trial';
  const status = modal.querySelector('#mt-status')?.value || 'ativo';

  if (isNaN(lobras) || isNaN(lusr) || isNaN(ltrab)) return toast('Preencha os limites com números válidos.', 'error');
  if (!nome) return toast('Preencha o nome da empresa.', 'error');
  if (!slugVal) return toast('Preencha o subdomínio (slug).', 'error');
  if (diasRaw !== '' && diasRaw != null && (isNaN(Number(diasRaw)) || Number(diasRaw) <= 0)) {
    return toast('Informe uma quantidade válida de dias.', 'error');
  }

  slugVal = slugVal.replace(/[^a-z0-9]/g, '');
  if (!slugVal) return toast('Subdomínio inválido.', 'error');

  const tData = (window.globalTenantsDataCache && window.globalTenantsDataCache[tid]) || {};
  const tConfig = tData.config || {};
  const planoAtual = tData.plano || 'free_trial';
  const limitesAtuais = {
    obras: Number(tConfig.limiteObras || 0),
    usuarios: Number(tConfig.limiteUsuarios || 0),
    trabalhadores: Number(tConfig.limiteTrabalhadores || 9999)
  };
  const limites = { obras: lobras, usuarios: lusr, trabalhadores: ltrab };
  const planoAlterado = plano !== planoAtual;
  const limitesAlterados =
    limites.obras !== limitesAtuais.obras ||
    limites.usuarios !== limitesAtuais.usuarios ||
    limites.trabalhadores !== limitesAtuais.trabalhadores;
  const bloqueado = status !== 'ativo';
  const bloqueadoAtual = tData.billingState === 'bloqueado' ||
    tData.status === 'bloqueado_pagamento' || tData.status === 'bloqueado';
  const statusAlterado = bloqueado !== bloqueadoAtual;

  try {
    if (slugVal !== oldSlug) {
      // Leitura direta por chave (o slug é a chave). Nunca listar o nó pai.
      const existingSlug = await firebase.database().ref(`tenants_public/${slugVal}`).once('value');
      const existing = existingSlug.val();
      const belongsToOther = existing && (existing.tenantId ? existing.tenantId !== tid : existing.slug !== oldSlug);
      if (belongsToOther) {
        return toast(`O subdomínio "${slugVal}" já está em uso!`, 'error');
      }
    }

    // Plano e limites são autoridade do servidor: nunca gravar direto do cliente.
    if (planoAlterado) {
      const payload = { acao: 'definir_plano', tenantId: tid, plano };
      if (diasRaw !== '' && diasRaw != null) payload.dias = Number(diasRaw);
      if (limitesAlterados) payload.limites = limites;
      await adminApiRequest(payload);
    } else if (limitesAlterados) {
      await adminApiRequest({ acao: 'definir_limites', tenantId: tid, plano, limites });
    }
    if (statusAlterado) {
      await adminApiRequest({ acao: 'bloquear_tenant', tenantId: tid, bloqueado });
    }

    // Dados cadastrais e slug continuam no caminho antigo; validade do plano
    // é preservada quando só nome/slug foram editados.
    const updates = {};
    updates[`tenants/${tid}/config/nomeEmpresa`] = nome;
    updates[`tenants/${tid}/config/slug`] = slugVal;
    updates[`tenants/${tid}/subdominioSlug`] = slugVal;

    // Move o nó público para a chave do novo slug (modelo atual: chave = slug).
    // Também remove a chave legada (ID do tenant) quando ela difere do slug.
    const publicRef = firebase.database().ref('tenants_public');
    let publicData = null;
    for (const key of [oldSlug, tData.subdominioSlug, tData.slug, tid]) {
      if (!key) continue;
      const snap = await publicRef.child(key).once('value');
      const val = snap.val();
      if (!val) continue;
      const belongsToThisTenant = val.tenantId ? val.tenantId === tid : (key === tid && (!val.slug || val.slug === oldSlug));
      if (!belongsToThisTenant) continue;
      publicData = publicData || val;
      if (key !== slugVal) updates[`tenants_public/${key}`] = null;
    }

    // Paleta aposentada: nao carrega esquemaCores antigo do no publico.
    const { esquemaCores: _paletaAposentada, ...publicSemPaleta } = publicData || {};
    updates[`tenants_public/${slugVal}`] = {
      ...publicSemPaleta,
      slug: slugVal,
      tenantId: tid,
      nomeEmpresa: nome,
      logoUrl: (publicData && publicData.logoUrl) || tConfig.logoUrl || ''
    };

    if (emailOwner) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(emailOwner)) return toast('E-mail inválido.', 'error');
      const sanitizedEmail = emailOwner.replace(/\./g, ',');
      updates[`invites/${sanitizedEmail}`] = {
        email: emailOwner, // <--- Adicionado para regras de segurança
        tenantId: tid,
        role: 'admin',
        nomeEmpresa: nome
      };
    }

    await firebase.database().ref().update(updates);
    toast('Empresa salva com sucesso!');
    closeModal();
    renderSuperAdmin();
  } catch (err) {
    console.error(err);
    toast('Erro ao atualizar empresa.', 'error');
  }
}

async function deleteTenant(tid) {
  if (!await confirmarAcao({ titulo: 'Excluir empresa', mensagem: `TEM CERTEZA? Isso deletará todos os dados da empresa ${tid}, PERFIS de usuários e CONVITES permanentemente!`, rotuloConfirmar: 'Excluir empresa', destrutivo: true })) return;

  toast('Limpando dados da empresa...', 'success');

  try {
    // 1. Buscar Perfis Vinculados
    const profilesSnap = await firebase.database().ref('profiles').orderByChild('tenantId').equalTo(tid).once('value');
    const profiles = profilesSnap.val() || {};

    // 2. Buscar Convites Vinculados
    const invitesSnap = await firebase.database().ref('invites').orderByChild('tenantId').equalTo(tid).once('value');
    const invites = invitesSnap.val() || {};

    // 3. Preparar Delecção em Massa (Multi-Path Update)
    const updates = {};
    updates[`tenants/${tid}`] = null;

    Object.keys(profiles).forEach(uid => {
      updates[`profiles/${uid}`] = null;
    });

    Object.keys(invites).forEach(emailKey => {
      updates[`invites/${emailKey}`] = null;
    });

    // Libera o subdomínio/slug público para reutilização.
    // A chave do nó público é o slug, que pode diferir do ID do tenant.
    const tData = (window.globalTenantsDataCache && window.globalTenantsDataCache[tid]) || {};
    const publicSlug = tData.subdominioSlug || (tData.config && tData.config.slug) || tData.slug || tid;
    for (const key of new Set([publicSlug, tid])) {
      if (!key) continue;
      const snap = await firebase.database().ref(`tenants_public/${key}`).once('value');
      const val = snap.val();
      if (!val) continue;
      const belongsToThisTenant = val.tenantId ? val.tenantId === tid : (key === tid && (!val.slug || val.slug === publicSlug));
      if (belongsToThisTenant) updates[`tenants_public/${key}`] = null;
    }

    // 4. Executar Limpeza
    await firebase.database().ref().update(updates);

    toast('Empresa e acessos removidos com sucesso!');
    toast('Lembre-se: remova os e-mails da aba "Authentication" manualmente no Firebase.', 'orange');
    renderSuperAdmin();
  } catch (err) {
    console.error('Erro ao deletar tenant:', err);
    toast('Erro ao remover empresa e dependências.', 'error');
  }
}

async function deleteGlobalUser(uid, email, tid) {
  let targetUid = (uid && uid !== 'undefined') ? uid : '';
  let targetEmail = (email && email !== 'undefined') ? email.trim().toLowerCase() : '';
  let targetTid = (tid && tid !== 'undefined') ? tid : '';

  const sessionUser = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
  if (targetEmail && targetEmail === (sessionUser.email || '').toLowerCase()) {
    return toast('Você não pode excluir sua própria conta enquanto estiver logado!', 'error');
  }

  if (!await confirmarAcao({ titulo: 'Excluir acesso', mensagem: `Deseja realmente EXCLUIR TOTALMENTE o acesso de ${targetEmail || targetUid}?\n(Isso removerá o Perfil e as Credenciais permanentemente)`, rotuloConfirmar: 'Excluir', destrutivo: true })) return;

  try {
    // 1. Localiza UID faltante se só temos o e-mail
    if (!targetUid && targetEmail) {
      try {
        const snap = await firebase.database().ref('profiles').orderByChild('email').equalTo(targetEmail).once('value');
        const profiles = snap.val();
        if (profiles) targetUid = Object.keys(profiles)[0];
      } catch (_) { }

      if (!targetUid) {
        const sanitized = targetEmail.replace(/\./g, ',');
        try {
          const uSnap = await firebase.database().ref(`users/${sanitized}`).once('value');
          const uVal = uSnap.val();
          if (uVal && uVal.uid) targetUid = uVal.uid;
          if (uVal && uVal.tenantId && !targetTid) targetTid = uVal.tenantId;
        } catch (_) { }
      }
    }

    // 2. Localiza e-mail faltante se só temos UID
    if (!targetEmail && targetUid) {
      try {
        const pSnap = await firebase.database().ref(`profiles/${targetUid}`).once('value');
        const pVal = pSnap.val();
        if (pVal) {
          if (pVal.email) targetEmail = pVal.email.trim().toLowerCase();
          if (pVal.tenantId && !targetTid) targetTid = pVal.tenantId;
        }
      } catch (_) { }
    }

    const updates = {};

    // 3. Deleta o perfil (o gatilho na Cloud Function deleta a conta no Firebase Auth)
    if (targetUid) {
      updates[`profiles/${targetUid}`] = null;
    }

    // 4. Deleta credenciais do banco master e convites
    if (targetEmail) {
      const sanitized = targetEmail.replace(/\./g, ',');
      updates[`users/${sanitized}`] = null;
      updates[`invites/${sanitized}`] = null;
    }

    // 5. Se vinculado a um tenant, remove da lista de usuários da empresa
    if (targetTid && targetTid !== 'MASTER_SYSTEM') {
      try {
        const uSnap = await firebase.database().ref(`tenants/${targetTid}/usuarios`).once('value');
        const usuarios = uSnap.val();
        if (Array.isArray(usuarios)) {
          const filtered = usuarios.filter(u => {
            const uEmail = (u.email || u.username || '').trim().toLowerCase();
            return uEmail !== targetEmail && (!targetUid || u.uid !== targetUid);
          });
          if (filtered.length !== usuarios.length) {
            updates[`tenants/${targetTid}/usuarios`] = filtered;
          }
        }
      } catch (errT) {
        console.warn('Aviso ao sincronizar usuarios do tenant:', errT);
      }
    }

    if (Object.keys(updates).length === 0) {
      return toast('Nenhum dado encontrado para excluir.', 'error');
    }

    await firebase.database().ref().update(updates);

    toast('Usuário e Credenciais removidos com sucesso!');
    renderSuperAdmin();
  } catch (e) {
    toast('Erro ao remover usuário completo: ' + (e.message || e), 'error');
    console.error(e);
  }
}

// Percentual de encargos patronais CLT da empresa (sem FGTS, que é
// 8% separado). Salvo fora da identidade visual: não depende do plano.
window.saveCltConfig = function () {
  const el = document.getElementById('cfg-clt-encargos');
  const valor = parseFloat(String(el?.value || '').replace(',', '.'));
  if (!Number.isFinite(valor) || valor < 0 || valor > 100) {
    toast('Informe um percentual de encargos entre 0 e 100.', 'error');
    return;
  }
  if (!DB.config) DB.config = {};
  DB.config.encargosPatronaisPct = Math.round(valor * 100) / 100;
  persistDB();
  toast('Encargos patronais CLT salvos. O fechamento mensal já usa o novo percentual.');
  if (typeof renderFinanceiro === 'function') renderFinanceiro();
};

function saveConfig() {
  if (typeof window.requireFeature === 'function' && !window.requireFeature('relatorio.marca')) return;
  const emp = document.getElementById('cfg-empresa').value;
  const tema = document.getElementById('cfg-tema').value;
  const slug = document.getElementById('cfg-slug').value.trim().toLowerCase();
  const logoUrl = document.getElementById('cfg-logo-url').value;
  const marcaDaguaApp = !!document.getElementById('cfg-marca-app')?.checked;
  const marcaDaguaRelatorios = !!document.getElementById('cfg-marca-relatorios')?.checked;

  if (!DB.config) DB.config = {};

  DB.config.nomeEmpresa = emp;
  delete DB.config.esquemaCores; // paleta aposentada: nunca regravar
  DB.config.tema = tema;
  DB.config.slug = slug;
  DB.config.logoUrl = logoUrl;
  DB.config.marcaDaguaApp = marcaDaguaApp;
  DB.config.marcaDaguaRelatorios = marcaDaguaRelatorios;

  // Aplica visualmente em tempo real
  loadTheme();

  persistDB();
  toast('Identidade Visual salva e aplicada com sucesso!');
}

// ---- Acesso por obra (modal de usuário) ----
function _escUsrObra(v) {
  const f = window.escHtml || window.escapeHTML;
  if (f) return f(v);
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function renderUsrObrasLista(selecionadas) {
  const box = document.getElementById('usr-obras-lista');
  if (!box) return;
  const sel = new Set((selecionadas || []).map(String));
  const obras = DB.obras || [];
  box.innerHTML = obras.length
    ? obras.map(o => `<label class="form-check-item">
        <input type="checkbox" class="usr-obra-chk" value="${_escUsrObra(o.cod)}" ${sel.has(String(o.cod)) ? 'checked' : ''}>
        <span class="form-check-item-name">${_escUsrObra(o.cod)} — ${_escUsrObra(o.nome)}</span></label>`).join('')
    : '<div class="form-check-empty">Nenhuma obra cadastrada ainda.</div>';
}

function toggleUsrObras() {
  const role = document.getElementById('usr-role')?.value;
  const wrap = document.getElementById('usr-obras-wrap');
  const modo = document.getElementById('usr-obras-modo');
  const lista = document.getElementById('usr-obras-lista');
  const modulosWrap = document.getElementById('usr-modulos-wrap');
  if (modulosWrap) modulosWrap.style.display = role === 'rh' ? '' : 'none';
  if (!wrap || !modo || !lista) return;
  // Administrador sempre enxerga tudo.
  wrap.style.display = role === 'admin' ? 'none' : '';
  lista.style.display = (role !== 'admin' && modo.value === 'especificas') ? '' : 'none';
}

function lerEscopoObrasDoModal() {
  const role = document.getElementById('usr-role').value;
  const modo = document.getElementById('usr-obras-modo')?.value;
  if (role === 'admin' || modo !== 'especificas') return { acessoObras: 'todas', obrasPermitidas: [] };
  const obrasPermitidas = Array.from(document.querySelectorAll('.usr-obra-chk:checked')).map(c => c.value);
  return { acessoObras: 'especificas', obrasPermitidas };
}

/** Módulos marcados no modal. Vazio = padrão (funcionários/presença/almocos). */
function lerModulosRhDoModal() {
  const role = document.getElementById('usr-role')?.value;
  if (role !== 'rh') return null;
  const modulos = {};
  document.querySelectorAll('.usr-modulo-chk').forEach(chk => {
    if (chk.checked) modulos[chk.value] = true;
  });
  return modulos;
}

async function editUsuario(idx) {
  await openModal('modal-usuario');
  const u = DB.usuarios[idx];
  document.getElementById('usr-edit-idx').value = idx;
  document.getElementById('usr-email').value = u.email || u.username || '';
  document.getElementById('usr-name').value = u.name;
  // Usuários legados podem estar gravados como `mestre`; o select usa o papel canônico.
  document.getElementById('usr-role').value = u.role === 'mestre' ? 'encarregado' : (u.role || 'pendente');
  document.getElementById('usr-email').disabled = true; // Impede alteração do e-mail de acesso
  const modoEl = document.getElementById('usr-obras-modo');
  if (modoEl) modoEl.value = u.acessoObras === 'especificas' ? 'especificas' : 'todas';
  const modulos = u.role === 'rh' && u.modulosPermitidos && typeof u.modulosPermitidos === 'object'
    ? u.modulosPermitidos
    : { funcionarios: true, presenca: true, almocos: true };
  document.querySelectorAll('.usr-modulo-chk').forEach(chk => {
    chk.checked = modulos[chk.value] === true;
  });
  renderUsrObrasLista(u.obrasPermitidas);
  toggleUsrObras();
}

async function deleteUsuario(idx) {
  const targetUser = DB.usuarios[idx];
  if (!targetUser) return;

  if (targetUser.role === 'admin' && DB.usuarios.filter(u => u.role === 'admin').length <= 1) {
    toast('Não é possível remover o único administrador restante!', 'error');
    return;
  }
  const confirmado = await confirmarAcao({ titulo: 'Remover usuário', mensagem: `Remover usuário "${targetUser.name || targetUser.email}" desta empresa?`, rotuloConfirmar: 'Remover', destrutivo: true });
  if (confirmado) {
    const email = (targetUser.email || targetUser.username || '').trim().toLowerCase();
    const sessao = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');

    // Revogação de cargo/passaporte/convite é feita no servidor, com Admin SDK.
    try {
      await cargoApiRequest({
        acao: 'remover_usuario',
        uid: targetUser.uid || undefined,
        email,
        tenantId: sessao.tenantId
      });
    } catch (e) {
      toast('Erro ao remover usuário: ' + (e.message || e), 'error');
      return;
    }

    DB.usuarios.splice(idx, 1);
    await persistDB();
    renderAdmin();
    toast('Usuário removido da empresa com sucesso!');
  }
}

// ==================== MODAL UTILS (DYNAMIC FETCH) ====================
// Super Admin: banner de seleção de empresa dentro do modal
async function injectSuperAdminTenantBanner(modalContent) {
  try {
    const tenantsSnap = await firebase.database().ref('tenants').once('value');
    const tenants = tenantsSnap.val() || {};
    const options = Object.entries(tenants)
      .map(([id, t]) => {
        const nome = (t.config && t.config.nomeEmpresa) || id;
        const selected = (superAdminActiveTenant && superAdminActiveTenant.id === id) ? 'selected' : '';
        return `<option value="${id}" ${selected}>${nome}</option>`;
      }).join('');

    const banner = document.createElement('div');
    banner.id = 'sa-tenant-banner';
    banner.style.cssText = 'background:var(--yellow,#f59e0b22);border:1px solid var(--yellow,#f59e0b);border-radius:8px;padding:10px 14px;margin-bottom:14px;display:flex;align-items:center;gap:10px;font-size:13px;';
    banner.innerHTML = `
    <span style="font-weight:600;white-space:nowrap"><span class="material-symbols-outlined md-16" style="vertical-align:middle;">domain</span> Empresa:</span>
    <select id="sa-tenant-select" style="flex:1;padding:5px 8px;border-radius:6px;border:1px solid var(--border);background:var(--bg2);color:var(--text1);font-size:13px;">
      <option value="">— Selecione uma empresa —</option>
      ${options}
    </select>
    <button onclick="applySuperAdminTenant()" style="padding:5px 12px;border-radius:6px;background:var(--accent,#f59e0b);color:#fff;border:none;cursor:pointer;font-weight:600;white-space:nowrap">Carregar</button>
  `;
    modalContent.insertBefore(banner, modalContent.firstChild);

    // Se já tem tenant ativo, carrega automaticamente sem precisar clicar
    if (superAdminActiveTenant) {
      const badge = document.createElement('div');
      badge.style.cssText = 'font-size:11px;color:var(--green,#22c55e);margin-top:4px;';
      badge.innerHTML = `<span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;color:var(--green);">check_circle</span> Operando em: ${superAdminActiveTenant.nome}`;
      banner.appendChild(badge);
    }
  } catch (e) {
    console.error('Erro ao carregar tenants para Super Admin:', e);
  }
}

async function applySuperAdminTenant() {
  const sel = document.getElementById('sa-tenant-select');
  if (!sel || !sel.value) { toast('Selecione uma empresa!', 'error'); return; }
  const nome = sel.options[sel.selectedIndex].text;
  toast('Carregando dados de ' + nome + '...');
  await loadTenantAsSuperAdmin(sel.value, nome);
  // Atualiza o badge no banner
  const banner = document.getElementById('sa-tenant-banner');
  if (banner) {
    let badge = banner.querySelector('.sa-badge');
    if (!badge) { badge = document.createElement('div'); badge.className = 'sa-badge'; badge.style.cssText = 'font-size:11px;color:var(--green,#22c55e);margin-top:4px;'; banner.appendChild(badge); }
    badge.innerHTML = '<span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;color:var(--green);">check_circle</span> Operando em: ' + nome;
  }
  toast('Empresa ' + nome + ' carregada! Agora você pode salvar.', 'success');
}

// ==================== DIÁLOGO DE CONFIRMAÇÃO PRÓPRIO ====================
// Substitui o diálogo nativo do navegador (pacote 3 da auditoria de UX, 13/12/2026):
// mesmo padrão visual dos modais, botão com o rótulo da ação, variante
// destrutiva em vermelho e foco inicial no Cancelar nas ações destrutivas.
// Esc e clique fora cancelam. Retorna Promise<boolean>: confirmar = true,
// cancelar/fechar = false. Fica acima do modal de formulário (descartar
// alterações pergunta por cima do modal aberto).
let _confirmacaoAberta = null;

function confirmarAcao(opcoes) {
  const opts = typeof opcoes === 'string' ? { mensagem: opcoes } : (opcoes || {});
  const destrutivo = !!opts.destrutivo;
  return new Promise((resolve) => {
    // Uma confirmação por vez: a anterior fecha como cancelada.
    if (_confirmacaoAberta) _confirmacaoAberta(false);
    const overlay = document.createElement('div');
    overlay.className = 'confirmacao-overlay';
    overlay.innerHTML = `
      <div class="confirmacao-box" role="alertdialog" aria-modal="true"
           aria-labelledby="confirmacao-titulo" aria-describedby="confirmacao-mensagem">
        <div class="modal-header">
          <span class="modal-title" id="confirmacao-titulo"></span>
          <button type="button" class="modal-close" data-acao="cancelar" aria-label="Fechar"><span class="material-symbols-outlined md-18">close</span></button>
        </div>
        <p class="confirmacao-mensagem" id="confirmacao-mensagem"></p>
        <div class="modal-footer confirmacao-footer">
          <button type="button" class="btn btn-secondary" data-acao="cancelar">Cancelar</button>
          <button type="button" class="btn ${destrutivo ? 'btn-danger-solid' : 'btn-primary'}" data-acao="confirmar">Confirmar</button>
        </div>
      </div>`;
    // textContent (não innerHTML): título/mensagem carregam nomes e e-mails.
    overlay.querySelector('#confirmacao-titulo').textContent = opts.titulo || 'Confirmar';
    overlay.querySelector('#confirmacao-mensagem').textContent = opts.mensagem || '';
    const btnCancelar = overlay.querySelector('.confirmacao-footer [data-acao="cancelar"]');
    const btnConfirmar = overlay.querySelector('[data-acao="confirmar"]');
    btnCancelar.textContent = opts.rotuloCancelar || 'Cancelar';
    btnConfirmar.textContent = opts.rotuloConfirmar || 'Confirmar';
    const focoAnterior = document.activeElement;
    function fechar(resultado) {
      document.removeEventListener('keydown', aoTeclar, true);
      overlay.remove();
      if (_confirmacaoAberta === fechar) _confirmacaoAberta = null;
      if (focoAnterior && typeof focoAnterior.focus === 'function') focoAnterior.focus();
      resolve(resultado);
    }
    function aoTeclar(e) {
      // Captura + stopPropagation: o Esc cancela a confirmação sem fechar
      // também o modal de formulário que estiver aberto atrás dela.
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(false); }
    }
    document.addEventListener('keydown', aoTeclar, true);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) fechar(false); });
    overlay.querySelectorAll('[data-acao="cancelar"]').forEach(b =>
      b.addEventListener('click', () => fechar(false)));
    btnConfirmar.addEventListener('click', () => fechar(true));
    _confirmacaoAberta = fechar;
    document.body.appendChild(overlay);
    (destrutivo ? btnCancelar : btnConfirmar).focus();
  });
}
window.confirmarAcao = confirmarAcao;

// ==================== CONFIRMAÇÃO DE DESCARTE DE MODAIS ====================
// Se a pessoa altera um formulário e tenta fechar sem salvar (x, Cancelar,
// clique fora ou Esc), o app pergunta antes de descartar as alterações.
// Modal intacto fecha direto; salvar fecha sem perguntar (fecharModalSalvo
// renova o snapshot antes de fechar).
let _modalAbertoId = null;
let _snapshotModal = null;

// Campos que não sao dados do formulário: seletor de empresa do master e
// filtro de obra do lote não marcam o formulário como alterado.
const CAMPOS_FORA_DO_SNAPSHOT = new Set(['sa-tenant-select', 'lote-obra-filtro']);

// Chave estável do campo no snapshot. Checkboxes gerados em listas (presença
// e almoço em massa, módulos/obras do usuario, itens do lote) não tem id nem
// name: sem a chave por classe+valor eles colidiriam num único registro.
function chaveDoCampoModal(el) {
  if (el.id) return el.id;
  if (el.type === 'checkbox') return 'chk:' + el.className + ':' + el.value;
  if (el.name) return el.name;
  return null;
}

// Valor comparável do campo: checkbox guarda o estado marcado; select
// múltiplo guarda todas as seleções; dinheiro compara o número, para a
// formatação pt-BR automática ao sair do campo não contar como alteracao.
function valorDoCampoModal(el) {
  if (el.type === 'checkbox') return el.checked ? '1' : '0';
  if (el.tagName === 'SELECT' && el.multiple) {
    return Array.from(el.selectedOptions || []).map(o => o.value).join(',');
  }
  if (el.dataset && el.dataset.money === '1' && typeof parseMoney === 'function') {
    return String(parseMoney(el.value));
  }
  return String(el.value == null ? '' : el.value);
}

function capturarSnapshotModal(m) {
  const snap = {};
  const radios = {};
  m.querySelectorAll('input, select, textarea').forEach(el => {
    // Oculto, somente leitura e desabilitado não sao editaveis pela pessoa:
    // totais calculados e codigos automaticos não marcam o formulário.
    if (el.type === 'hidden' || el.readOnly || el.disabled) return;
    if (CAMPOS_FORA_DO_SNAPSHOT.has(el.id)) return;
    if (el.type === 'radio') {
      if (!el.name) return;
      if (!radios[el.name]) radios[el.name] = {};
      radios[el.name][el.value] = !!el.checked;
      return;
    }
    const chave = chaveDoCampoModal(el);
    if (chave) snap[chave] = valorDoCampoModal(el);
  });
  Object.keys(radios).forEach(nome => { snap['radio:' + nome] = radios[nome]; });
  _snapshotModal = snap;
}

function modalEstaMudado() {
  const m = document.getElementById('modal-content');
  if (!m || !_snapshotModal) return false;
  let mudou = false;
  m.querySelectorAll('input, select, textarea').forEach(el => {
    if (el.type === 'hidden') return;
    if (el.type === 'radio') {
      const grupo = el.name ? _snapshotModal['radio:' + el.name] : null;
      if (grupo && String(grupo[el.value] ? '1' : '0') !== String(el.checked ? '1' : '0')) mudou = true;
      return;
    }
    const chave = chaveDoCampoModal(el);
    if (chave && chave in _snapshotModal && valorDoCampoModal(el) !== String(_snapshotModal[chave])) mudou = true;
  });
  return mudou;
}

// Fecha depois de salvar/aplicar a ação: renova o snapshot antes do close
// para a checagem não perguntar "Descartar?" sobre dados já gravados.
function fecharModalSalvo(id) {
  const conteudo = document.getElementById('modal-content');
  if (conteudo) capturarSnapshotModal(conteudo);
  closeModal(id);
}
window.fecharModalSalvo = fecharModalSalvo;

// Quem preenche o formulário DEPOIS de abrir (ex.: editar movimentação)
// renova o snapshot para os valores pré-preenchidos não contarem como
// alteração da pessoa.
function renovarSnapshotModal() {
  const conteudo = document.getElementById('modal-content');
  if (conteudo) capturarSnapshotModal(conteudo);
}
window.renovarSnapshotModal = renovarSnapshotModal;

// Esc fecha o modal pelo mesmo caminho do ×/Cancelar (com a confirmação).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const overlay = document.getElementById('modal-container');
  if (!overlay || !overlay.classList.contains('open') || !_modalAbertoId) return;
  // Galeria/lightbox por cima do modal: o Esc fecha eles, nao o formulario.
  if (window._medicaoGallery) return;
  const lightbox = document.getElementById('lightbox-container');
  if (lightbox && lightbox.classList.contains('open')) return;
  e.preventDefault();
  closeModal(_modalAbertoId);
});

async function openModal(id) {
  const modalContainer = document.getElementById('modal-container');
  const modalContent = document.getElementById('modal-content');

  modalContent.innerHTML = '<div style="padding:20px;text-align:center">Carregando modal...</div>';
  // Fechamento de folha tem 7 colunas e precisa de mais largura no desktop.
  modalContent.classList.toggle('modal-wide', id === 'modal-lote');
  modalContainer.classList.add('open');

  const html = await carregarHTML(`modals/${id}.html`);
  modalContent.innerHTML = html;

  if (id === 'modal-compra' && typeof window.prepareModalCompra === 'function') {
    window.prepareModalCompra(modalContent);
  }

  if (id === 'modal-upgrade') populateUpgradeModal(modalContent);

  // Super Admin: injeta banner de seleção de empresa no topo do modal
  const sessionUser = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
  if (id !== 'modal-upgrade' && sessionUser.role === 'super_admin') {
    await injectSuperAdminTenantBanner(modalContent);
  }

  // Popula os selects de obra (dropdown completo para admin; obra única pré-selecionada).
  const m = modalContent;
  prepararSelectsDeObra(m);
  if (id === 'modal-presenca') {
    const tsel = document.getElementById('pr-trab');
    if (tsel) {
      // Pré-carga antes do filtro, já limitada às obras do usuário
      tsel.innerHTML = trabsNoEscopoAtual(DB.trabalhadores).filter(t => t.status === 'Ativo')
        .map(t => `<option value="${t.cod}">${t.nome}</option>`).join('');
      // Auto-preenche apenas ao criar novo (não ao editar)
      const prEditIdx = document.getElementById('pr-edit-idx') ? parseInt(document.getElementById('pr-edit-idx').value) : -1;
      if (prEditIdx === -1) {
        document.getElementById('pr-data').value = today;
        filterTrabByObra(); // Dispara o filtro inteligente de obras imediatamente ao abrir limpo
        calcPresenca();
      }
    }
  }
  if (id === 'modal-tarefa') {
    const tfEditIdx = document.getElementById('tf-edit-idx') ? parseInt(document.getElementById('tf-edit-idx').value) : -1;
    if (tfEditIdx === -1) {
      document.getElementById('tf-cod').value = nextCod(DB.tarefas, 'TF');
      document.getElementById('tf-criacao').value = today;
      document.getElementById('tf-etapa').value = '';
      document.getElementById('tf-frente').value = '';
      document.getElementById('tf-desc').value = '';
      document.getElementById('tf-resp').value = '';
      document.getElementById('tf-prior').value = 'Média';
      document.getElementById('tf-status').value = 'A fazer';
      document.getElementById('tf-prazo').value = '';
      document.getElementById('tf-conclusao').value = '';
      document.getElementById('tf-perc').value = '0';
      document.getElementById('tf-obs').value = '';
      window._tarefaPhotos = [];
      const fFile = document.getElementById('tf-file');
      if (fFile) fFile.value = '';
      renderTarefaPhotoPreview();
    }
    popularResponsaveisTarefa();
  }
  if (id === 'modal-compra') {
    document.getElementById('cp-num').value = nextCod(DB.compras, 'PC');
    document.getElementById('cp-data').value = today;
    popularEtapasCompra();
  }
  if (id === 'modal-financeiro') {
    const fnEditIdx = document.getElementById('fn-edit-idx') ? parseInt(document.getElementById('fn-edit-idx').value) : -1;
    if (fnEditIdx === -1) {
      document.getElementById('fn-data').value = today;
      // Um destino antigo não pode vincular em silêncio um lançamento novo.
      const destinoNovo = document.getElementById('fn-destino');
      if (destinoNovo) destinoNovo.value = '';
    }
    popularDestinoFinanceiro();
    popularEtapasFinanceiro();
  }
  if (id === 'modal-presenca') {
    const prEditIdx = document.getElementById('pr-edit-idx') ? parseInt(document.getElementById('pr-edit-idx').value) : -1;
    if (prEditIdx === -1) calcPresenca();
  }
  if (id === 'modal-obra') {
    const obEditIdx = document.getElementById('ob-edit-idx') ? parseInt(document.getElementById('ob-edit-idx').value) : -1;
    if (obEditIdx === -1) document.getElementById('ob-cod').value = nextCod(DB.obras, 'OB');
  }
  if (id === 'modal-trabalhador') {
    window._currentTrFoto = null;
    const trEditIdx = document.getElementById('tr-idx') ? parseInt(document.getElementById('tr-idx').value) : -1;
    if (trEditIdx === -1) {
      document.getElementById('tr-cod').value = nextCod(DB.trabalhadores, 'TR');
      document.getElementById('tr-admissao').value = today;
      const fUrl = document.getElementById('tr-foto-url');
      if (fUrl) fUrl.value = '';
      const fPreview = document.getElementById('tr-foto-preview');
      if (fPreview) fPreview.style.display = 'none';
      const histGrpNovo = document.getElementById('tr-fin-historico-grp');
      if (histGrpNovo) histGrpNovo.style.display = 'none';
      const trJornadaNovo = document.getElementById('tr-jornada');
      if (trJornadaNovo && typeof window.cltRegimeJornada === 'function') {
        trJornadaNovo.value = window.cltRegimeJornada(today).tetoSemanal;
      }
    }
    if (typeof window.toggleTrabCltFields === 'function') window.toggleTrabCltFields();
    const fInput = document.getElementById('tr-foto');
    if (fInput) {
      fInput.onchange = () => handleFileUpload(fInput, 'tr-foto-preview', 'tr-foto-url');
    }
  }
  if (id === 'modal-estoque') {
    const esEditIdx = document.getElementById('es-edit-idx') ? parseInt(document.getElementById('es-edit-idx').value) : -1;
    if (esEditIdx === -1) document.getElementById('es-cod').value = nextCod(DB.estoque, 'ES');
  }
  if (id === 'modal-movest') {
    document.getElementById('mv-data').value = today;
    popularMateriaisMovEstoque();
  }
  if (id === 'modal-orcamento') {
    const ocEditIdx = parseEditIdx(document.getElementById('oc-edit-idx')?.value);
    const filtroObra = document.getElementById('orc-filtro-obra')?.value;
    const selObra = m.querySelector('#oc-obra');
    if (ocEditIdx === -1 && filtroObra && selObra && [...selObra.options].some(o => o.value === filtroObra)) {
      selObra.value = filtroObra;
    }
    popularEtapasOrcamento();
  }
  if (id === 'modal-medicao') {
    const mdEditIdx = document.getElementById('md-edit-idx') ? parseInt(document.getElementById('md-edit-idx').value) : -1;
    if (mdEditIdx === -1) {
      document.getElementById('md-semana').value = today;
      window._medicaoPhotos = [];
      const aprov = document.getElementById('md-aprovacao');
      if (aprov) aprov.value = 'Pendente';
      const pgto = document.getElementById('md-pgto-status');
      if (pgto) pgto.value = 'Pendente';
      populateMedicaoServicos();
      populateMedicaoDatalists();
      onMedicaoServicoChange();
      recalcMedicao();
      renderMedicaoPhotoPreview();
    }
  }
  if (id === 'modal-almoco') {
    const osel = m.querySelector('#al-obra');
    if (osel) osel.innerHTML = DB.obras.map(o => `<option value="${o.cod}">${o.cod} — ${o.nome}</option>`).join('');
    atualizarDatalistEquipesAlmoco();
    m.querySelector('#al-data').value = today;
    calcAlmocoTotal();
    const alStatus = document.getElementById('al-status');
    if (alStatus) alStatus.value = 'Pendente';
    const alValpago = document.getElementById('al-valpago');
    if (alValpago) alValpago.value = '';
    if (typeof toggleAlmocoParcial === 'function') toggleAlmocoParcial();
    const radioIndiv = m.querySelector('input[name="al-modo"][value="individual"]');
    if (radioIndiv) { radioIndiv.checked = true; }
    const indivGrp = document.getElementById('al-indiv-panel') || document.getElementById('al-indiv-grp');
    const massaGrp = document.getElementById('al-massa-grp');
    if (indivGrp) indivGrp.style.display = '';
    if (massaGrp) massaGrp.style.display = 'none';
  }
  if (id === 'modal-usuario') {
    if (document.getElementById('usr-edit-idx') && document.getElementById('usr-edit-idx').value === '-1') {
      document.getElementById('usr-email').value = '';
      document.getElementById('usr-email').disabled = false;
      document.getElementById('usr-name').value = '';
      document.getElementById('usr-role').value = 'engenheiro';
      const modoNovo = document.getElementById('usr-obras-modo');
      if (modoNovo) modoNovo.value = 'todas';
      renderUsrObrasLista([]);
      toggleUsrObras();
    }
  }
  _modalAbertoId = id;
  setTimeout(() => {
    const container = document.getElementById('modal-container');
    if (_modalAbertoId === id && container && container.classList.contains('open')) {
      capturarSnapshotModal(modalContent);
    }
  }, 0);
}

async function closeModal(id) {
  // Pergunta antes de fechar com alterações não salvas: "Continuar
  // editando" mantém o modal aberto com os dados digitados. Sem
  // alterações (ou após salvar), fecha na hora, como antes.
  // Retorna true se fechou, false se a pessoa desistiu de fechar.
  if (id && modalEstaMudado()) {
    const descartar = await confirmarAcao({
      titulo: 'Descartar alterações?',
      mensagem: 'Você alterou este formulário e ainda não salvou.',
      rotuloConfirmar: 'Descartar',
      rotuloCancelar: 'Continuar editando',
      destrutivo: true
    });
    if (!descartar) return false;
  }
  document.getElementById('modal-container').classList.remove('open');
  _modalAbertoId = null;
  _snapshotModal = null;
  const editIdx = document.getElementById('usr-edit-idx');
  if (id === 'modal-usuario' && editIdx) editIdx.value = '-1';
  const alEditIdx = document.getElementById('al-edit-idx');
  if (id === 'modal-almoco' && alEditIdx) {
    alEditIdx.value = '-1';
    const radioIndiv = document.querySelector('input[name="al-modo"][value="individual"]');
    if (radioIndiv) radioIndiv.checked = true;
    const indivGrp = document.getElementById('al-indiv-panel') || document.getElementById('al-indiv-grp');
    const massaGrp = document.getElementById('al-massa-grp');
    if (indivGrp) indivGrp.style.display = '';
    if (massaGrp) massaGrp.style.display = 'none';
  }
  const tfEditIdx = document.getElementById('tf-edit-idx');
  if (id === 'modal-tarefa' && tfEditIdx) tfEditIdx.value = '-1';
  const obEditIdx = document.getElementById('ob-edit-idx');
  if (id === 'modal-obra' && obEditIdx) obEditIdx.value = '-1';
  const prEditIdx = document.getElementById('pr-edit-idx');
  if (id === 'modal-presenca' && prEditIdx) prEditIdx.value = '-1';
  const esEditIdx = document.getElementById('es-edit-idx');
  if (id === 'modal-estoque' && esEditIdx) esEditIdx.value = '-1';
  const mvEditIdx = document.getElementById('mv-edit-idx');
  if (id === 'modal-movest' && mvEditIdx) mvEditIdx.value = '-1';
  const cpEditIdx = document.getElementById('cp-edit-idx');
  if (id === 'modal-compra' && cpEditIdx) cpEditIdx.value = '-1';
  const fnEditIdx = document.getElementById('fn-edit-idx');
  if (id === 'modal-financeiro' && fnEditIdx) fnEditIdx.value = '-1';
  const ocEditIdx = document.getElementById('oc-edit-idx');
  if (id === 'modal-orcamento' && ocEditIdx) ocEditIdx.value = '-1';
  const mdEditIdx = document.getElementById('md-edit-idx');
  if (id === 'modal-medicao' && mdEditIdx) {
    mdEditIdx.value = '-1';
    window._medicaoPhotos = [];
  }
  const trEditIdx = document.getElementById('tr-idx');
  if (id === 'modal-trabalhador' && trEditIdx) trEditIdx.value = '-1';
  return true;
}

function filterTrabByObra() {
  const tsel = document.getElementById('pr-trab');
  const osel = document.getElementById('pr-obra');
  const listaMassa = document.getElementById('pr-lista-trabs-massa');
  if (!tsel || !osel) return;

  const obraSelecionada = osel.value;
  // Sem vínculo explícito com a obra não é elegível: nunca "todas as obras".
  const filtered = trabalhadoresDaObraTela(obraSelecionada).filter(t =>
    t.status === 'Ativo' && (window.trabNaObra ? window.trabNaObra(t, obraSelecionada) : true));

  // 1. Popula Select Individual
  if (filtered.length === 0) {
    tsel.innerHTML = '<option value="">Nenhum trabalhador nesta obra</option>';
    document.getElementById('pr-diaria').value = '';
    document.getElementById('pr-funcao').value = '';
  } else {
    tsel.innerHTML = filtered.map(t => `<option value="${t.cod}">${t.nome}</option>`).join('');
  }

  // 2. Popula Lista de Checkboxes para Modo Massa — cada linha mostra a
  // função, a diária da ficha do trabalhador e o total que ele receberia
  // com as horas/status do formulário (prévia por trabalhador; o save
  // calcula o total de cada um com a própria diária — ver calcCustoPresenca).
  if (listaMassa) {
    listaMassa.innerHTML = filtered.length > 0
      ? filtered.map(t => `
        <label class="form-check-item">
          <input type="checkbox" class="pr-massa-check" value="${t.cod}">
          <span class="form-check-item-main">
            <span class="form-check-item-name">${t.nome}</span>
            <span class="form-check-item-meta">${t.funcao || '—'} • Diária ${fmt(t.diaria)}</span>
            <span class="form-check-item-meta">Total: <b class="pr-massa-total" data-cod="${t.cod}">${fmt(0)}</b></span>
          </span>
        </label>
      `).join('')
      : '<p class="form-check-empty">Nenhum funcionário ativo na obra.</p>';
  }

  // Prévia dos totais por trabalhador (modo massa).
  if (typeof atualizarTotaisMassa === 'function') atualizarTotaisMassa();

  fillTrabInfo();
}

// Prévia do total por trabalhador no modo massa: cada linha da lista mostra
// o total que aquele trabalhador receberia com as horas e o status do
// formulário, calculado com a diária da ficha dele (regra única — ver
// calcCustoPresenca). Chamado ao montar a lista e a cada recálculo do
// formulário em massa (calcPresenca/calcTotalManual).
function atualizarTotaisMassa() {
  const spans = typeof document.querySelectorAll === 'function'
    ? document.querySelectorAll('.pr-massa-total') : [];
  if (!spans || spans.length === 0) return;
  const presenca = document.getElementById('pr-presenca')?.value || 'Presente';
  const hnorm = parseFloat(document.getElementById('pr-hnorm')?.value) || 0;
  const hextra = parseFloat(document.getElementById('pr-hextra')?.value) || 0;
  const trabs = (typeof window !== 'undefined' && window.DB && DB.trabalhadores) ? DB.trabalhadores : [];
  spans.forEach(sp => {
    const cod = sp.dataset ? sp.dataset.cod : (sp.getAttribute ? sp.getAttribute('data-cod') : '');
    const t = trabs.find(x => x && x.cod === cod);
    if (!t) return;
    // CLT em massa: prévia zero — o ponto alimenta o fechamento mensal.
    const ehCLTMassa = typeof window.trabalhadorCLT === 'function' && window.trabalhadorCLT(t);
    sp.textContent = fmt(ehCLTMassa ? 0 : calcCustoPresenca({
      diaria: t.diaria,
      presenca,
      hnorm,
      hextra,
      isInformal: t.vinculo === 'Informal'
    }));
  });
}

function fillTrabInfo() {
  const trabEl = document.getElementById('pr-trab');
  if (!trabEl) return;
  // Em massa, função/diária/total são da ficha de cada selecionado: o
  // trabalhador do select individual não pode repovoar esses campos
  // (valor fantasma) nem esconder a H. Extra compartilhada do lote.
  const emMassa = typeof document.querySelector === 'function' &&
    document.querySelector('input[name="pr-modo"]:checked')?.value === 'massa';
  if (emMassa) { calcPresenca(); return; }
  const sel = trabEl.value;
  const t = DB.trabalhadores.find(x => x.cod === sel);

  // Regra SaaS: Informal não tem Hora Extra
  const hExtGrp = document.getElementById('pr-hextra-grp');
  const isInformal = t && t.vinculo === 'Informal';

  if (hExtGrp) {
    // Esconde o grupo de hora extra se for informal
    hExtGrp.style.display = isInformal ? 'none' : '';
    if (isInformal) {
      document.getElementById('pr-hextra').value = 0;
    }
  }

  if (t) {
    document.getElementById('pr-funcao').value = t.funcao;
    setMoneyInput('pr-diaria', t.diaria);
    calcPresenca();
  }
}

function fillMatInfo() {
  const sel = document.getElementById('mv-mat').value;
  const e = DB.estoque.find(x => x.cod === sel);
  if (e) {
    document.getElementById('mv-matname').value = e.mat;
    setMoneyInput('mv-vunit', e.custo);
    calcMovTotal();
  }
}

function calcPresenca() {
  const entrada = document.getElementById('pr-entrada')?.value || '07:00';
  const saida = document.getElementById('pr-saida')?.value || '17:00';
  const presenca = document.getElementById('pr-presenca')?.value;

  if (presenca === 'Falta') {
    document.getElementById('pr-total').value = formatMoneyBR(0);
    document.getElementById('pr-hnorm').value = 0;
    document.getElementById('pr-hextra').value = 0;
    if (typeof window.syncValpagoPorStatus === 'function') window.syncValpagoPorStatus('pr');
    return;
  }

  const trabCod = document.getElementById('pr-trab')?.value;
  const trabData = (window.DB && DB.trabalhadores) ? DB.trabalhadores.find(t => t.cod === trabCod) : {};
  const emMassaCalc = typeof document.querySelector === 'function' && document.querySelector('input[name="pr-modo"]:checked')?.value === 'massa';
  const isInformal = !emMassaCalc && trabData && trabData.vinculo === 'Informal';

  const diaria = parseMoney(document.getElementById('pr-diaria').value);

  // Hora extra é informada explicitamente: trocar entrada/saída recalcula
  // as horas normais, mas preserva as extras já digitadas (antes zerava).
  let hextra = parseFloat(document.getElementById('pr-hextra').value) || 0;
  if (isInformal) {
    hextra = 0;
    document.getElementById('pr-hextra').value = '0.0';
  }

  let hnorm;
  if (presenca === 'Meio período') {
    hnorm = 4.0;
  } else {
    const [eh, em] = entrada.split(':').map(Number);
    const [sh, sm] = saida.split(':').map(Number);
    const hTrabalhadas = Math.max(0, (sh * 60 + sm - eh * 60 - em) / 60);
    hnorm = Math.min(hTrabalhadas, 8);
  }

  document.getElementById('pr-hnorm').value = hnorm.toFixed(1);
  document.getElementById('pr-hextra').value = hextra.toFixed(1);
  // Regra única de custo de presença (ver calcCustoPresenca em utils.module.js).
  // Em massa o total é calculado por trabalhador no save: não exibir aqui um
  // valor único (calculado com a diária do campo) que não será usado.
  const emMassa = typeof document.querySelector === 'function' && document.querySelector('input[name="pr-modo"]:checked')?.value === 'massa';
  if (emMassa) {
    // Em massa o total é por trabalhador: atualiza a prévia de cada linha.
    if (typeof atualizarTotaisMassa === 'function') atualizarTotaisMassa();
  } else {
    const ehCLT = typeof window.trabalhadorCLT === 'function' && window.trabalhadorCLT(trabData);
    document.getElementById('pr-total').value = formatMoneyBR(ehCLT ? 0 : calcCustoPresenca({ diaria, presenca, hnorm, hextra, isInformal }));
  }
  if (typeof window.syncValpagoPorStatus === 'function') window.syncValpagoPorStatus('pr');
}

function calcTotalManual() {
  const hnorm = parseFloat(document.getElementById('pr-hnorm').value) || 0;
  let hextra = parseFloat(document.getElementById('pr-hextra').value) || 0;
  const diaria = parseMoney(document.getElementById('pr-diaria').value);
  const presenca = document.getElementById('pr-presenca')?.value;

  const trabCod = document.getElementById('pr-trab')?.value;
  const trabData = (window.DB && DB.trabalhadores) ? DB.trabalhadores.find(t => t.cod === trabCod) : {};
  const emMassaManual = typeof document.querySelector === 'function' && document.querySelector('input[name="pr-modo"]:checked')?.value === 'massa';
  const isInformal = !emMassaManual && trabData && trabData.vinculo === 'Informal';

  if (isInformal) {
    hextra = 0; // Tranca horas extras de Informais quando ditam manualmente
    document.getElementById('pr-hextra').value = '0.0';
  }

  // Regra única de custo de presença (ver calcCustoPresenca em utils.module.js).
  // Em massa o total é calculado por trabalhador no save: não exibir aqui um
  // valor único que não será usado.
  const emMassa = typeof document.querySelector === 'function' && document.querySelector('input[name="pr-modo"]:checked')?.value === 'massa';
  if (emMassa) {
    // Em massa o total é por trabalhador: atualiza a prévia de cada linha.
    if (typeof atualizarTotaisMassa === 'function') atualizarTotaisMassa();
  } else {
    const ehCLT = typeof window.trabalhadorCLT === 'function' && window.trabalhadorCLT(trabData);
    const total = ehCLT ? 0 : calcCustoPresenca({ diaria, presenca, hnorm, hextra, isInformal });
    document.getElementById('pr-total').value = formatMoneyBR(total);
  }
  if (typeof window.syncValpagoPorStatus === 'function') window.syncValpagoPorStatus('pr');
}

// calcAvanco, calcMovTotal, calcCompraTotal, calcFinDiff, calcOrcTotal
// declarados abaixo junto ao restante das funções de cálculo de formulário

// ==================== SAVE FUNCTIONS ====================
async function saveObra() {

  const cod = document.getElementById('ob-cod').value.trim();
  if (!exigir('ob-cod', 'Informe o código da obra')) return;
  if (!exigir('ob-nome', 'Informe o nome da obra')) return;
  const editIdx = parseEditIdx(document.getElementById('ob-edit-idx').value);
  // Verifica unicidade do código (exceto ao editar o próprio registro)
  const duplicado = DB.obras.some((o, i) => o.cod === cod && i !== editIdx);
  if (duplicado) { toast(`Código "${cod}" já existe! Use outro.`, 'error'); return; }
  const data = {
    cod, nome: document.getElementById('ob-nome').value,
    end: document.getElementById('ob-end').value,
    tipo: document.getElementById('ob-tipo').value,
    status: document.getElementById('ob-status').value,
    inicio: document.getElementById('ob-inicio').value,
    prazo: document.getElementById('ob-prazo').value,
    orc: parseMoney(document.getElementById('ob-orc').value),
    mestre: document.getElementById('ob-mestre').value,
    eng: document.getElementById('ob-eng').value,
    cliente: document.getElementById('ob-cliente').value,
    cliente_contato: document.getElementById('ob-cliente-contato').value,
    contrato_tipo: document.getElementById('ob-contrato-tipo').value,
    obs: document.getElementById('ob-obs').value
  };
  if (editIdx >= 0) {
    DB.obras[editIdx] = data;
    toast('Obra atualizada!');
  } else {
    // Validação SaaS: Limite de Obras (enforcement definitivo nas Firebase Rules)
    const limite = getPlanLimits().obras;
    if (DB.obras.length >= limite) {
      toast(`Seu plano atingiu o limite de ${limite} obras. Faça upgrade para cadastrar mais!`, 'error');
      return;
    }
    if (DB.obras.length === 0 && typeof obrTrack === 'function') {
      obrTrack('first_project_created', { project_type: data.tipo });
    }
    DB.obras.push(data);
    toast('Obra cadastrada!');
  }
  fecharModalSalvo('modal-obra'); await persistDB(); renderObras(); renderDashboard();
  if (typeof document !== 'undefined' && document.getElementById('page-obra-detalhe')) renderObraDetalhe();
}

async function editObra(idx) {
  await openModal('modal-obra');
  document.getElementById('ob-edit-idx').value = idx;
  const o = DB.obras[idx];
  document.getElementById('ob-cod').value = o.cod;
  document.getElementById('ob-nome').value = o.nome;
  document.getElementById('ob-end').value = o.end;
  document.getElementById('ob-tipo').value = o.tipo;
  document.getElementById('ob-status').value = o.status;
  document.getElementById('ob-inicio').value = o.inicio;
  document.getElementById('ob-prazo').value = o.prazo;
  setMoneyInput('ob-orc', o.orc);
  document.getElementById('ob-mestre').value = o.mestre;
  document.getElementById('ob-eng').value = o.eng;
  document.getElementById('ob-cliente').value = o.cliente;
  document.getElementById('ob-cliente-contato').value = o.cliente_contato || '';
  document.getElementById('ob-contrato-tipo').value = o.contrato_tipo || 'Administração';
  document.getElementById('ob-obs').value = o.obs;
}

// Bloco de RH do vínculo CLT no cadastro do trabalhador.
window.toggleTrabCltFields = function () {
  const bloco = document.getElementById('tr-clt-fields');
  const vinculo = document.getElementById('tr-vinculo');
  const ehCLT = !!(vinculo && vinculo.value === 'CLT');
  if (bloco) bloco.style.display = ehCLT ? '' : 'none';
  // Diária é campo de diarista: some no CLT. O valor gravado é preservado
  // de propósito (trocar de vínculo não apaga dado), mas não é exibido
  // como se fizesse parte do fechamento mensal.
  const diariaGrp = document.getElementById('tr-diaria-grp');
  if (diariaGrp) diariaGrp.style.display = ehCLT ? 'none' : '';
  window.atualizarHintJornadaClt();
};

// Escala 5x2 (EC 141/2026): mostra o teto legal vigente e avisa, sem
// bloquear, quando a jornada cadastrada passa dele.
window.atualizarHintJornadaClt = function () {
  const hint = document.getElementById('tr-jornada-hint');
  const campo = document.getElementById('tr-jornada');
  if (!hint || !campo || typeof window.cltRegimeJornada !== 'function') return;
  const regime = window.cltRegimeJornada(new Date().toISOString().slice(0, 10));
  const jornada = parseFloat(campo.value) || 0;
  let texto = `Teto legal vigente: ${regime.tetoSemanal}h/semana, ${regime.folgasSemanais} folga(s), divisor ${regime.divisor} (escala 5x2).`;
  if (regime.tetoSemanal === 42) {
    texto += ' Na transição, 42h podem ser 5 dias de 8h24 sem os 24 min virarem hora extra.';
  }
  if (jornada > regime.tetoSemanal) {
    texto += ` ⚠ Jornada de ${String(jornada).replace('.', ',')}h acima do teto: o fechamento usa o divisor ${regime.divisor} e sinaliza a divergência.`;
  }
  hint.textContent = texto;
};

async function saveTrabalhador() {

  // Obtém o índice do campo oculto (mais seguro que variável global)
  const hiddenIdxVal = document.getElementById('tr-idx') ? document.getElementById('tr-idx').value : '-1';
  const editIdx = parseInt(hiddenIdxVal) >= 0 ? parseInt(hiddenIdxVal) : -1;

  const cod = document.getElementById('tr-cod').value.trim();
  if (!exigir('tr-cod', 'Informe o código')) return;
  if (!exigir('tr-nome', 'Informe o nome completo')) return;

  // Verifica unicidade do código (desconsiderando o registro em edição)
  const duplicado = DB.trabalhadores.some((t, i) => t.cod === cod && i !== editIdx);
  if (duplicado) { toast(`Código "${cod}" já existe! Use outro.`, 'error'); return; }

  // Obras do trabalhador: normaliza a lista e não permite vínculo fora do escopo do usuário.
  const obrasDigitadas = lerObrasDoFormTrabalhador();
  const obrasTrab = window.parseObrasTrabalhador
    ? window.parseObrasTrabalhador({ obras: obrasDigitadas })
    : String(obrasDigitadas || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
  const escopoAtual = escopoObrasDaSessao();
  if (Array.isArray(escopoAtual) && obrasTrab.some(o => !escopoAtual.includes(o))) {
    toast('Você só pode vincular o trabalhador às obras do seu acesso.', 'error');
    return;
  }

  const data = {
    cod, nome: document.getElementById('tr-nome').value.trim(),
    cpf: document.getElementById('tr-cpf').value,
    funcao: document.getElementById('tr-funcao').value,
    vinculo: document.getElementById('tr-vinculo').value,
    equipe: document.getElementById('tr-equipe').value,
    obras: obrasTrab.join(', '),
    diaria: parseMoney(document.getElementById('tr-diaria').value),
    // RH do CLT (fechamento mensal). Gravado sempre para não perder o
    // dado ao trocar de vínculo; só vale com vínculo CLT + salário base.
    salarioBase: parseMoney(document.getElementById('tr-salario-base')?.value),
    jornadaSemanal: parseFloat(document.getElementById('tr-jornada')?.value)
      || (typeof window.cltRegimeJornada === 'function'
        ? window.cltRegimeJornada(new Date().toISOString().slice(0, 10)).tetoSemanal : 44),
    valeTransporte: parseMoney(document.getElementById('tr-vale-transporte')?.value),
    valeAlimentacao: parseMoney(document.getElementById('tr-vale-alimentacao')?.value),
    pgto: document.getElementById('tr-pgto').value,
    pixtipo: document.getElementById('tr-pixtipo').value,
    pixkey: window.cleanPixKey ? window.cleanPixKey(document.getElementById('tr-pixkey').value, document.getElementById('tr-pixtipo').value) : document.getElementById('tr-pixkey').value,
    contato: document.getElementById('tr-contato').value,
    status: document.getElementById('tr-status').value,
    admissao: document.getElementById('tr-admissao').value,
    endereco: document.getElementById('tr-endereco').value,
    cidade: document.getElementById('tr-cidade').value,
    foto: document.getElementById('tr-foto-url')?.value || (editIdx >= 0 ? DB.trabalhadores[editIdx].foto : null)
  };

  // Cadastro de pessoas é sensível: canteiro solicita, admin decide e aplica.
  // Admin (requerAprovacao() === false) edita direto.
  if (typeof window.desviarParaAprovacao === 'function'
    && typeof window.requerAprovacao === 'function' && window.requerAprovacao('trabalhadores')) {
    if (editIdx >= 0) {
      toast('Alteração de cadastro exige aprovação. Solicite ao administrador.', 'warning');
      return;
    }
    const desviado = await window.desviarParaAprovacao('trabalhador_add', { trabalhador: data },
      `Incluir trabalhador ${data.nome || cod} (${cod})`);
    if (desviado) { if (desviado === true) fecharModalSalvo('modal-trabalhador'); return; }
  }

  if (editIdx >= 0 && DB.trabalhadores[editIdx]) {
    // 1. Captura Segura dos Dados Antigos ANTES de atualizar
    const oldWorker = { ...DB.trabalhadores[editIdx] };
    const oldName = (oldWorker.nome || '').trim();
    const oldCod = (oldWorker.cod || '').trim();

    const newName = (data.nome || '').trim();
    const newCod = (data.cod || '').trim();

    DB.trabalhadores[editIdx] = data; // Atualiza o cadastro principal

    // 2. Propagação em Cascata (Se Nome OU Código mudaram)
    if ((oldName !== newName && newName) || (oldCod !== newCod && newCod)) {
      console.log(`[Sync] Propagando alteração de "${oldName}" (${oldCod}) para "${newName}" (${newCod})...`);

      // 1. Presença (Folha de Ponto) — Vínculo primário por Código (trab) ou Nome
      if (DB.presenca) {
        DB.presenca.forEach(p => {
          if (p.trab === oldCod || p.nome === oldName) {
            p.nome = newName;
            p.trab = newCod;
          }
        });
      }

      // 2. Tarefas (Responsável)
      if (DB.tarefas) {
        DB.tarefas.forEach(t => {
          if (t.resp === oldName) t.resp = newName;
        });
      }

      // 3. Financeiro (Fornecedor/Beneficiário)
      if (DB.financeiro) {
        DB.financeiro.forEach(f => {
          if (f.forn === oldName) f.forn = newName;
          // Se for pagamento de diária gerado automaticamente, o vínculo de código pode estar em outro lugar,
          // mas o campo 'forn' é o principal para busca na tela.
        });
      }

      // 4. Medições (Equipe Terceira)
      if (DB.medicao) {
        DB.medicao.forEach(m => {
          if (m.equipe === oldName) m.equipe = newName;
        });
      }

      // 5. Almoços (Empreiteiro/Responsável)
      if (DB.almocos) {
        DB.almocos.forEach(a => {
          if (a.empreiteiro === oldName) a.empreiteiro = newName;
        });
      }

      // 6. Cadastro de Obras (Mestre Responsável)
      if (DB.obras) {
        DB.obras.forEach(o => {
          if (o.mestre === oldName) o.mestre = newName;
        });
      }
    }

    // Retroactive: se a diária mudou, recalcula presenças não pagas
    const oldDiaria = oldWorker.diaria || 0;
    const newDiaria = data.diaria || 0;
    const ehCLTAposEdicao = typeof window.trabalhadorCLT === 'function' && window.trabalhadorCLT(data);
    if (newDiaria !== oldDiaria && DB.presenca && !ehCLTAposEdicao) {
      DB.presenca.forEach(p => {
        if (p.trab !== oldCod && p.nome !== oldName) return;
        if (p.pgtoStatus === 'Pago') return;
        p.diaria = newDiaria;
        p.total = calcCustoPresenca({
          diaria: newDiaria,
          presenca: p.presenca,
          // Informal presente sem hnorm gravado continua valendo a diária.
          hnorm: p.vinculo === 'Informal' && p.presenca === 'Presente' ? (p.hnorm || 8) : p.hnorm,
          hextra: p.hextra,
          isInformal: p.vinculo === 'Informal'
        });
      });
      console.log(`[Retroactive] Presenças não pagas de "${oldName}" recalculadas com diária R$ ${newDiaria}`);
    }

    toast('Cadastro e históricos atualizados!');
  } else {
    const trabalhadorJaExistia = DB.trabalhadores.length > 0;
    DB.trabalhadores.push(data);
    if (typeof obrTrackFunil === 'function') {
      obrTrackFunil('first_worker_registered', { jaExistia: trabalhadorJaExistia, tenantId: DB.tenantId || DB.slug, planoPretendido: DB.planoPretendido, trialExpiracao: DB.trialExpiracao });
    }
    toast('Novo trabalhador cadastrado!');
  }

  fecharModalSalvo('modal-trabalhador');

  // Atualizações Globais na UI (antes do sync para UX mais rápida)
  if (typeof renderTrabalhadores === 'function') renderTrabalhadores();
  if (typeof renderPresenca === 'function') renderPresenca();
  if (typeof renderDashboard === 'function') renderDashboard();
  if (typeof renderFinanceiro === 'function') renderFinanceiro();

  // Força sincronização imediata com diagnóstico de erro
  try {
    await persistDB(true);
  } catch (err) {
    const code = err?.code || 'UNKNOWN';
    console.error('[saveTrabalhador] Falha ao sincronizar com a nuvem:', code, err?.message || err);
    toast(`Salvo localmente. Erro na nuvem: ${code}`, 'error');
  }
}

async function editTrabalhador(idx) {
  await openModal('modal-trabalhador');
  if (document.getElementById('tr-idx')) {
    document.getElementById('tr-idx').value = idx;
  }
  const t = DB.trabalhadores[idx];
  document.getElementById('tr-cod').value = t.cod;
  document.getElementById('tr-nome').value = t.nome;
  document.getElementById('tr-cpf').value = t.cpf;
  document.getElementById('tr-funcao').value = t.funcao;
  // Legado sem vínculo é diarista (sem migração destrutiva: só grava
  // se o cadastro for salvo).
  document.getElementById('tr-vinculo').value = t.vinculo || 'Diarista';
  setMoneyInput('tr-salario-base', t.salarioBase);
  const trJornada = document.getElementById('tr-jornada');
  if (trJornada) trJornada.value = t.jornadaSemanal
    || (typeof window.cltRegimeJornada === 'function'
      ? window.cltRegimeJornada(new Date().toISOString().slice(0, 10)).tetoSemanal : 44);
  setMoneyInput('tr-vale-transporte', t.valeTransporte);
  setMoneyInput('tr-vale-alimentacao', t.valeAlimentacao);
  if (typeof window.toggleTrabCltFields === 'function') window.toggleTrabCltFields();
  document.getElementById('tr-equipe').value = t.equipe;
  const trObrasEl = document.getElementById('tr-obras');
  if (trObrasEl && trObrasEl.multiple && trObrasEl.options) {
    const codigos = window.parseObrasTrabalhador
      ? window.parseObrasTrabalhador(t)
      : String(t.obras || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
    Array.from(trObrasEl.options).forEach(o => { o.selected = codigos.includes(o.value); });
  } else if (trObrasEl) {
    trObrasEl.value = t.obras || '';
  }
  if (typeof syncTrabObrasHint === 'function') syncTrabObrasHint();
  setMoneyInput('tr-diaria', t.diaria);
  document.getElementById('tr-pgto').value = t.pgto || 'PIX';
  document.getElementById('tr-pixtipo').value = t.pixtipo || 'cpf';
  document.getElementById('tr-pixkey').value = t.pixkey || '';
  document.getElementById('tr-contato').value = t.contato || '';
  document.getElementById('tr-status').value = t.status;
  document.getElementById('tr-admissao').value = t.admissao;
  document.getElementById('tr-endereco').value = t.endereco || '';
  document.getElementById('tr-cidade').value = t.cidade || '';

  // Foto Preview
  const fPreview = document.getElementById('tr-foto-preview');
  const fUrl = document.getElementById('tr-foto-url');
  if (fUrl) fUrl.value = t.foto || '';
  if (fPreview && t.foto) {
    fPreview.style.display = 'block';
    fPreview.querySelector('img').src = t.foto;
  } else if (fPreview) {
    fPreview.style.display = 'none';
  }

  // Cálculo Último Pagamento
  const entradasTrab = (DB.financeiro || [])
    .filter(f => finVinculadoAoTrabalhador(f, t))
    .sort((a, b) => new Date(b.data) - new Date(a.data));
  const ultPgto = entradasTrab.find(finEntradaPaga);
  document.getElementById('tr-last-pay').value = ultPgto ? fmtDate(ultPgto.data) : 'Nenhum pagamento registrado';

  // Lista das entradas (adiantamentos/pagamentos) vinculadas a este trabalhador.
  const histGrp = document.getElementById('tr-fin-historico-grp');
  const histEl = document.getElementById('tr-fin-historico');
  if (histGrp && histEl) {
    const esc = window.escHtml || ((v) => String(v == null ? '' : v));
    histGrp.style.display = '';
    histEl.innerHTML = entradasTrab.length
      ? entradasTrab.slice(0, 10).map(f => `
          <div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px dashed var(--border);font-size:12px;">
            <span>${fmtDate(f.data)} · ${esc(f.tipo || 'Lançamento')}${f.desc ? ' · ' + esc(f.desc) : ''}</span>
            <b style="white-space:nowrap">${fmt(finValorEntrada(f))}</b>
            <small style="color:var(--text3);white-space:nowrap">${esc(f.status || '')}</small>
          </div>`).join('')
      : '<small style="color:var(--text3)">Nenhuma entrada vinculada a este trabalhador.</small>';
  }
}

async function savePresenca(keepOpen = false) {
  // Validação dos campos obrigatórios
  const modoMassa = document.querySelector('input[name="pr-modo"]:checked')?.value === 'massa';
  const dataVal = document.getElementById('pr-data').value;
  const obraVal = document.getElementById('pr-obra').value;
  const editIdx = parseEditIdx(document.getElementById('pr-edit-idx').value);

  if (!dataVal) { toast('Informe a data!', 'error'); return; }
  if (!obraVal) { toast('Selecione a obra!', 'error'); return; }
  if (!obraNoEscopoAtual(obraVal)) { toast('Esta obra não está no seu escopo de acesso.', 'error'); return; }

  let lastSavedData = null; // Captura último registro salvo para o toast fora do loop
  let teveAtualizacao = false; // Indica que algum registro existente foi atualizado no modo massa
  const presencasAntes = DB.presenca.length; // funil do trial: primeira presença
  let trabsParaSalvar = [];

  if (modoMassa) {
    const checks = document.querySelectorAll('.pr-massa-check:checked');
    if (checks.length === 0) { toast('Selecione ao menos um trabalhador!', 'error'); return; }
    checks.forEach(c => trabsParaSalvar.push(c.value));
  } else {
    const trabVal = document.getElementById('pr-trab').value;
    if (!trabVal) { toast('Selecione o trabalhador!', 'error'); return; }
    trabsParaSalvar.push(trabVal);
  }

  for (const tsel of trabsParaSalvar) {
    const t = DB.trabalhadores.find(x => x.cod === tsel);

    // Localiza registro do mesmo trabalhador na mesma data (checando por código ou nome).
    // No modo massa, esse registro é atualizado; no individual, continua bloqueando duplicidade.
    let idxExistente = -1;
    DB.presenca.some((p, idx) => {
      if (editIdx >= 0 && idx === editIdx) return false;
      if (p.data !== dataVal) return false;
      // Compara por código do trabalhador ou por nome (legado)
      if (p.trab === tsel) { idxExistente = idx; return true; }
      if (!p.trab && p.nome === (t ? t.nome : tsel)) { idxExistente = idx; return true; }
      return false;
    });

    if (idxExistente >= 0 && !modoMassa) {
      const nomeTrab = t ? t.nome : tsel;
      toast(`Já existe registro para ${nomeTrab} em ${fmtDate(dataVal)}!`, 'error');
      return;
    }

    // Vínculo Automático: mantém o critério do helper window.trabNaObra(t, obraVal)
    // e aceita também o formato legado de obras em texto/objeto.
    const semVinculo = t && (typeof window.trabNaObra === 'function'
      ? !window.trabNaObra(t, obraVal)
      : !codigosObraSimples(t.obras).includes(String(obraVal)));
    if (t && semVinculo) {
      const atuais = codigosObraSimples(t.obras);
      t.obras = atuais.length ? (atuais.join(', ') + ', ' + obraVal) : String(obraVal);
    }

    const isInformal = t && t.vinculo === 'Informal';

    // Total do trabalhador e valpago por status (fix/valpago-segue-status):
    // o total era um IIFE dentro do literal; agora é calculado aqui para o
    // valpago seguir o status — Pago paga o total, Parcial mantém o digitado
    // com teto no total (nº 5), demais status zeram. Antes, o valor digitado
    // era gravado qualquer que fosse o status, e o valor pago antigo ficava
    // parado no registro (ex.: virou Falta e o pago continuava lá).
    const pgtoStatusVal = document.getElementById('pr-pgto-status').value || 'Pendente';
    // Total por trabalhador: em massa o total é calculado para cada um com a
    // diária dele (regra única, ver calcCustoPresenca); o pr-total único do
    // formulário NÃO é aplicado a todos. No individual, o valor digitado
    // continua valendo (override manual); sem ele, calcula.
    const totalTrab = (() => {
      // CLT: presença é ponto (extra/falta do fechamento mensal),
      // total do dia é zero mesmo com override digitado.
      if (typeof window.trabalhadorCLT === 'function' && window.trabalhadorCLT(t)) return 0;
      const presencaVal = document.getElementById('pr-presenca').value;
      const diariaBase = t ? t.diaria : parseMoney(document.getElementById('pr-diaria').value);
      const hnormVal = parseFloat(document.getElementById('pr-hnorm').value) || 0;
      const hextraVal = isInformal ? 0 : (parseFloat(document.getElementById('pr-hextra').value) || 0);
      const calculado = calcCustoPresenca({ diaria: diariaBase, presenca: presencaVal, hnorm: hnormVal, hextra: hextraVal, isInformal });
      if (!modoMassa) {
        const totalForm = parseMoney(document.getElementById('pr-total').value);
        if (totalForm > 0) {
          // Meio período/informal: o total do formulário não passa do teto
          // da regra (metade + extra) — trocar o status sem recalcular não
          // grava diária cheia. Presente mantém o override manual.
          return (presencaVal === 'Meio período' || isInformal)
            ? Math.min(totalForm, calculado) : totalForm;
        }
      }
      return calculado;
    })();
    const valpagoDigitado = parseMoney(document.getElementById('pr-valpago').value);
    let valpagoTrab;
    if (pgtoStatusVal === 'Pago') valpagoTrab = totalTrab;
    else if (pgtoStatusVal === 'Parcial') valpagoTrab = Math.min(valpagoDigitado, totalTrab);
    else valpagoTrab = 0;

    const data = {
      data: dataVal,
      obra: obraVal,
      trab: tsel,
      nome: t ? t.nome : tsel,
      funcao: t ? t.funcao : document.getElementById('pr-funcao').value, // No modo massa pega da ficha
      vinculo: t ? t.vinculo : '',
      equipe: t ? t.equipe : '',
      frente: document.getElementById('pr-frente').value,
      entrada: document.getElementById('pr-entrada').value,
      saida: document.getElementById('pr-saida').value,
      hnorm: parseFloat(document.getElementById('pr-hnorm').value) || 0,
      hextra: isInformal ? 0 : (parseFloat(document.getElementById('pr-hextra').value) || 0),
      presenca: document.getElementById('pr-presenca').value,
      justif: document.getElementById('pr-obs').value,
      diaria: t ? t.diaria : parseMoney(document.getElementById('pr-diaria').value),
      total: totalTrab,

      pgtoStatus: pgtoStatusVal,
      valpago: valpagoTrab,
      // Almoco agora é captado na tela de Gestão de Almoços
      lancador: document.getElementById('pr-lancador').value,
      hrLanc: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      obs: document.getElementById('pr-obs').value
    };

    if (editIdx >= 0 && !modoMassa) {
      DB.presenca[editIdx] = data;
    } else if (modoMassa && idxExistente >= 0) {
      // Atualiza o registro existente em vez de criar duplicado
      DB.presenca[idxExistente] = data;
      teveAtualizacao = true;
    } else {
      DB.presenca.push(data);
    }
    lastSavedData = data; // Captura para uso no toast após o loop
  }

  if (DB.presenca.length > presencasAntes && typeof obrTrackFunil === 'function') {
    obrTrackFunil('first_presence_registered', { jaExistia: presencasAntes > 0, tenantId: DB.tenantId || DB.slug, planoPretendido: DB.planoPretendido, trialExpiracao: DB.trialExpiracao });
  }

  if (keepOpen) {
    document.getElementById('pr-trab').value = '';
    document.getElementById('pr-funcao').value = '';
    document.getElementById('pr-presenca').value = 'Presente';
    document.getElementById('pr-hnorm').value = '';
    document.getElementById('pr-hextra').value = '';
    document.getElementById('pr-diaria').value = '';
    document.getElementById('pr-total').value = '';
    document.getElementById('pr-valpago').value = '';
    document.getElementById('pr-pgto-status').value = 'Pendente';
    document.getElementById('pr-obs').value = '';
    if (document.getElementById('pr-parcial-grp')) document.getElementById('pr-parcial-grp').style.display = 'none';
    if (document.getElementById('pr-parcial-msg')) document.getElementById('pr-parcial-msg').style.display = 'none';
    document.getElementById('pr-edit-idx').value = '-1';
    togglePresenca();
  } else {
    fecharModalSalvo('modal-presenca');
  }

  try {
    await persistDB();
    let tmsg = (editIdx >= 0 || teveAtualizacao) ? 'Presença atualizada!' : 'Presença registrada!';
    if (lastSavedData?.pgtoStatus === 'Parcial') tmsg = `Status Parcial: Falta Pagar R$ ${formatMoneyBR((lastSavedData.total || 0) - (lastSavedData.valpago || 0))}`;
    toast(tmsg);
  } catch (err) {
    // Mesmo que a nuvem falhe, os dados já estão no DB local em memória
    console.error('Erro ao persistir presença:', err);
    toast('Presença salva localmente, mas falhou na nuvem. Tente sincronizar.', 'error');
  }

  renderPresenca();
  renderFinanceiro();
  renderDashboard();
}

// Helpers para Presença em Massa e Regras SaaS
function togglePresencaModo() {
  const modo = document.querySelector('input[name="pr-modo"]:checked')?.value;
  const indivPanel = document.getElementById('pr-indiv-panel') || document.getElementById('pr-indiv-grp');
  const massaGrp = document.getElementById('pr-massa-grp');
  const hExtGrp = document.getElementById('pr-hextra-grp');
  const hint = document.getElementById('pr-dados-hint');
  const totalEl = document.getElementById('pr-total');
  const diariaEl = document.getElementById('pr-diaria');
  const funcaoEl = document.getElementById('pr-funcao');
  if (hint) hint.style.display = modo === 'massa' ? '' : 'none';
  if (modo === 'massa') {
    // Só os campos do modo aparecem: o painel individual (trabalhador,
    // função, diária, total único) some inteiro. Data/obra e os dados do
    // lançamento ficam — são os parâmetros compartilhados do lote.
    if (indivPanel) indivPanel.style.display = 'none';
    if (massaGrp) massaGrp.style.display = '';
    // H. Extra é parâmetro do lote (o save aplica a cada selecionado,
    // zerando só para informal): fica visível para não virar valor
    // fantasma herdado do modo individual.
    if (hExtGrp) hExtGrp.style.display = '';
    // O total é calculado por trabalhador no save: o campo único não é usado
    // em massa — desabilita e limpa para não exibir nem enviar valor fantasma.
    if (totalEl) { totalEl.disabled = true; totalEl.value = ''; totalEl.placeholder = 'Calculado por trabalhador'; }
    if (diariaEl) diariaEl.value = '';
    if (funcaoEl) funcaoEl.value = '';
    filterTrabByObra();
  } else {
    if (indivPanel) indivPanel.style.display = '';
    if (massaGrp) massaGrp.style.display = 'none';
    if (totalEl) { totalEl.disabled = false; totalEl.placeholder = ''; }
    fillTrabInfo(); // Recalcula visibilidade do HE e função/diária/total
  }
}

function selectAllTrabs(check) {
  const checks = document.querySelectorAll('.pr-massa-check');
  checks.forEach(c => c.checked = check);
}

async function editPresenca(idx) {
  await openModal('modal-presenca');
  // Edição é sempre individual: garante o modo (o total digitado só é
  // confiado no individual; em massa ele é calculado por trabalhador).
  const modoIndiv = document.querySelector('input[name="pr-modo"][value="individual"]');
  if (modoIndiv) modoIndiv.checked = true;
  togglePresencaModo();
  document.getElementById('pr-edit-idx').value = idx;
  const p = DB.presenca[idx];
  document.getElementById('pr-data').value = p.data;
  document.getElementById('pr-obra').value = p.obra;

  // Dispara o filtro inteligente programaticamente antes de resgatar o valor do trabalhador
  filterTrabByObra();

  // Seleciona trabalhador pelo COD salvo
  const trSelect = document.getElementById('pr-trab');
  if (p.trab) {
    trSelect.value = p.trab;
  } else {
    // fallback para dados antigos sem o campo trab
    const found = Array.from(trSelect.options).find(o => o.text === p.nome);
    if (found) trSelect.value = found.value;
  }
  // Preenche funcao e diária do trabalhador selecionado
  const trabData = DB.trabalhadores.find(x => x.cod === trSelect.value);
  if (trabData) {
    document.getElementById('pr-funcao').value = trabData.funcao;
    setMoneyInput('pr-diaria', trabData.diaria);
  } else {
    document.getElementById('pr-funcao').value = p.funcao;
    setMoneyInput('pr-diaria', p.diaria);
  }
  document.getElementById('pr-frente').value = p.frente;
  document.getElementById('pr-entrada').value = p.entrada;
  document.getElementById('pr-saida').value = p.saida;
  document.getElementById('pr-hnorm').value = p.hnorm;
  document.getElementById('pr-hextra').value = p.hextra;
  document.getElementById('pr-presenca').value = p.presenca;
  // pr-almoco removido
  document.getElementById('pr-obs').value = p.justif || p.obs || '';
  setMoneyInput('pr-diaria', p.diaria);
  setMoneyInput('pr-total', getPresencaCusto(p));
  document.getElementById('pr-pgto-status').value = p.pgtoStatus || 'Pendente';
  setMoneyInput('pr-valpago', p.valpago);
  document.getElementById('pr-lancador').value = p.lancador;
  togglePresenca();
  toggleParcial('pr');
}

function togglePresenca(recalcular = false) {
  const v = document.getElementById('pr-presenca').value;
  const show = v !== 'Falta';
  const entGrp = document.getElementById('pr-entrada-grp');
  const saiGrp = document.getElementById('pr-saida-grp');
  if (entGrp) entGrp.style.display = show ? '' : 'none';
  if (saiGrp) saiGrp.style.display = show ? '' : 'none';
  if (recalcular) {
    // Trocar Presente <-> Meio período <-> Falta recalcula hnorm/total na
    // hora; sem isso o total cheio do status anterior era gravado no meio
    // período (print 24/12/2026, Raimundo). Na abertura da edição não
    // recalcula: o override manual gravado é preservado.
    calcPresenca();
    return;
  }
  if (!show) {
    const totalEl = document.getElementById('pr-total');
    if (totalEl) totalEl.value = formatMoneyBR(0);
  }
  if (typeof window.syncValpagoPorStatus === 'function') window.syncValpagoPorStatus('pr');
}

// Regra única de valpago por status (fix/valpago-segue-status), valendo igual
// em presença, medição, almoço e lançamento financeiro manual:
//   Pago -> valpago = total; Parcial -> mantém o digitado (o teto no total é
//   aplicado no save); Pendente/Atrasado -> valpago = 0.
// O campo é ajustado NA HORA em que o status muda (o usuário vê o valor);
// o save apenas reaplica a mesma regra como garantia.
function valpagoTotalPorPrefixo(prefix) {
  const num = (id) => parseFloat(document.getElementById(id)?.value) || 0;
  const dinheiro = (id) => parseMoney(document.getElementById(id)?.value);
  if (prefix === 'md') return dinheiro('md-vtotal') || (num('md-qreal') * dinheiro('md-vunit'));
  if (prefix === 'fn') return dinheiro('fn-real') || dinheiro('fn-prev');
  if (prefix === 'al') return dinheiro('al-vtotal') || (num('al-qtd') * dinheiro('al-vunit'));
  return dinheiro(prefix + '-total'); // pr: total do dia (em massa fica vazio -> 0; o save calcula por trabalhador)
}

function syncValpagoPorStatus(prefix) {
  const statusId = prefix === 'fn' ? 'fn-status' : (prefix === 'al' ? 'al-status' : prefix + '-pgto-status');
  const statusEl = document.getElementById(statusId);
  const valEl = document.getElementById(prefix + '-valpago');
  if (!statusEl || !valEl) return;
  const status = statusEl.value;
  if (status === 'Pago') {
    valEl.value = formatMoneyBR(valpagoTotalPorPrefixo(prefix));
  } else if (status === 'Pendente' || status === 'Atrasado') {
    valEl.value = formatMoneyBR(0);
  } else if (prefix === 'fn'
    && document.getElementById('fn-destino')?.dataset?.saldoDiarista === '1'
    && valEl.dataset?.editado !== '1') {
    // Pagamento parcial do saldo: o Vl. Realizado é quanto sai agora,
    // então ele é o Vl. Pago até a pessoa editar o campo na mão.
    valEl.value = formatMoneyBR(parseMoney(document.getElementById('fn-real')?.value));
  }
  // Parcial fora do saldo do diarista: mantém o valor digitado.
}
window.syncValpagoPorStatus = syncValpagoPorStatus;

window.toggleParcial = function (prefix) {
  let statusSel = document.getElementById(prefix === 'fn' ? 'fn-status' : prefix + '-pgto-status');
  const isParcial = statusSel && statusSel.value === 'Parcial';
  const grp = document.getElementById(prefix + '-parcial-grp');
  const msg = document.getElementById(prefix + '-parcial-msg');
  if (grp) grp.style.display = isParcial ? '' : 'none';
  if (msg) msg.style.display = isParcial ? '' : 'none';
  syncValpagoPorStatus(prefix);
  if (isParcial) window.calcParcial(prefix);
};

window.calcParcial = function (prefix) {
  let total = 0;
  let valPago = parseMoney(document.getElementById(prefix + '-valpago')?.value);
  if (prefix === 'fn') {
    // No saldo do diarista, falta é saldo (previsto) − pago, não
    // realizado − pago: pagar 1.000 de um saldo de 1.500 deixa 500.
    total = document.getElementById('fn-destino')?.dataset?.saldoDiarista === '1'
      ? parseMoney(document.getElementById('fn-prev').value)
      : (parseMoney(document.getElementById('fn-real').value) || parseMoney(document.getElementById('fn-prev').value));
  }
  if (prefix === 'md') {
    // O total da medição é quantidade do dia × valor unitário — a mesma fonte
    // de recalcMedicao() e de saveMedicao() (vtotal: qreal * vunit). Lê o campo
    // md-vtotal exibido no modal; se ele estiver ausente ou vazio, calcula na
    // hora para a mensagem nunca quebrar por elemento inexistente.
    const num = (id) => parseFloat(document.getElementById(id)?.value) || 0;
    const dinheiro = (id) => parseMoney(document.getElementById(id)?.value);
    total = dinheiro('md-vtotal') || (num('md-qreal') * dinheiro('md-vunit'));
  }
  if (prefix === 'pr') total = parseMoney(document.getElementById('pr-total').value);
  if (prefix === 'al') {
    // O total do almoço é quantidade × valor unitário — a mesma fonte de
    // calcAlmocoTotal() e de saveAlmoco() (vtotal: qtd * vunit). Lê o campo
    // al-vtotal exibido no modal; se ele estiver ausente ou vazio, calcula
    // na hora para a mensagem nunca quebrar por elemento inexistente.
    const num = (id) => parseFloat(document.getElementById(id)?.value) || 0;
    const dinheiro = (id) => parseMoney(document.getElementById(id)?.value);
    total = dinheiro('al-vtotal') || (num('al-qtd') * dinheiro('al-vunit'));
  }

  let faltante = total - valPago;
  let compensadoPrevia = 0;
  if (prefix === 'md' && typeof DB !== 'undefined' && DB
    && typeof window.previewCompensacaoMedicao === 'function') {
    const editIdx = parseEditIdx(document.getElementById('md-edit-idx')?.value);
    const anterior = editIdx >= 0 ? (DB.medicao || [])[editIdx] : null;
    const linha = typeof medicaoLinhaOrcamento === 'function'
      ? medicaoLinhaOrcamento(document.getElementById('md-orc-key')?.value || '')
      : null;
    const previa = window.previewCompensacaoMedicao(DB, {
      ...(anterior || {}),
      semana: document.getElementById('md-semana')?.value || (anterior && anterior.semana) || '',
      obra: document.getElementById('md-obra')?.value || (anterior && anterior.obra) || '',
      serviceId: document.getElementById('md-orc-key')?.value || (anterior && anterior.serviceId) || '',
      servico: document.getElementById('md-servico')?.value || (anterior && anterior.servico) || '',
      equipe: linha ? (linha.empreiteiro || linha.equipe || '') : ((anterior && anterior.equipe) || ''),
      aprovacao: anterior ? anterior.aprovacao : 'Pendente',
      vtotal: total
    }, {
      excludeIdx: editIdx, parcial: true, caixaTotal: valPago,
      caixaAntes: anterior && anterior.pgtoStatus === 'Parcial'
        ? parseMoney(anterior.valpago) : 0
    });
    if (previa) {
      compensadoPrevia = previa.compensado;
      faltante = previa.falta;
    }
  }
  const msg = document.getElementById(prefix + '-parcial-msg');
  if (msg) {
    if (faltante > 0) {
      msg.textContent = compensadoPrevia > 0
        ? `Aviso: Caixa R$ ${formatMoneyBR(valPago)} + compensado R$ ${formatMoneyBR(compensadoPrevia)} · Falta Pagar R$ ${formatMoneyBR(faltante)}`
        : `Aviso: Falta Pagar R$ ${formatMoneyBR(faltante)}`;
    } else if (faltante < 0) msg.textContent = `Aviso: Cuidado, excede o total (R$ ${formatMoneyBR(Math.abs(faltante))})`;
    else msg.textContent = compensadoPrevia > 0
      ? `Aviso: Totalmente quitado (caixa R$ ${formatMoneyBR(valPago)} + compensado R$ ${formatMoneyBR(compensadoPrevia)}).`
      : 'Aviso: Totalmente quitado.';
  }
};

// ==================== CÁLCULOS DE FORMULÁRIO ====================
function calcMovTotal() {
  const q = parseFloat(document.getElementById('mv-qtd').value) || 0;
  const v = parseMoney(document.getElementById('mv-vunit').value);
  document.getElementById('mv-vtotal').value = formatMoneyBR(q * v);
}
function calcCompraTotal() {
  const q = parseFloat(document.getElementById('cp-qtd').value) || 0;
  const v = parseMoney(document.getElementById('cp-vunit').value);
  document.getElementById('cp-vtotal').value = formatMoneyBR(q * v);
}
function calcFinDiff() {
  const p = parseMoney(document.getElementById('fn-prev').value);
  const r = parseMoney(document.getElementById('fn-real').value);
  document.getElementById('fn-diff').value = formatMoneyBR(r - p);
  aplicarPadraoPagoAdiantamentoDiarista();
  if (typeof window.syncValpagoPorStatus === 'function') window.syncValpagoPorStatus('fn');
  if (document.getElementById('fn-status')?.value === 'Parcial'
    && typeof window.calcParcial === 'function') window.calcParcial('fn');
}
function calcAvanco() {
  // Mantido por compatibilidade: o cálculo agora é acumulado.
  if (typeof recalcMedicao === 'function') recalcMedicao();
}

window.toggleDestinoMov = function () {
  const t = document.getElementById('mv-tipo').value;
  const grp = document.getElementById('grp-mv-destino');
  if (grp) grp.style.display = t === 'Transferência' ? 'block' : 'none';
};

// ==================== LOTE DE PAGAMENTO (FOLHA) ====================
window.lotePendentes = [];

// Data local em YYYY-MM-DD sem passar por UTC. `toISOString()` converte
// para UTC: depois das ~21h em UTC-3 o dia local ja e o dia seguinte em UTC
// e o range do fechamento incluia 1 dia a mais (ex.: fim 15 virava 16).
function dataLocalISO(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

window.getSemanaRange = function () {
  const days = getCurrentWeekDates();
  return { ini: days[0], fim: days[6] };
};

window.getQuinzenaRange = function () {
  const hoje = new Date();
  const dia = hoje.getDate();
  const ini = new Date(hoje);
  const fim = new Date(hoje);
  if (dia <= 15) {
    ini.setDate(1);
    fim.setDate(15);
  } else {
    ini.setDate(16);
    fim.setDate(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate());
  }
  return { ini: dataLocalISO(ini), fim: dataLocalISO(fim) };
};

window.getMesRange = function () {
  const hoje = new Date();
  const ini = dataLocalISO(new Date(hoje.getFullYear(), hoje.getMonth(), 1));
  const fim = dataLocalISO(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0));
  return { ini, fim };
};

window.prepareLotePgto = async function (periodo, dataIniCustom, dataFimCustom) {
  if (typeof window.requireFeature === 'function' && !window.requireFeature('pix.folha')) return;
  // Evita reabrir e recriar o modal se ele já estiver aberto na tela
  const modalContainer = document.getElementById('modal-container');
  const isAlreadyOpen = modalContainer && modalContainer.classList.contains('open') && document.getElementById('lote-periodo') !== null;

  if (!isAlreadyOpen) {
    await openModal('modal-lote');
  }

  // Se veio de onchange do select, pegue o valor
  const sel = document.getElementById('lote-periodo');
  const periodoSel = periodo || (sel ? sel.value : 'semana');

  // Sincroniza o select visual com o período atual selecionado
  if (sel) {
    sel.value = periodoSel;
  }

  // Toggle campos de data customizada
  const customDiv = document.getElementById('lote-custom-dates');
  if (customDiv) {
    customDiv.style.display = periodoSel === 'custom' ? 'flex' : 'none';
  }

  // Filtro de obra do fechamento: ao abrir pela tela de presença, herda a obra
  // já selecionada lá; quando o modal está aberto, preserves a escolha atual.
  const obraAberta = document.getElementById('lote-obra-filtro')?.value;
  const obraPresenca = typeof obraFiltroTela === 'function' ? obraFiltroTela('pres-obra-filtro') : '';
  const obraInicial = isAlreadyOpen ? (obraAberta || '') : (obraPresenca || '');
  if (typeof popularFiltroObra === 'function') {
    popularFiltroObra('lote-obra-filtro', { placeholder: 'Todas as obras' });
  }
  const obraSel = document.getElementById('lote-obra-filtro');
  if (obraSel) {
    const preservar = obraInicial && [...obraSel.options].some(o => o.value === obraInicial) ? obraInicial : '';
    obraSel.value = preservar;
  }
  const obraLote = obraSel ? String(obraSel.value || '').trim() : '';

  // Determinar range de datas
  let dataIni, dataFim;
  if (periodoSel === 'custom') {
    dataIni = dataIniCustom || document.getElementById('lote-data-ini')?.value;
    dataFim = dataFimCustom || document.getElementById('lote-data-fim')?.value;
    if (!dataIni || !dataFim) {
      toast('Selecione as datas inicial e final.', 'error');
      return;
    }

    // Atualiza os inputs de data para manter os valores selecionados visíveis
    const iniEl = document.getElementById('lote-data-ini');
    const fimEl = document.getElementById('lote-data-fim');
    if (iniEl) iniEl.value = dataIni;
    if (fimEl) fimEl.value = dataFim;
  } else {
    const ranges = {
      'semana': window.getSemanaRange(),
      'quinzenal': window.getQuinzenaRange(),
      'mes': window.getMesRange()
    };
    const range = ranges[periodoSel] || ranges.semana;
    dataIni = range.ini;
    dataFim = range.fim;
  }

  // Filtrar presenças pelo período e pela obra selecionada. O modal não pode
  // misturar pendências de obras diferentes só porque o código do trabalhador
  // coincide (importações antigas reaproveitaram TR001..TR004 em OB004).
  let pendentesRaw = (DB.presenca || []).filter(p => {
    const statusNorm = typeof normNome === 'function' ? normNome(p && p.pgtoStatus) : '';
    if (!p || statusNorm === 'pago' || statusNorm === 'quitado' || !p.data) return false;
    // CLT não fecha por diária/Pix em lote: o líquido dele sai no
    // fechamento mensal do Financeiro (categoria CLT).
    if (typeof window.trabalhadorCLT === 'function') {
      const tLote = (DB.trabalhadores || []).find(x => x
        && (String(x.cod) === String(p.trab || '') || (!p.trab && x.nome === p.nome)));
      if (tLote && window.trabalhadorCLT(tLote)) return false;
    }
    const obra = String(p.obra || '').trim();
    if (obraLote && obra !== obraLote) return false;
    if (typeof obraNoEscopoAtual === 'function' && !obraNoEscopoAtual(obra)) return false;
    if (periodoSel === 'todas') return true;
    return p.data >= dataIni && p.data <= dataFim;
  });

  // Adiantamento de diarista ja lancado abate a folha: sem isso a folha
  // cobraria de novo o que o modal ja adiantou.
  const alocacaoDiarista = typeof window.alocacaoPagamentosDiarista === 'function'
    ? window.alocacaoPagamentosDiarista(DB.financeiro || [], DB.presenca || [], DB.trabalhadores || [])
    : null;
  const saldos = {};
  pendentesRaw.forEach(p => {
    // Chave por obra + código + nome do registro: nunca agrupe "Valdenir"
    // (Ajudante, OB001) com "Jakson Pereira" (Encarregado, OB004) só porque
    // ambos vieram com o código TR002.
    const obra = String(p.obra || '').trim();
    const nomeRegistro = String(p.nome || '').trim();
    const codigo = String(p.trab || '').trim();
    const key = `${obra}::${codigo}::${nomeRegistro.toLowerCase()}`;

    const ehFalta = typeof normNome === 'function' && normNome(p.presenca) === 'falta';
    const statusParcial = typeof normNome === 'function'
      ? ['parcial', 'pago parcial'].includes(normNome(p.pgtoStatus))
      : p.pgtoStatus === 'Parcial';
    const alocacaoPresenca = alocacaoDiarista
      ? alocacaoDiarista.porPresenca.get((DB.presenca || []).indexOf(p))
      : null;
    const abatido = alocacaoPresenca?.abatido || 0;
    const reservadoPresenca = alocacaoPresenca?.abatidoPendente || 0;
    const custoPresenca = typeof window.getPresencaCusto === 'function'
      ? window.getPresencaCusto(p) : parseMoney(p.total);
    let devido = ehFalta ? 0
      : custoPresenca - (statusParcial ? parseMoney(p.valpago) : 0) - abatido;
    if (!saldos[key]) {
      saldos[key] = { chave: key, nome: nomeRegistro, cod: codigo, funcao: p.funcao, obra, diarias: 0, valor: 0, indices: [], datas: [], descontados: [], reservado: 0, datasReservadas: [] };
    }
    if (reservadoPresenca > 0) {
      saldos[key].reservado += reservadoPresenca;
      if (!(devido > 0)) saldos[key].datasReservadas.push(p.data);
    }
    if (devido > 0) {
      saldos[key].diarias += presencaDiasTrabalhados(p);
      saldos[key].valor += devido;
      saldos[key].indices.push(p);
      saldos[key].datas.push(p.data);
    } else if (!(reservadoPresenca > 0)) {
      // Folga/falta ou ja abatido pago: nao e reservado pendente.
      saldos[key].descontados.push(p.data);
    }
  });


  window.lotePendentes = Object.values(saldos)
    .filter(s => s.valor > 0)
    .sort((a, b) => b.valor - a.valor);

  // Atualiza título do modal com período
  const titulo = document.querySelector('#modal-lote .modal-title');
  if (titulo) {
    const labels = { semana: 'Esta Semana', quinzenal: 'Esta Quinzena', mes: 'Este Mês', custom: 'Período Customizado', todas: 'Todas as Pendências' };
    titulo.innerHTML = `<span class="material-symbols-outlined md-18" style="vertical-align:middle;margin-right:6px;">payments</span> Fechamento de Folha - ${labels[periodoSel] || periodoSel}`;
  }

  window.renderLoteTbody();
};

window.renderLoteTbody = function () {
  const tbody = document.getElementById('lote-tbody');
  if (!tbody) return;
  const escLote = (v) => window.escHtml ? window.escHtml(String(v == null ? '' : v)) : String(v == null ? '' : v);
  const nomeObra = (cod) => typeof window.obName === 'function' ? window.obName(cod) : cod;

  if (window.lotePendentes.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:30px;"><span class="material-symbols-outlined md-18" style="vertical-align:middle;margin-right:4px;">celebration</span> Nenhuma diária pendente! Toda a folha já está quitada.</td></tr>';
    document.getElementById('lote-total-sel').textContent = 'R$ 0,00';
    return;
  }

  tbody.innerHTML = window.lotePendentes.map((item, i) => {
    const datas = [...new Set(item.datas)];
    const descontados = item.descontados?.length ? `<div class="lote-folgas"><small style="color:var(--orange)"><span class="material-symbols-outlined md-16" style="vertical-align:middle;">pause_circle</span> Folgas/feriados: ${item.descontados.join(', ')}</small></div>` : '';
    const reservadoLote = item.reservado > 0 ? `<div class="lote-folgas"><small style="color:var(--orange)">Reservado p/ lançamento pendente: ${fmt(item.reservado)}${item.datasReservadas?.length ? ` (${item.datasReservadas.join(', ')})` : ''} — já fora do valor devido, dinheiro ainda não saiu</small></div>` : '';
    const obraNome = nomeObra(item.obra);
    const codigo = item.cod ? `Cód. ${escLote(item.cod)}` : '';
    // `funcao` pode vir com espaço no fim do cadastro ("Pedreiro "); o trim
    // evita o parêntese descolado na tela.
    const funcao = String(item.funcao || 'Sem função').trim();
    const rotuloDiarias = `${formatarDiasPresenca(item.diarias)} ${item.diarias === 1 ? 'dia' : 'dias'}`;
    return `<tr class="lote-row">
    <td data-label="Selecionar" class="lote-col-check" style="text-align:center"><input type="checkbox" class="ck-lote-item form-check-input" value="${i}" onchange="updateLoteTotal()"></td>
    <td data-label="Trabalhador" class="lote-trabalhador">
      <div class="lote-trab-top"><b class="lote-nome">${escLote(item.nome || 'Desconhecido')}</b> <small class="lote-funcao" style="color:var(--text3)">(${escLote(funcao)})</small></div>
      <div class="lote-trab-meta">${codigo ? `<span class="lote-codigo">${codigo}</span>` : ''}<details class="lote-datas"><summary>${rotuloDiarias} • Ver datas</summary><div class="lote-datas-list">${datas.map(d => `<span class="lote-data-chip">${escLote(d)}</span>`).join('')}</div></details></div>
      ${descontados}
      ${reservadoLote}
    </td>
    <td data-label="Obra" class="lote-col-obra">${escLote(obraNome)}</td>
    <td data-label="Qtd. Diárias" class="lote-col-diarias" style="text-align:center"><span class="badge badge-gray lote-dias-badge">${rotuloDiarias}</span></td>
    <td data-label="Forma" class="lote-col-forma">Dinheiro/Pix</td>
    <td data-label="Valor Devido" class="lote-col-valor" style="text-align:right; font-weight:bold; color:var(--red)">${fmt(item.valor)}</td>
    <td data-label="Ações" class="lote-col-acoes" style="text-align:right">
      <button class="btn btn-secondary btn-sm lote-pagar-btn" data-feature="pix.folha" onclick="initiatePixPayment('lote', ${i})" title="Pagar via PIX" aria-label="Pagar via PIX"><span class="material-symbols-outlined md-16">payments</span> Pagar</button>
    </td>
  </tr>`;
  }).join('');

  window.updateLoteTotal();
};

window.toggleLoteAll = function (el) {
  const cks = document.querySelectorAll('.ck-lote-item');
  cks.forEach(ck => ck.checked = el.checked);
  window.updateLoteTotal();
};

window.updateLoteTotal = function () {
  const cks = document.querySelectorAll('.ck-lote-item:checked');
  let total = 0;
  cks.forEach(ck => {
    const idx = parseInt(ck.value);
    const item = window.lotePendentes[idx];
    if (item) total += item.valor;
  });
  document.getElementById('lote-total-sel').textContent = fmt(total);
};

window.toggleLoteAll = function (el) {
  const cks = document.querySelectorAll('.ck-lote-item');
  cks.forEach(ck => ck.checked = el.checked);
  window.updateLoteTotal();
};

window.changeLoteObra = function () {
  const periodo = document.getElementById('lote-periodo')?.value || 'semana';
  const ini = document.getElementById('lote-data-ini')?.value;
  const fim = document.getElementById('lote-data-fim')?.value;
  window.prepareLotePgto(periodo, ini, fim);
};

window.changeLotePeriodoCustom = function (el) {
  if (el.value === 'custom') {
    document.getElementById('lote-custom-dates').style.display = 'flex';
    const hoje = new Date();
    const ini = new Date(hoje);
    ini.setDate(hoje.getDate() - 7);
    document.getElementById('lote-data-ini').value = dataLocalISO(ini);
    document.getElementById('lote-data-fim').value = dataLocalISO(hoje);
  } else {
    document.getElementById('lote-custom-dates').style.display = 'none';
    window.prepareLotePgto(el.value);
  }
};

window.applyCustomLotePeriod = function () {
  const iniEl = document.getElementById('lote-data-ini');
  const fimEl = document.getElementById('lote-data-fim');
  if (iniEl?.value && fimEl?.value) {
    window.prepareLotePgto('custom', iniEl.value, fimEl.value);
  }
};

window.processLotePgto = async function () {
  const cks = document.querySelectorAll('.ck-lote-item:checked');
  if (cks.length === 0) { toast('Nenhum trabalhador selecionado!', 'error'); return; }

  cks.forEach(ck => {
    const item = window.lotePendentes[parseInt(ck.value)];
    if (item) {
      item.indices.forEach(p => {
        p.pgtoStatus = 'Pago';
        p.valpago = typeof window.getPresencaCusto === 'function'
          ? window.getPresencaCusto(p) : p.total;
      });
    }
  });

  toast(`${cks.length} pagamentos realizados com sucesso!`);
  fecharModalSalvo('modal-lote');
  await persistDB();

  renderPresenca();
  renderFinanceiro();
  renderDashboard();
};



async function saveTarefa() {
  if (!exigir('tf-obra', 'Selecione a obra')) return;
  if (!exigir('tf-desc', 'Informe a descrição')) return;
  const editIdx = parseEditIdx(document.getElementById('tf-edit-idx').value);
  const photos = (Array.isArray(window._tarefaPhotos) ? window._tarefaPhotos : []).filter(Boolean);

  const data = {
    cod: document.getElementById('tf-cod').value,
    obra: document.getElementById('tf-obra').value,
    etapa: document.getElementById('tf-etapa').value,
    frente: document.getElementById('tf-frente').value,
    desc: formatarTextoTarefa(document.getElementById('tf-desc').value),
    resp: document.getElementById('tf-resp').value,
    prior: document.getElementById('tf-prior').value,
    status: document.getElementById('tf-status').value,
    criacao: document.getElementById('tf-criacao').value,
    prazo: document.getElementById('tf-prazo').value,
    conclusao: document.getElementById('tf-conclusao').value,
    perc: parseInt(document.getElementById('tf-perc').value) || 0,
    photoUrl: photos[0] || '', // compatibilidade com leituras legadas
    photos,
    obs: document.getElementById('tf-obs').value
  };

  window.carimbarAlteracao?.(data);
  if (editIdx >= 0) {
    DB.tarefas[editIdx] = data;
    toast('Tarefa atualizada!');
  } else {
    DB.tarefas.push(data);
    toast('Tarefa criada!');
  }
  fecharModalSalvo('modal-tarefa'); await persistDB(); renderTarefas();
}

async function editTarefa(idx) {
  await openModal('modal-tarefa');
  document.getElementById('tf-edit-idx').value = idx;
  const t = DB.tarefas[idx];
  document.getElementById('tf-cod').value = t.cod;
  document.getElementById('tf-obra').value = t.obra;
  document.getElementById('tf-etapa').value = t.etapa || '';
  document.getElementById('tf-frente').value = t.frente || '';
  document.getElementById('tf-desc').value = t.desc || '';
  document.getElementById('tf-resp').value = t.resp || '';
  document.getElementById('tf-prior').value = t.prior || 'Média';
  document.getElementById('tf-status').value = t.status || 'A fazer';
  document.getElementById('tf-criacao').value = t.criacao || '';
  document.getElementById('tf-prazo').value = t.prazo || '';
  document.getElementById('tf-conclusao').value = t.conclusao || '';
  document.getElementById('tf-perc').value = t.perc || 0;
  
  window._tarefaPhotos = taskPhotoList(t);
  const fFile = document.getElementById('tf-file');
  if (fFile) fFile.value = '';
  renderTarefaPhotoPreview();
  document.getElementById('tf-obs').value = t.obs || '';
}

async function saveEstoque() {
  const mat = document.getElementById('es-mat').value.trim();
  const obra = document.getElementById('es-obra').value;
  const editIdx = parseEditIdx(document.getElementById('es-edit-idx').value);

  if (!mat) { toast('Informe o nome do material!', 'error'); return; }

  function normEstoqueNome(n) {
    return n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  if (editIdx < 0) {
    const matNorm = normEstoqueNome(mat);
    const dup = DB.estoque.find(e => e.obra === obra && normEstoqueNome(e.mat) === matNorm);
    if (dup) {
      toast(`"${mat}" já existe em "${obra}". Edite o item existente ou use movimentação para ajustar quantidade.`, 'error');
      return;
    }
  }

  const data = {
    cod: document.getElementById('es-cod').value,
    mat,
    unid: document.getElementById('es-unid').value,
    obra,
    min: parseFloat(document.getElementById('es-min').value) || 0,
    entrada: parseFloat(document.getElementById('es-entrada').value) || 0,
    saida: 0,
    custo: parseMoney(document.getElementById('es-custo').value),
    obs: document.getElementById('es-obs').value
  };
  if (editIdx >= 0) {
    if (DB.estoque[editIdx].saida !== undefined) {
      data.saida = DB.estoque[editIdx].saida;
    }
    DB.estoque[editIdx] = data;
    toast('Item de estoque atualizado!');
  } else {
    DB.estoque.push(data);
    toast('Item de estoque cadastrado!');
  }
  fecharModalSalvo('modal-estoque'); await persistDB(); renderEstoque();
}

async function editEstoque(idx) {
  await openModal('modal-estoque');
  document.getElementById('es-edit-idx').value = idx;
  const e = DB.estoque[idx];
  document.getElementById('es-cod').value = e.cod || '';
  document.getElementById('es-mat').value = e.mat || '';
  document.getElementById('es-unid').value = e.unid || '';
  document.getElementById('es-obra').value = e.obra || '';
  document.getElementById('es-min').value = parseFloat(e.min) || 0;
  document.getElementById('es-entrada').value = parseFloat(e.entrada) || 0;
  setMoneyInput('es-custo', e.custo);
  document.getElementById('es-obs').value = e.obs || '';
}

async function saveMovEstoque() {
  const codMat = document.getElementById('mv-mat').value;
  let e = DB.estoque.find(x => x.cod === codMat);
  const tipo = document.getElementById('mv-tipo').value;
  const qtd = parseFloat(document.getElementById('mv-qtd').value) || 0;

  const obraOrigem = document.getElementById('mv-obra').value;
  const obraDestino = document.getElementById('mv-destino-obra') ? document.getElementById('mv-destino-obra').value : '';
  const matName = document.getElementById('mv-matname').value;

  if (tipo === 'Transferência') {
    if (!obraDestino || obraOrigem === obraDestino) {
      toast('Selecione uma Obra Destino diferente da Origem!', 'error');
      return;
    }

    // 1. Dar baixa na Origem
    if (e) {
      if (qtd > window.calcSaldo(e)) { toast('Qtd. maior que saldo na Origem!', 'error'); return; }
      e.saida = (parseFloat(e.saida) || 0) + qtd;
    }

    // 2. Localizar/Criar no Destino
    let eDest = DB.estoque.find(x => x.obra === obraDestino && x.mat === e.mat && x.unid === e.unid);
    if (!eDest) {
      eDest = {
        cod: 'MAT-' + Date.now() + Math.floor(Math.random() * 1000),
        mat: e.mat, unid: e.unid, obra: obraDestino,
        min: e.min || 0, entrada: 0, saida: 0, custo: e.custo || 0, obs: 'Transferido.'
      };
      DB.estoque.push(eDest);
    }
    eDest.entrada = (parseFloat(eDest.entrada) || 0) + qtd;

    // 3. Registrar Movimento de SAÍDA (Origem)
    const dataSaida = {
      data: document.getElementById('mv-data').value,
      codMat, mat: matName,
      obra: obraOrigem,
      tipo: 'Transferência (Saída)', qtd,
      frente: document.getElementById('mv-frente').value,
      retirado: document.getElementById('mv-retirado').value,
      autor: document.getElementById('mv-autor').value,
      nf: document.getElementById('mv-nf').value,
      vunit: parseMoney(document.getElementById('mv-vunit').value),
      vtotal: parseMoney(document.getElementById('mv-vtotal').value),
      obs: 'Destino: ' + obraDestino + '. ' + document.getElementById('mv-obs').value
    };
    DB.movEstoque.push(dataSaida);

    // 4. Registrar Movimento de ENTRADA (Destino)
    const dataEntrada = {
      ...dataSaida,
      tipo: 'Transferência (Entrada)',
      obra: obraDestino,
      codMat: eDest.cod,
      obs: 'Origem: ' + obraOrigem + '. ' + document.getElementById('mv-obs').value
    };
    DB.movEstoque.push(dataEntrada);

    toast('Transferência Dupla registrada!');
  } else {
    // Normal Entrada/Saida/Retorno Logic
    if (e) {
      if (tipo === 'Entrada' || tipo === 'Retorno') e.entrada = (parseFloat(e.entrada) || 0) + qtd;
      else { if (qtd > window.calcSaldo(e)) { toast('Qtd. maior que saldo!', 'error'); return; } e.saida = (parseFloat(e.saida) || 0) + qtd; }
    }
    const data = {
      data: document.getElementById('mv-data').value,
      codMat, mat: matName,
      obra: obraOrigem,
      tipo, qtd,
      frente: document.getElementById('mv-frente').value,
      retirado: document.getElementById('mv-retirado').value,
      autor: document.getElementById('mv-autor').value,
      nf: document.getElementById('mv-nf').value,
      vunit: parseMoney(document.getElementById('mv-vunit').value),
      vtotal: parseMoney(document.getElementById('mv-vtotal').value),
      obs: document.getElementById('mv-obs').value
    };
    const editIdx = parseEditIdx(document.getElementById('mv-edit-idx').value);
    if (editIdx >= 0) {
      DB.movEstoque[editIdx] = data;
      toast('Movimentação atualizada!');
    } else {
      DB.movEstoque.push(data);
      toast('Movimentação registrada!');
    }
  }

  fecharModalSalvo('modal-movest'); await persistDB(); renderMovEstoque(); renderEstoque();
}

async function editMovEstoque(idx) {
  const m = DB.movEstoque[idx];
  if (!m) return;
  const tipoLower = (m.tipo || '').toLowerCase();

  // "Entrada" e "Transferência (Entrada)" continuam no modal legado (não suportado no novo)
  if (tipoLower === 'entrada' || tipoLower === 'transferência (entrada)' || tipoLower === 'transferencia (entrada)') {
    await openModal('modal-movest');
    document.getElementById('mv-edit-idx').value = idx;
    document.getElementById('mv-data').value = m.data;
    document.getElementById('mv-obra').value = m.obra;
    popularMateriaisMovEstoque(m.codMat);
    document.getElementById('mv-mat').value = m.codMat;
    document.getElementById('mv-matname').value = m.mat;
    if (m.tipo.includes('Transferência')) {
      document.getElementById('mv-tipo').value = 'Transferência';
      window.toggleDestinoMov && window.toggleDestinoMov();
    } else {
      document.getElementById('mv-tipo').value = m.tipo;
      window.toggleDestinoMov && window.toggleDestinoMov();
    }
    document.getElementById('mv-qtd').value = m.qtd;
    document.getElementById('mv-frente').value = m.frente || '';
    document.getElementById('mv-retirado').value = m.retirado || '';
    document.getElementById('mv-autor').value = m.autor || '';
    document.getElementById('mv-nf').value = m.nf || '';
    setMoneyInput('mv-vunit', m.vunit);
    setMoneyInput('mv-vtotal', m.vtotal);
    document.getElementById('mv-obs').value = m.obs || '';
    return;
  }

  // Todos os demais tipos → novo modal unificado
  if (typeof window.editarMovimentacaoNovoModal === 'function') {
    window.editarMovimentacaoNovoModal(idx);
  } else {
    // Fallback ao legado se módulo ainda não carregou
    await openModal('modal-movest');
    document.getElementById('mv-edit-idx').value = idx;
    document.getElementById('mv-data').value = m.data;
    document.getElementById('mv-obra').value = m.obra;
    popularMateriaisMovEstoque(m.codMat);
    document.getElementById('mv-mat').value = m.codMat;
    document.getElementById('mv-matname').value = m.mat;
    document.getElementById('mv-tipo').value = m.tipo;
    document.getElementById('mv-qtd').value = m.qtd;
    document.getElementById('mv-obs').value = m.obs || '';
  }
}

async function saveCompra() {
  if (!exigir('cp-obra', 'Selecione a obra')) return;
  if (!exigir('cp-mat', 'Informe o material/serviço')) return;

  const data = {
    num: document.getElementById('cp-num').value,
    data: document.getElementById('cp-data').value,
    obra: document.getElementById('cp-obra').value,
    etapa: document.getElementById('cp-etapa').value,
    mat: document.getElementById('cp-mat').value,
    qtd: parseFloat(document.getElementById('cp-qtd').value) || 0,
    unid: document.getElementById('cp-unid').value,
    status: document.getElementById('cp-status').value,
    forn: document.getElementById('cp-forn').value,
    vunit: parseMoney(document.getElementById('cp-vunit').value),
    vtotal: parseMoney(document.getElementById('cp-vtotal').value),
    pixkey: window.cleanPixKey ? window.cleanPixKey(document.getElementById('cp-pixkey').value) : document.getElementById('cp-pixkey').value,
    vorc: parseMoney(document.getElementById('cp-vorc').value),
    prazo: document.getElementById('cp-prazo').value,
    receb: document.getElementById('cp-receb').value,
    conf: document.getElementById('cp-conf').value,
    obs: document.getElementById('cp-obs').value
  };
  const editIdx = parseEditIdx(document.getElementById('cp-edit-idx').value);

  // Engenheiro/encarregado preparam a compra; dados comerciais não entram na
  // solicitação porque qualquer membro do tenant pode ler `aprovacoes`.
  if (typeof window.desviarParaAprovacao === 'function') {
    if (editIdx >= 0) {
      toast('Alteração comercial exige aprovação. Solicite ao administrador ou comprador.', 'warning');
      return;
    }
    const { forn, pixkey, vunit, vtotal, vorc, prazo, ...publicas } = data;
    const desviado = await window.desviarParaAprovacao('compra_criacao', {
      compra: { ...publicas, id: data.num || undefined }
    }, `Compra ${data.mat} (${data.qtd} ${data.unid || ''})`);
    if (desviado) { if (desviado === true) fecharModalSalvo('modal-compra'); return; }
  }

  // Admin/comprador: registro público sem dados comerciais; os campos
  // sensíveis ficam no nó separado `comprasPrivadas`.
  const id = data.num || (editIdx >= 0 && DB.compras[editIdx] && DB.compras[editIdx].id) || `CP-${Date.now()}`;
  const publica = typeof window.compraPublica === 'function'
    ? window.compraPublica({ ...data, id })
    : data;
  if (editIdx >= 0) {
    DB.compras[editIdx] = publica;
    toast('Compra atualizada!');
  } else {
    DB.compras.push(publica);
    toast('Compra registrada!');
  }
  fecharModalSalvo('modal-compra');
  await persistDB();
  if (typeof window.salvarDadosComerciais === 'function') {
    await window.salvarDadosComerciais(id, data);
  }
  renderCompras();
}

async function editCompra(idx) {
  await openModal('modal-compra');
  document.getElementById('cp-edit-idx').value = idx;
  const c = DB.compras[idx];
  document.getElementById('cp-num').value = c.num;
  document.getElementById('cp-data').value = c.data;
  document.getElementById('cp-obra').value = c.obra;
  document.getElementById('cp-etapa').value = c.etapa || '';
  document.getElementById('cp-mat').value = c.mat;
  document.getElementById('cp-qtd').value = c.qtd;
  document.getElementById('cp-unid').value = c.unid;
  document.getElementById('cp-status').value = c.status;
  const comercial = (campo, fallback) => typeof window.dadoComercial === 'function'
    ? (window.dadoComercial(c, campo) ?? fallback)
    : (c[campo] ?? fallback);
  document.getElementById('cp-forn').value = comercial('forn', '') || '';
  setMoneyInput('cp-vunit', comercial('vunit', 0));
  setMoneyInput('cp-vtotal', comercial('vtotal', 0));
  document.getElementById('cp-pixkey').value = comercial('pixkey', '') || '';
  setMoneyInput('cp-vorc', comercial('vorc', 0));
  document.getElementById('cp-prazo').value = comercial('prazo', '') || '';
  document.getElementById('cp-receb').value = c.receb;
  document.getElementById('cp-conf').value = c.conf;
  document.getElementById('cp-obs').value = c.obs || '';
}

async function saveFinanceiro() {
  const prevEl = document.getElementById('fn-prev');
  const realEl = document.getElementById('fn-real');
  const statusEl = document.getElementById('fn-status');
  const valpagoEl = document.getElementById('fn-valpago');

  if (!prevEl || !realEl || !statusEl || !valpagoEl) {
    toast('Erro: Elementos do formulário não encontrados!', 'error');
    return;
  }
  if (!exigir('fn-data', 'Informe a data')) return;
  if (!exigir('fn-obra', 'Selecione a obra')) return;
  if (!exigir('fn-desc', 'Informe a descrição')) return;

  const prev = parseMoney(prevEl.value);
  const real = parseMoney(realEl.value);
  const status = statusEl.value;
  let valpago = parseMoney(valpagoEl.value);

  // Regras de integridade para valpago:
  // - Status "Pago": valpago deve ser o valor total (real > 0 ? real : prev)
  // - Status "Pendente" ou "Atrasado": valpago deve ser zero
  // - Status "Parcial": valpago é o que o usuário digitou
  if (status === 'Pago') {
    valpago = Number(real) > 0 ? real : prev;
  } else if (status === 'Pendente' || status === 'Atrasado') {
    valpago = 0;
  }

  // Destino do valor: trabalhador cadastrado (código) ou empreiteiro do
  // orçamento (casado por nome). Sem seleção, tenta casar pelo beneficiário.
  const fornDigitado = document.getElementById('fn-forn').value;
  let trabCod = '';
  let destinoSalvo = '';
  try {
    const destinoSel = document.getElementById('fn-destino');
    const destinoVal = destinoSel ? destinoSel.value || '' : '';
    destinoSalvo = destinoVal;
    if (destinoVal.startsWith('trab:')) trabCod = destinoVal.slice(5);
    else if (destinoVal.startsWith('emp:')) {
      const alvo = destinoVal.slice(4);
      const t = (DB.trabalhadores || []).find(x => normNome(x.nome) === normNome(alvo));
      if (t) trabCod = t.cod;
    }
    if (!trabCod && fornDigitado) {
      const t = (DB.trabalhadores || []).find(x => normNome(x.nome) === normNome(fornDigitado));
      if (t) trabCod = t.cod;
    }
    // Beneficiário digitado já é empreiteiro do orçamento: grava o vínculo.
    if (!destinoSalvo && fornDigitado) {
      const empMatch = [...new Set((DB.orcamento || []).map(o => o && o.empreiteiro).filter(Boolean))]
        .find(n => normNome(n) === normNome(fornDigitado));
      if (empMatch) destinoSalvo = 'emp:' + empMatch;
    }
  } catch (e) {
    // O vínculo é opcional: nunca impede o salvamento do lançamento.
    console.warn('[financeiro] destino do valor ignorado:', e);
    trabCod = '';
    destinoSalvo = '';
  }

  const data = {
    data: document.getElementById('fn-data').value,
    obra: document.getElementById('fn-obra').value,
    etapa: document.getElementById('fn-etapa').value,
    tipo: document.getElementById('fn-tipo').value,
    desc: document.getElementById('fn-desc').value,
    forn: fornDigitado,
    prev, real,
    pgto: document.getElementById('fn-pgto').value,
    status,
    valpago,
    nf: document.getElementById('fn-nf').value,
    obs: document.getElementById('fn-obs').value
  };
  if (trabCod) data.trab = trabCod;
  // Guarda a escolha exata ("trab:TR001" / "emp:Edmilson") para reabrir o
  // formulário com o mesmo destino mesmo sem cadastro de trabalhador.
  if (destinoSalvo) data.destino = destinoSalvo;
  // Pagamento contra o saldo do diarista: marcador explícito para o
  // Financeiro abater das presenças sem virar custo de novo nem entrar
  // no pool de adiantamento de empreiteiro.
  const ehPagamentoSaldoDiarista = Boolean(trabCod)
    && destinoSalvo.startsWith('trab:')
    && ['Diarista', 'Adiantamento'].includes(data.tipo)
    && document.getElementById('fn-destino')?.dataset?.saldoDiarista === '1';
  if (ehPagamentoSaldoDiarista) {
    data.pagamentoDiarista = true;
    data.saldoDiaristaPrevisto = prev;
  }
  const faltaParcial = ehPagamentoSaldoDiarista
    ? prev - valpago
    : (Number(real) > 0 ? real : prev) - valpago;

  const editIdx = parseEditIdx(document.getElementById('fn-edit-idx').value);

  // Guarda de adiantamento compensado (branch 5): editar tipo/obra/
  // beneficiário ou reduzir o valor pago para baixo do já compensado
  // deixaria medição com desconto sem adiantamento correspondente. No
  // desvio para aprovação sem mudança de status o servidor reaplica o
  // lançamento como Pendente, o que também estornaria o adiantamento —
  // bloqueia aqui, com a mesma mensagem, em vez de virar erro depois.
  if (editIdx >= 0 && typeof window.bloqueioExclusaoAdiantamento === 'function') {
    const anteriorFin = DB.financeiro[editIdx] || {};
    const bloqueioEdicao = typeof window.bloqueioEdicaoAdiantamento === 'function'
      ? window.bloqueioEdicaoAdiantamento(DB, editIdx, data) : null;
    const resetaNaAprovacao = !bloqueioEdicao
      && typeof window.requerAprovacao === 'function' && window.requerAprovacao('financeiro')
      && anteriorFin.status === status
      ? window.bloqueioExclusaoAdiantamento(DB, editIdx) : null;
    const bloqueio = bloqueioEdicao || resetaNaAprovacao;
    if (bloqueio) {
      toast(mensagemAdiantamentoCompensado(bloqueio, 'Alterar este lançamento'), 'error');
      return;
    }
  }

  // Engenheiro só prepara: o servidor aplica a alteração após decisão do admin.
  if (typeof window.desviarParaAprovacao === 'function') {
    const anterior = editIdx >= 0 ? DB.financeiro[editIdx] : null;
    let desviado;
    if (anterior && anterior.status !== status) {
      desviado = await window.desviarParaAprovacao('financeiro_status', {
        indice: editIdx, status, valpago
      }, `${anterior.desc || 'Lançamento'}: ${anterior.status} → ${status}`);
    } else {
      const lancamento = { ...data };
      delete lancamento.forn; // dado comercial não vai para a solicitação
      desviado = await window.desviarParaAprovacao('financeiro_lancamento', {
        lancamento,
        ...(editIdx >= 0 ? { indice: editIdx } : {})
      }, `${data.desc || 'Lançamento'} — ${data.obra}`);
    }
    if (desviado) { if (desviado === true) fecharModalSalvo('modal-financeiro'); return; }
  }

  if (editIdx >= 0) {
    DB.financeiro[editIdx] = data;
    let tmsg = 'Lançamento financeiro atualizado!';
    if (status === 'Parcial') {
      const falta = faltaParcial;
      tmsg = falta > 0
        ? `Status Parcial: Falta Pagar R$ ${formatMoneyBR(falta)}`
        : 'Status Parcial: Totalmente quitado.';
    }
    toast(tmsg);
  } else {
    const financeiroJaExistia = DB.financeiro.length > 0;
    DB.financeiro.push(data);
    if (typeof obrTrackFunil === 'function') {
      obrTrackFunil('first_financial_entry', { jaExistia: financeiroJaExistia, tenantId: DB.tenantId || DB.slug, planoPretendido: DB.planoPretendido, trialExpiracao: DB.trialExpiracao });
    }
    let tmsg = 'Lançamento financeiro salvo!';
    if (status === 'Parcial') {
      const falta = faltaParcial;
      tmsg = falta > 0
        ? `Status Parcial: Falta Pagar R$ ${formatMoneyBR(falta)}`
        : 'Status Parcial: Totalmente quitado.';
    }
    toast(tmsg);
  }
  fecharModalSalvo('modal-financeiro'); await persistDB(); renderFinanceiro(); renderDashboard();
}

async function editFinanceiro(idx) {
  await openModal('modal-financeiro');
  document.getElementById('fn-edit-idx').value = idx;
  const f = DB.financeiro[idx];
  document.getElementById('fn-data').value = f.data;
  document.getElementById('fn-obra').value = f.obra;
  document.getElementById('fn-etapa').value = f.etapa;
  // Tipo legado ("Mão de obra própria") não existe mais nas opções:
  // mapeia para o equivalente novo em vez de abrir o select em branco
  // (salvar em branco trocaria a categoria em silêncio).
  const fnTipoSel = document.getElementById('fn-tipo');
  fnTipoSel.value = f.tipo;
  if (fnTipoSel.value !== f.tipo) {
    const catLegado = window.categorizeFinanceType ? window.categorizeFinanceType(f.tipo) : '';
    fnTipoSel.value = catLegado === 'diaristas' ? 'Diarista'
      : catLegado === 'clt' ? 'CLT' : 'Geral';
  }
  document.getElementById('fn-desc').value = f.desc;
  document.getElementById('fn-forn').value = f.forn;
  setMoneyInput('fn-prev', f.prev);
  setMoneyInput('fn-real', f.real);
  document.getElementById('fn-pgto').value = f.pgto || 'PIX';
  document.getElementById('fn-status').value = f.status;
  setMoneyInput('fn-valpago', f.valpago);
  // Valor pago histórico não é sobrescrito pelo realizado ao abrir.
  const fnValpagoEl = document.getElementById('fn-valpago');
  if (fnValpagoEl && fnValpagoEl.dataset) fnValpagoEl.dataset.editado = '1';
  document.getElementById('fn-nf').value = f.nf || '';
  document.getElementById('fn-obs').value = f.obs || '';
  // Destino do valor: escolha gravada, código do trabalhador ou casamento
  // pelo nome do beneficiário (trabalhador ou empreiteiro do orçamento).
  const destinoSel = document.getElementById('fn-destino');
  if (destinoSel) {
    let desejado = f.destino || '';
    if (!desejado) {
      const t = f.trab
        ? (DB.trabalhadores || []).find(x => String(x.cod) === String(f.trab))
        : (DB.trabalhadores || []).find(x => normNome(x.nome) === normNome(f.forn));
      desejado = t ? 'trab:' + t.cod : (f.forn ? 'emp:' + f.forn : '');
    }
    popularDestinoFinanceiro(desejado);
    destinoSel.value = [...destinoSel.options].some(o => o.value === desejado) ? desejado : '';
  }
  // Mostra a composição do saldo sem reescrever o previsto histórico.
  atualizarSaldoFinanceiroDiarista({ preservarPrev: true });
  calcFinDiff(); // Atualiza o campo Diferença ao abrir
  toggleParcial('fn'); // Mostra/oculta campo de valpago
  if (f.status === 'Parcial') window.calcParcial('fn'); // Exibe "Falta Pagar" imediatamente
}

function calcOrcTotal() {
  const q = parseFloat(document.getElementById('oc-qtd').value) || 0;
  const u = parseMoney(document.getElementById('oc-vunit').value);
  const target = document.getElementById('oc-vtotal');
  if (target) target.value = formatMoneyBR(q * u);
}

async function saveOrcamento() {
  if (!exigir('oc-obra', 'Selecione a obra')) return;
  if (!exigir('oc-etapa', 'Informe a etapa')) return;
  if (!exigir('oc-desc', 'Informe a descrição')) return;
  const val = (id) => (document.getElementById(id)?.value || '').trim();
  const qtd = parseFloat(val('oc-qtd')) || 0;
  const vunit = parseMoney(val('oc-vunit'));
  const editIdx = parseEditIdx(val('oc-edit-idx'));
  const anterior = editIdx >= 0 ? (DB.orcamento[editIdx] || {}) : {};

  // `id` é preservado na edição: as medições antigas continuam vinculadas
  // mesmo que a descrição ou a etapa sejam corrigidas.
  const data = {
    ...anterior,
    id: anterior.id || (window.newServiceId ? window.newServiceId() : undefined),
    obra: val('oc-obra'),
    etapa: val('oc-etapa'),
    subEtapa: val('oc-subetapa'),
    empreiteiro: val('oc-empreiteiro'),
    frente: val('oc-frente'),
    equipe: val('oc-equipe'),
    tipo: val('oc-tipo'),
    desc: val('oc-desc'),
    qtd, unid: val('oc-unid'),
    vunit, vtotal: qtd * vunit,
    obs: val('oc-obs')
  };
  delete data.vreal; // realizado é calculado, nunca gravado no orçamento

  // Mesmo serviço (obra + etapa + descrição) com unidade diferente em outro item costuma ser erro de digitação
  // (ex.: "Banheiros" em m² numa casa e em un na outra). Avisa, mas não bloqueia.
  const nrm = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const outraUnidade = (DB.orcamento || []).find((o, i) => o && i !== editIdx
    && o.obra === data.obra && nrm(o.etapa) === nrm(data.etapa) && nrm(o.desc) === nrm(data.desc)
    && nrm(o.unid) && nrm(data.unid) && nrm(o.unid) !== nrm(data.unid));
  if (outraUnidade) {
    toast(`Atenção: "${escHtml(data.desc)}" já existe em outro item com a unidade "${escHtml(outraUnidade.unid)}" (aqui: "${escHtml(data.unid)}"). Confira.`, 'warning');
  }

  // Empreitadas/aditivos: o engenheiro prepara, o administrador aprova.
  if (typeof window.desviarParaAprovacao === 'function') {
    const desviado = await window.desviarParaAprovacao('orcamento_fechamento', {
      ...(editIdx >= 0 ? { indice: editIdx } : { criar: true }),
      item: data
    }, `Orçamento — ${data.desc || data.id || ''} (${data.obra})`);
    if (desviado) { if (desviado === true) fecharModalSalvo('modal-orcamento'); return; }
  }

  if (editIdx >= 0) {
    DB.orcamento[editIdx] = data;
    toast('Serviço de orçamento atualizado!');
  } else {
    DB.orcamento.push(data);
    toast('Serviço de orçamento salvo!');
  }
  fecharModalSalvo('modal-orcamento'); await persistDB(); renderOrcamento();
}

async function editOrcamento(idx) {
  await openModal('modal-orcamento');
  document.getElementById('oc-edit-idx').value = idx;
  const o = DB.orcamento[idx];
  if (!o) return;
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value ?? ''; };
  set('oc-obra', o.obra);
  set('oc-etapa', o.etapa);
  set('oc-subetapa', o.subEtapa || o.subetapa || '');
  set('oc-empreiteiro', o.empreiteiro || '');
  set('oc-frente', o.frente || '');
  set('oc-equipe', o.equipe || '');
  // Idem ao Financeiro: "Mão de obra" legado abre como Diaristas.
  set('oc-tipo', o.tipo);
  const ocTipoSel = document.getElementById('oc-tipo');
  if (ocTipoSel && ocTipoSel.value !== o.tipo) {
    const catLegadoOc = window.categorizeFinanceType ? window.categorizeFinanceType(o.tipo) : '';
    ocTipoSel.value = catLegadoOc === 'diaristas' ? 'Diaristas' : 'Material';
  }
  set('oc-desc', o.desc);
  set('oc-qtd', o.qtd);
  set('oc-unid', o.unid);
  setMoneyInput('oc-vunit', o.vunit);
  setMoneyInput('oc-vtotal', o.vtotal);
  set('oc-obs', o.obs || '');
}

async function saveMedicao() {
  const num = (id) => parseFloat(document.getElementById(id)?.value) || 0;
  const val = (id) => (document.getElementById(id)?.value || '').trim();
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value ?? ''; };

  const semana = val('md-semana');
  const obra = val('md-obra');
  const serviceId = val('md-orc-key');
  const avulso = val('md-servico');

  if (!semana) { toast('Informe a data da medição.', 'error'); return; }
  if (!obra) { toast('Selecione a obra.', 'error'); return; }
  if (!serviceId && !avulso) { toast('Selecione o serviço medido.', 'error'); return; }
  if (parseEditIdx(val('md-edit-idx')) < 0 && !serviceId) {
    toast('Medição nova nasce de um serviço do orçamento. Selecione o serviço.', 'error');
    return;
  }

  const qreal = num('md-qreal');
  if (!(qreal > 0)) { toast('Informe a quantidade do dia.', 'error'); return; }
  // Retrabalho (n. 13): quantidade refeita do servico, na mesma unidade da
  // medicao. Nao entra em qreal/vtotal/qacum - e so informativa e soma no
  // total de retrabalho do resumo (buildMedicaoResumo). Nunca e negativa.
  const retrQtd = Math.max(0, num('md-retr-qtd'));

  const editIdx = parseEditIdx(val('md-edit-idx'));
  const anterior = DB.medicao[editIdx] || {};
  const linha = medicaoLinhaOrcamento(serviceId);
  const servico = linha ? (linha.desc || avulso) : avulso;
  const etapa = linha ? (linha.etapa || '') : (anterior.etapa || '');
  const qprev = num('md-qprev');
  const vunit = parseMoney(val('md-vunit'));
  const qant = window.medicaoQuantidadeAnterior
    ? window.medicaoQuantidadeAnterior(DB, { obra, serviceId, servico, excludeIdx: editIdx })
    : 0;
  const aprovacao = window.normalizeAprovacao
    ? window.normalizeAprovacao(anterior.aprovacao || 'Pendente')
    : (anterior.aprovacao || 'Pendente');
  const statusPgto = val('md-pgto-status') || anterior.pgtoStatus || 'Pendente';
  let valPago = parseMoney(val('md-valpago'));
  const vtotalMed = (qreal * vunit) > 0 ? (qreal * vunit) : Number(anterior.vtotal || 0);
  // Regra única de valpago por status (ver syncValpagoPorStatus): Pago paga o
  // total, Parcial mantém o digitado com teto no total (nº 5), demais status
  // zeram. Antes, Pago com total 0 preservava o valpago antigo.
  // Parcial: o valor pago nao pode exceder o total da medicao (vtotal =
  // qreal * vunit, o mesmo total gravado no registro). E o mesmo teto que o
  // Financeiro ja aplica na exibicao (Math.min(valpago, total)); aqui a
  // garantia e na origem, no dado gravado.
  if (statusPgto === 'Pago') valPago = vtotalMed;
  else if (statusPgto === 'Parcial') valPago = Math.min(valPago, qreal * vunit);
  else valPago = 0;
  const photos = Array.isArray(window._medicaoPhotos) ? window._medicaoPhotos.filter(Boolean) : [];

  // Campos de pagamento não são mais digitados na medição. Os valores antigos
  // são preservados apenas para compatibilidade com o Financeiro/histórico.
  const data = {
    ...anterior,
    semana, obra, etapa,
    subEtapa: linha ? (linha.subEtapa || linha.subetapa || '') : (anterior.subEtapa || ''),
    frente: linha ? (linha.frente || '') : (anterior.frente || ''),
    equipe: linha ? (linha.empreiteiro || linha.equipe || '') : (anterior.equipe || ''),
    servico,
    // Snapshot automático dos dados do orçamento (não redigitados no formulário).
    orcKey: serviceId || anterior.orcKey || '',
    serviceId: serviceId || '',
    unid: linha ? (linha.unid || '') : val('md-unid'),
    qprev, qant, qreal, retrQtd,
    qacum: qant + qreal,
    vunit, vtotal: qreal * vunit,
    aprovacao,
    aprovadoPor: anterior.aprovadoPor || '',
    aprovadoEm: anterior.aprovadoEm || '',
    pgtoStatus: statusPgto,
    valpago: valPago,
    photos,
    photoUrl: photos[0] || '',
    obs: val('md-obs')
  };
  if (!data.serviceId) delete data.serviceId;
  // O usuário decidiu o vínculo neste formulário (trocou o serviço ou deixou avulso): sai da lista de revisão.
  if (!data.serviceId || data.serviceId !== anterior.serviceId) delete data.serviceIdReview;

  // Compensação de adiantamento (decisão do Tony, 25/12/2026): parcial
  // também compensa. O Vl. Pago digitado é caixa; a compensação preenche
  // a falta respeitando pool e fila das medições aprovadas mais antigas.
  // Salvar como Pago é a baixa final e paga em caixa a falta restante.
  // Medição antiga já paga sem o campo NÃO é reescrita ao editar (migração
  // suave); já compensada, recalcula excluindo a si mesma. Voltar para
  // Pendente/Atrasado devolve o compensado ao pool. Aprovação pendente
  // não compensa antes de aprovada: caixa/status ficam como lançados e a
  // aprovação registra a compensação do parcial depois.
  // No desvio para aprovação o servidor recalcula na aplicação
  // (efeitosMedicao), então o valor daqui é só a prévia do solicitado.
  const caixaAnterior = (anterior.pgtoStatus === 'Parcial'
    || anterior.compensado != null) ? parseMoney(anterior.valpago) : 0;
  if (statusPgto === 'Parcial'
    && typeof window.aplicarCompensacaoMedicao === 'function') {
    const aplicada = window.aplicarCompensacaoMedicao(DB, data, {
      excludeIdx: editIdx, parcial: true,
      caixaTotal: valPago, caixaAntes: caixaAnterior
    });
    if (!aplicada) {
      delete data.compensado;
      delete data.compensadoDe;
      delete data.liquido;
    }
  } else if (statusPgto === 'Pago'
    && (anterior.pgtoStatus !== 'Pago' || anterior.compensado != null)
    && typeof window.aplicarCompensacaoMedicao === 'function') {
    const aplicada = window.aplicarCompensacaoMedicao(DB, data, {
      excludeIdx: editIdx, caixaAntes: caixaAnterior
    });
    // Baixa que não pôde compensar (valor zerado na edição, aprovação
    // pendente/rejeitada): a compensação anterior é revertida em vez de
    // ficar gravada maior que o novo valor ou sem aprovação (branch 5).
    if (!aplicada && anterior.compensado != null
      && typeof window.reverterCompensacaoMedicao === 'function') {
      window.reverterCompensacaoMedicao(data);
      if (data.vtotal > 0) {
        data.pgtoStatus = statusPgto;
        data.valpago = valPago;
      }
    }
  } else if (statusPgto !== 'Pago' || anterior.compensado == null) {
    delete data.compensado;
    delete data.compensadoDe;
    delete data.liquido;
  }
  window.carimbarAlteracao?.(data);
  // Correção de medição existente por encarregado/engenheiro: submete para
  // o admin decidir (quantidade, data, foto, etapa/serviço), com motivo e
  // antes × depois. A original não muda; medição já paga também vai pro
  // admin. Admin corrigindo direto segue o fluxo normal abaixo.
  const papelCorrecao = typeof medicaoPapelSessao === 'function' ? medicaoPapelSessao() : '';
  if (editIdx >= 0 && (papelCorrecao === 'encarregado' || papelCorrecao === 'engenheiro')) {
    if (obra !== (anterior.obra || '')) {
      toast('Correção não muda a obra da medição. Peça ao administrador.', 'error');
      return;
    }
    const motivo = val('md-correcao-motivo');
    if (!motivo) { toast('Informe o motivo da correção.', 'error'); return; }
    const fotosCorr = (data.photos || []).filter(u => !String(u).startsWith('data:'));
    const campos = ['semana', 'etapa', 'subEtapa', 'frente', 'equipe', 'servico',
      'orcKey', 'serviceId', 'unid', 'qprev', 'vunit', 'qreal'];
    const antes = { obra: anterior.obra || '', pgtoStatus: anterior.pgtoStatus || 'Pendente' };
    const depois = {};
    campos.forEach(c => { antes[c] = anterior[c] ?? ''; depois[c] = data[c] ?? ''; });
    antes.photos = Array.isArray(anterior.photos) ? anterior.photos : (anterior.photoUrl ? [anterior.photoUrl] : []);
    depois.photos = fotosCorr;
    depois.photoUrl = fotosCorr[0] || '';
    if (typeof window.solicitarAprovacao !== 'function') {
      toast('Não foi possível enviar a correção. Tente novamente.', 'error');
      return;
    }
    const idCorrecao = await window.solicitarAprovacao('medicao_correcao', {
      indice: editIdx, obra, antes, depois, motivo
    }, `Correção de medição — ${data.servico || obra} (${data.semana})`);
    if (idCorrecao) {
      fecharModalSalvo('modal-medicao');
      window._medicaoPhotos = [];
      if (typeof renderMedicao === 'function') renderMedicao();
    }
    return;
  }

  // Medição de não-admin só entra no DB após aprovação — inclusive com
  // valor zerado (antes caía na gravação direta e sumia em silêncio).
  // Fotos base64 ficam de fora da solicitação (o envio para o Storage é
  // feito pelo fluxo normal da página).
  if (typeof window.desviarParaAprovacao === 'function') {
    const fotos = (data.photos || []).filter(u => !String(u).startsWith('data:'));
    const item = {
      ...data,
      photos: fotos,
      photoUrl: fotos[0] || (String(data.photoUrl || '').startsWith('data:') ? '' : data.photoUrl || '')
    };
    const desviado = await window.desviarParaAprovacao('medicao_fechamento', {
      ...(editIdx >= 0 ? { indice: editIdx } : { criar: true }),
      item
    }, `Medição — ${data.servico || data.obra} (${data.semana})`);
    if (desviado) {
      if (desviado === true) {
        fecharModalSalvo('modal-medicao');
        window._medicaoPhotos = [];
        if (typeof renderMedicao === 'function') renderMedicao();
      }
      return;
    }
  }

  if (editIdx >= 0) {
    DB.medicao[editIdx] = data;
    toast('Medição atualizada!');
  } else {
    DB.medicao.push(data);
    toast('Medição registrada!');
  }

  fecharModalSalvo('modal-medicao');
  window._medicaoPhotos = [];
  await persistDB();
  if (typeof renderMedicao === 'function') renderMedicao();
  if (typeof renderFinanceiro === 'function') renderFinanceiro();
  if (typeof renderDashboard === 'function') renderDashboard();
  if (typeof renderFotos === 'function') renderFotos();
}

async function editMedicao(idx) {
  const m = DB.medicao[idx];
  if (!m) return;
  await openModal('modal-medicao');
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value ?? ''; };
  set('md-edit-idx', idx);
  set('md-semana', m.semana || m.data || '');
  set('md-obra', m.obra || '');
  populateMedicaoServicos();
  populateMedicaoDatalists();

  const serviceId = m.serviceId || m.orcKey || '';
  const sel = document.getElementById('md-orc-servico');
  if (sel) {
    sel.value = [...sel.options].some(o => o.value === serviceId) ? serviceId : '';
  }
  onMedicaoServicoChange();
  set('md-servico', cleanInput(m.servico));
  set('md-qreal', m.qreal || 0);
  set('md-retr-qtd', m.retrQtd || 0);
  set('md-obs', cleanInput(m.obs));
  if (!sel?.value) {
    set('md-unid', m.unid || '');
    set('md-qprev', m.qprev || 0);
    setMoneyInput('md-vunit', m.vunit);
  }
  updateMedicaoAnterior();
  set('md-pgto-status', m.pgtoStatus || 'Pendente');
  setMoneyInput('md-valpago', m.valpago);
  if (typeof window.toggleParcial === 'function') window.toggleParcial('md');

  window._medicaoPhotos = Array.isArray(m.photos) ? m.photos.filter(Boolean) : (m.photoUrl ? [m.photoUrl] : []);
  renderMedicaoPhotoPreview();
  const papel = typeof medicaoPapelSessao === 'function' ? medicaoPapelSessao() : '';
  const grpMotivo = document.getElementById('md-correcao-motivo-grp');
  if (grpMotivo) {
    grpMotivo.style.display = (papel === 'encarregado' || papel === 'engenheiro') ? '' : 'none';
  }
  set('md-correcao-motivo', '');
}

// ==================== CREDENCIAL DE ACESSO AO NOVO USUÁRIO ====================
// Erros em que o convite não deve ficar órfão no banco.
const CRED_ERRORES_FATAIS = [
  'metodo_nao_permitido', 'dados_invalidos', 'nao_autenticado', 'token_invalido',
  'sem_permissao', 'tenant_invalido', 'convite_inexistente',
  'email_vinculado_outro_tenant', 'email_ja_existe'
];

const MSG_ERRO_CRED = {
  nao_autenticado: 'Sua sessão expirou. Entre novamente para criar usuários.',
  token_invalido: 'Sua sessão expirou. Entre novamente para criar usuários.',
  sem_permissao: 'Sem permissão para criar usuários nesta empresa.',
  tenant_invalido: 'Este e-mail não pertence à empresa ativa.',
  convite_inexistente: 'O convite deste e-mail não foi encontrado. Tente novamente.',
  email_vinculado_outro_tenant: 'Este e-mail já está vinculado a outra empresa.',
  email_ja_existe: 'Este e-mail já possui conta. Use "Esqueceu?" na tela de login.',
  dados_invalidos: 'Dados inválidos. Confira e-mail, nome e empresa.'
};

async function criarCredencialAuthUsuario(dados) {
  const token = await firebase.auth().currentUser.getIdToken();
  const resp = await fetch('/api/admin/criar-usuario', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
    body: JSON.stringify(dados)
  });
  let data = {};
  try { data = await resp.json(); } catch (e) { /* resposta sem corpo */ }
  if (!resp.ok) {
    const erro = new Error(MSG_ERRO_CRED[data.error] || 'Não foi possível gerar a credencial automaticamente.');
    erro.code = data.error || ('http_' + resp.status);
    erro.status = resp.status;
    throw erro;
  }
  return data;
}

function abrirModalCredenciaisUsuario(credencial, nome) {
  window._credenciaisUsuarioAtuais = credencial;
  openModal('modal-credenciais-usuario').then(() => {
    const set = (id, valor) => {
      const el = document.getElementById(id);
      if (el) el.textContent = valor;
    };
    set('cred-usuario-nome', nome || '');
    set('cred-usuario-email', credencial.email || '');
    set('cred-usuario-senha', credencial.password || '');
  }).catch(err => {
    console.error('Erro ao abrir modal de credenciais:', err);
  });
}

async function copiarCredenciaisUsuario() {
  const cred = window._credenciaisUsuarioAtuais;
  if (!cred) return;
  const texto = `E-mail: ${cred.email}\nSenha temporária: ${cred.password}`;
  try {
    await navigator.clipboard.writeText(texto);
    toast('Credenciais copiadas!', 'success');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = texto;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('Credenciais copiadas!', 'success');
    } catch (err) {
      toast('Não foi possível copiar. Selecione os campos manualmente.', 'error');
    } finally {
      ta.remove();
    }
  }
}

async function saveUsuario() {
  const email = document.getElementById('usr-email').value.trim().toLowerCase();
  const name = document.getElementById('usr-name').value.trim();
  const role = document.getElementById('usr-role').value;
  const editIdx = parseInt(document.getElementById('usr-edit-idx').value);

  if (!email || !name) {
    toast('Preencha os campos obrigatórios (E-mail e Nome).', 'error');
    return;
  }

  const escopoObras = lerEscopoObrasDoModal();
  const modulosRh = lerModulosRhDoModal();
  if (role === 'rh' && modulosRh && Object.keys(modulosRh).length === 0) {
    toast('Selecione ao menos um módulo para este usuário RH.', 'error');
    return;
  }
  if (escopoObras.acessoObras === 'especificas' && escopoObras.obrasPermitidas.length === 0) {
    toast('Selecione ao menos uma obra para este usuário (ou escolha "Todas as obras").', 'error');
    return;
  }

  const userSession = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
  // Super Admin opera dentro de um tenant selecionado; a sessão dele continua
  // com MASTER_SYSTEM, então o destino real é o tenant ativo.
  const tenantId = (userSession.role === 'super_admin' &&
    typeof superAdminActiveTenant !== 'undefined' && superAdminActiveTenant)
    ? superAdminActiveTenant.id
    : userSession.tenantId;

  if (!tenantId || tenantId === 'MASTER_SYSTEM') {
    toast('Erro: selecione uma empresa antes de criar usuários.', 'error');
    return;
  }

  if (editIdx < 0) {
    const limiteAcessos = getPlanLimits().usuarios; // Plano Free = 1 (apenas o dono)
    if (DB.usuarios && DB.usuarios.length >= limiteAcessos && limiteAcessos < 99) {
      toast(`Seu plano atingiu o limite de ${limiteAcessos} acessos. Faça downgrade ou o Upgrade Ilimitado!`, 'error');
      return;
    }
    if (DB.usuarios.find(u => u.email === email)) {
      toast('Este e-mail já está cadastrado nesta empresa.', 'error');
      return;
    }
  }

  const userData = {
    email, name, role, tenantId,
    ...(modulosRh ? { modulosPermitidos: modulosRh } : {}),
    acessoObras: escopoObras.acessoObras,
    obrasPermitidas: escopoObras.obrasPermitidas
  };
  const btnSalvar = document.querySelector('#modal-content .modal-footer .btn-primary');
  const textoBotao = btnSalvar ? btnSalvar.textContent : null;
  if (btnSalvar) { btnSalvar.disabled = true; btnSalvar.textContent = 'Salvando...'; }

  // Edição: cargo/tenant são alterados apenas pelo servidor (Admin SDK).
  if (editIdx >= 0) {
    try {
      await cargoApiRequest({
        acao: 'definir_cargo', email, role, tenantId, nome: name,
        modulosPermitidos: modulosRh,
        acessoObras: escopoObras.acessoObras,
        obrasPermitidas: escopoObras.obrasPermitidas
      });
    } catch (err) {
      console.error('Erro ao atualizar cargo:', err);
      toast('Erro ao atualizar cargo: ' + (err.message || err), 'error');
      if (btnSalvar) { btnSalvar.disabled = false; btnSalvar.textContent = textoBotao; }
      return;
    }
    if (btnSalvar) { btnSalvar.disabled = false; btnSalvar.textContent = textoBotao; }
    DB.usuarios[editIdx] = { email, name, role, ...escopoObras, ...(modulosRh ? { modulosPermitidos: modulosRh } : {}) };
    toast('Permissões de Usuário atualizadas!');
    fecharModalSalvo('modal-usuario');
    renderAdmin();
    persistDB();
    return;
  }

  // REGISTRO GLOBAL DE CONVITE (SaaS) — somente para usuários novos.
  // Substitui pontos por vírgulas para chaves compatíveis com Firebase
  const sanitizedEmail = email.replace(/\./g, ',');
  const inviteRef = firebase.database().ref(`invites/${sanitizedEmail}`);
  try {
    await inviteRef.set(userData);
  } catch (err) {
    console.error('Erro ao gerar convite global:', err);
    toast('Erro ao sincronizar convite global.', 'error');
    if (btnSalvar) { btnSalvar.disabled = false; btnSalvar.textContent = textoBotao; }
    return;
  }

  let credencial = null;
  let erroCredencial = null;
  try {
    credencial = await criarCredencialAuthUsuario(userData);
  } catch (err) {
    erroCredencial = err;
    console.error('Erro ao criar credencial de acesso:', err);
  }
  if (btnSalvar) { btnSalvar.disabled = false; btnSalvar.textContent = textoBotao; }

  // Falha de autorização/validação: desfaz o convite para não deixar acesso órfão.
  if (erroCredencial && CRED_ERRORES_FATAIS.includes(erroCredencial.code)) {
    await inviteRef.remove().catch(() => {});
    toast(erroCredencial.message, 'error');
    return;
  }

  DB.usuarios.push({ email, name, role, ...escopoObras, ...(modulosRh ? { modulosPermitidos: modulosRh } : {}) });
  persistDB();
  renderAdmin();

  const editIdxEl = document.getElementById('usr-edit-idx');
  if (editIdxEl) editIdxEl.value = '-1';

  if (credencial && credencial.senhaTemporaria !== false && credencial.password) {
    toast('Usuário criado! Confira as credenciais na tela.', 'success');
    abrirModalCredenciaisUsuario(credencial, name);
  } else if (credencial && credencial.contaExistente) {
    // Conta já existia no Firebase Auth: a senha atual foi preservada.
    fecharModalSalvo('modal-usuario');
    toast('Convite salvo. Este e-mail já possui conta; o usuário deve usar a senha atual.', 'success');
  } else {
    fecharModalSalvo('modal-usuario');
    toast('Convite salvo. Não foi possível gerar a senha automática; o usuário poderá criar a senha no primeiro acesso.', 'warning');
  }
}

// ==================== DELETE ====================
// Mensagem das guardas de adiantamento compensado (branch 5): quanto já
// foi compensado e em qual(is) medição(ões), para a pessoa saber o que
// excluir/rejeitar antes. `bloqueio` vem de bloqueioExclusaoAdiantamento.
function mensagemAdiantamentoCompensado(bloqueio, acao) {
  const lista = (bloqueio.medicoes || []).map(m =>
    `"${m.servico}"${m.semana ? ` (${fmtDate(m.semana)})` : ''} — ${fmt(m.valor)}`
  ).join('; ');
  const estado = bloqueio.aCompensar > 0 ? 'parcialmente compensado' : 'totalmente compensado';
  return `Este adiantamento já está ${estado}: ${fmt(bloqueio.compensado)} compensados nas medições ${lista}. `
    + `${acao} deixaria essas medições com desconto sem adiantamento correspondente. `
    + 'Exclua ou rejeite essas medições antes (a compensação é revertida e o pendente volta).';
}

async function deleteItem(table, idx) {
  if (idx < 0 || idx >= DB[table].length) {
    toast('Erro: Índice inválido. Recarregue a página.', 'error');
    return;
  }

  // Guarda de adiantamento compensado (branch 5): excluir apagaria o
  // rastro e deixaria a medição com desconto sem adiantamento. Bloqueia
  // antes de qualquer confirmação; adiantamento ainda não compensado
  // exclui como antes.
  if (table === 'financeiro' && typeof window.bloqueioExclusaoAdiantamento === 'function') {
    const bloqueio = window.bloqueioExclusaoAdiantamento(DB, idx);
    if (bloqueio) {
      toast(mensagemAdiantamentoCompensado(bloqueio, 'Excluir'), 'error');
      return;
    }
  }

  // Excluir medição já compensada reverte a compensação: o pendente do
  // contrato volta e o líquido em caixa sai junto. A confirmação diz os
  // valores em vez do genérico "Remover este registro?".
  let confirmouMedicaoCompensada = false;
  if (table === 'medicao') {
    const m = DB.medicao[idx] || {};
    const compensado = Math.max(0, parseMoney(m.compensado));
    if (compensado > 0 && (window.medicaoAprovacao ? window.medicaoAprovacao(m) : 'Aprovada') !== 'Rejeitada') {
      const caixa = Math.max(0, parseMoney(m.valpago));
      if (!await confirmarAcao({
        titulo: 'Excluir medição compensada',
        mensagem: `Excluir a medição "${m.servico || 'Medição'}"? Ela já compensou ${fmt(compensado)} de adiantamento: `
          + `esse valor volta a ficar pendente para as próximas medições${caixa > 0 ? ` e o caixa pago (${fmt(caixa)}) sai do financeiro` : ''}.`,
        rotuloConfirmar: 'Excluir', destrutivo: true
      })) return;
      confirmouMedicaoCompensada = true;
    }
  }

  // Proteção para estoque: não excluir se tem saldo ou está no canteiro
  if (table === 'estoque') {
    const item = DB.estoque[idx];
    const saldo = (parseFloat(item.entrada) || 0) - (parseFloat(item.saida) || 0);
    if (saldo > 0) {
      toast(`"${item.mat}" tem saldo de ${saldo} ${item.unid || 'un'}. Zere o estoque antes de excluir.`, 'error');
      return;
    }
    const noCanteiro = DB.movEstoque.some(m =>
      m.codMat === item.cod &&
      ((m.tipo || '').toLowerCase().includes('saída') || (m.tipo || '').toLowerCase().includes('saida'))
      && !DB.movEstoque.some(r =>
        r !== m && r.codMat === item.cod && r.obra === m.obra &&
        ((r.tipo || '').toLowerCase() === 'retorno')
      )
    );
    if (noCanteiro) {
      if (!await confirmarAcao({ titulo: 'Excluir item', mensagem: `"${item.mat}" ainda pode estar no canteiro sem retorno registrado. Excluir mesmo assim?`, rotuloConfirmar: 'Excluir', destrutivo: true })) return;
    }
  }

  // Proteção para movEstoque
  if (table === 'movEstoque') {
    const mov = DB.movEstoque[idx];
    const tipo = (mov.tipo || '').toLowerCase();

    const isSaida = tipo.includes('saída') || tipo.includes('saida');
    const isEntrada = tipo.includes('entrada');

    if (isSaida && !isEntrada) {
      const temRetorno = DB.movEstoque.some(m =>
        m !== mov &&
        ((m.tipo || '').toLowerCase() === 'retorno') &&
        m.codMat === mov.codMat &&
        m.obra === mov.obra
      );
      if (!temRetorno) {
        if (!await confirmarAcao({ titulo: 'Remover movimentação', mensagem: `"${mov.mat}" (${mov.tipo}) ainda não tem Retorno registrado. Deletar mesmo assim?`, rotuloConfirmar: 'Remover', destrutivo: true })) return;
      } else {
        if (!await confirmarAcao({ titulo: 'Remover movimentação', mensagem: `Remover "${mov.tipo}" de "${mov.mat}"? O saldo no estoque não será ajustado.`, rotuloConfirmar: 'Remover', destrutivo: true })) return;
      }
    } else if (tipo === 'entrada' || tipo === 'retorno') {
      if (!await confirmarAcao({ titulo: 'Remover movimentação', mensagem: `Remover "${mov.tipo}" de "${mov.mat}"? O estoque perderá esta quantidade.`, rotuloConfirmar: 'Remover', destrutivo: true })) return;
    } else if (tipo.includes('transferência') || tipo.includes('transferencia')) {
      if (!await confirmarAcao({ titulo: 'Remover movimentação', mensagem: `Remover "${mov.tipo}" de "${mov.mat}"? Os saldos não serão ajustados.`, rotuloConfirmar: 'Remover', destrutivo: true })) return;
    } else {
      if (!await confirmarAcao({ titulo: 'Remover movimentação', mensagem: 'Remover este registro?', rotuloConfirmar: 'Remover', destrutivo: true })) return;
    }
  } else if (!confirmouMedicaoCompensada) {
    if (!await confirmarAcao({ titulo: 'Remover registro', mensagem: 'Remover este registro?', rotuloConfirmar: 'Remover', destrutivo: true })) return;
  }

  // Remoções sensíveis também passam por aprovação (ponto/tarefas/almocos
  // continuam com exclusão direta, como registro de obra).
  const moduloTabela = {
    trabalhadores: 'trabalhadores', estoque: 'estoque', movEstoque: 'estoque',
    financeiro: 'financeiro', orcamento: 'orcamento', compras: 'compras',
    medicao: 'medicoes'
  }[table];
  if (typeof window.requerAprovacao === 'function' && window.requerAprovacao(moduloTabela)) {
    if (table === 'trabalhadores') {
      const registro = DB.trabalhadores[idx] || {};
      const desviado = await window.desviarParaAprovacao('trabalhador_remove',
        { cod: registro.cod }, `Remover trabalhador ${registro.nome || registro.cod || ''} (${registro.cod || ''})`);
      if (desviado) return;
    } else if (['estoque', 'movEstoque', 'financeiro', 'orcamento', 'compras', 'medicao', 'usuarios'].includes(table)) {
      toast('Remoção exige aprovação do administrador.', 'warning');
      return;
    }
  }

  DB[table].splice(idx, 1);
  persistDB();
  const activePageEl = document.querySelector('.page.active');
  if (activePageEl) {
    const pageId = activePageEl.id.replace('page-', '');
    renderPage(pageId);
  } else {
    if (table === 'orcamento') renderOrcamento();
    if (table === 'financeiro') renderFinanceiro();
  }
  toast('Removido!');
}

// ==================== FILTER TABLE ====================
function filterTable(tbodyId, query, cols) {
  const q = query.toLowerCase();
  const rows = document.getElementById(tbodyId).querySelectorAll('tr:not(.empty-row)');
  rows.forEach(r => {
    const cells = r.querySelectorAll('td');
    const match = cols.some(ci => cells[ci] && cells[ci].textContent.toLowerCase().includes(q));
    r.style.display = match || !q ? '' : 'none';
  });
}

// ==================== TOAST ====================
function toast(msg, type = 'success', duracao = 3000) {
  let c = document.getElementById('toast-container');
  if (!c) {
    c = document.createElement('div');
    c.id = 'toast-container';
    c.className = 'toast-container';
    document.body.appendChild(c);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${type === 'success' ? '<span class="material-symbols-outlined md-18">check_circle</span>' : '<span class="material-symbols-outlined md-18">error</span>'} ${msg}`;
  c.appendChild(el);
  setTimeout(() => el.remove(), duracao);
}

// ==================== INIT ====================
window.onclick = function (e) {
  const container = document.getElementById('modal-container');
  if (e.target === container) {
    // Fechar o PIX pelo overlay também cancela a transação/fila em andamento
    const pixAtivo = (typeof activePixTransaction !== 'undefined' && activePixTransaction) || window._finPixQueue;
    if (pixAtivo && typeof cancelPixPayment === 'function') {
      cancelPixPayment();
      return;
    }
    closeModal(_modalAbertoId); // Fecha qualquer modal que estiver aberto se clicar fora
  }
};

document.getElementById('header-date').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

// renderDashboard(); // SaaS: Removido disparo automático. Será chamado em auth.js após controle de acesso.

// SaaS: Disparo de checkAuth removido daqui (movido para o final do arquivo para evitar duplicidade)

// ==================== MASTER SYSTEM LOGIC ====================
function openNewTenantModal() {
  const content = document.getElementById('modal-create-tenant').innerHTML;
  const container = document.getElementById('modal-content');
  container.innerHTML = content;
  document.getElementById('modal-container').classList.add('open');
}

async function saveNewTenant() {
  // Busca dentro do container do modal para evitar pegar o template duplicado
  const modal = document.getElementById('modal-content');
  const nome = modal.querySelector('#ct-nome').value.trim();
  let slugVal = modal.querySelector('#ct-slug').value.trim().toLowerCase();
  const emailOwner = modal.querySelector('#ct-email').value.trim().toLowerCase();
  const lobras = parseInt(modal.querySelector('#ct-limite-obras').value) || 0;
  const lusr = parseInt(modal.querySelector('#ct-limite-usr').value) || 0;

  if (!nome) return toast('Preencha o nome da empresa.', 'error');
  if (!slugVal) return toast('Preencha o subdomínio.', 'error');
  if (!emailOwner) return toast('Preencha o e-mail do administrador.', 'error');

  slugVal = slugVal.replace(/[^a-z0-9]/g, '');
  if (!slugVal) return toast('O subdomínio deve conter letras e números.', 'error');

  // Validação básica de e-mail
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(emailOwner)) return toast('Digite um e-mail válido.', 'error');

  try {
    // Verificar se subdomínio já existe (leitura direta pela chave = slug)
    const existingSlug = await firebase.database().ref(`tenants_public/${slugVal}`).once('value');
    if (existingSlug.exists()) {
      return toast(`O subdomínio "${slugVal}" já está sendo usado por outra empresa!`, 'error');
    }

    // 1. Criar Estrutura do Tenant (Padrão SaaS Unificado)
    // Nota: o ID do tenant é o próprio slug para facilitar lookup direto
    await firebase.database().ref(`tenants/${slugVal}`).set({
      nomeEmpresa: nome,
      slug: slugVal,
      emailAdmin: emailOwner,
      status: 'ativo',
      plano: 'premium', // Começa como Premium por ser manual do Admin
      planoVencimento: Date.now() + (31 * 24 * 60 * 60 * 1000),
      webhookCriacao: Date.now(),
      config: {
        nomeEmpresa: nome,
        slug: slugVal,
        limiteObras: lobras,
        limiteUsuarios: lusr,
        limiteTrabalhadores: 9999
      }
    });

    const sanitizedEmail = emailOwner.replace(/\./g, ',');

    // 2. Inserir no Novo Título Global (Painel Mestre e Passaporte)
    await firebase.database().ref(`users/${sanitizedEmail}`).set({
      email: emailOwner, // <--- Adicionado para regras de segurança
      tenantId: slugVal,
      role: 'admin',
      nome: nome,
      origem: 'super_admin_manual'
    });

    // 3. Espelhar slug no nó público (para leitura da logo antes do login)
    // A chave é o próprio slug; tenantId permite mover o nó em renomeações.
    await firebase.database().ref(`tenants_public/${slugVal}`).set({
      slug: slugVal,
      tenantId: slugVal,
      nomeEmpresa: nome
    });

    toast('Empresa criada! O dono já pode logar com seu e-mail.');
    closeModal();
    renderSuperAdmin();
  } catch (err) {
    console.error(err);
    toast('Erro ao criar empresa.', 'error');
  }
}

function changeMasterPassword() {
  // Demo pública: a senha é compartilhada e não pode ser trocada, senão a
  // demo trava para todos os visitantes.
  try {
    const isDemo = (typeof DB !== 'undefined' && DB && DB.demo === true) ||
      (firebase.auth().currentUser && firebase.auth().currentUser.email === 'demo@obrareal.com');
    if (isDemo) return toast('A senha da demonstração é pública e não pode ser alterada.', 'warning');
  } catch (e) { /* segue o fluxo normal */ }
  const newVal = document.getElementById('master-new-password')?.value;
  if (!newVal || newVal.length < 6) {
    return toast('A nova senha deve ter no mínimo 6 caracteres.', 'error');
  }
  const user = firebase.auth().currentUser;
  if (!user) return toast('Você precisa estar logado para alterar a senha.', 'error');

  user.updatePassword(newVal)
    .then(() => {
      toast('Senha do Mestre alterada com sucesso! Use no próximo login.');
      document.getElementById('master-new-password').value = '';
    })
    .catch(err => {
      console.error('Erro na senha:', err);
      if (err.code === 'auth/requires-recent-login') {
        toast('Sua sessão expirou. Deslogue e logue novamente para redefinir.', 'error');
      } else {
        toast('Falha ao alterar senha. ' + err.message, 'error');
      }
    });
}

// ==================== PHOTO MANAGEMENT & LIGHTBOX ====================
function uploadErrorMessage(err) {
  const code = err && err.code;
  if (code === 'storage/unauthorized') return 'Erro de permissão (confirme as regras do Storage).';
  if (code === 'storage/quota-exceeded') return 'Limite de armazenamento atingido.';
  if (code === 'storage/retry-limit-exceeded') return 'Tempo limite excedido. Verifique sua conexão ou se o Storage está ativo.';
  if (code === 'storage/unknown') return 'Erro desconhecido no Firebase Storage.';
  if (err && /storage/i.test(err.message || '')) return err.message;
  return 'Erro ao enviar foto.';
}
window.uploadErrorMessage = uploadErrorMessage;

async function uploadEvidenceFile(file) {
  if (!file) throw new Error('Arquivo inválido.');
  if (typeof firebase.storage !== 'function') throw new Error('SDK de Storage não carregado.');
  const bucket = firebase.app().options.storageBucket;
  if (!bucket) throw new Error('Bucket de Storage não configurado.');

  const user = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
  const tid = user.tenantId || 'global';
  const storage = firebase.storage();
  const fileName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9.]/g, '_')}`;
  const filePath = `tenants/${tid}/evidencias/${fileName}`;
  const fileRef = storage.ref().child(filePath);

  const uploadTask = fileRef.put(file, { contentType: file.type });
  uploadTask.on('state_changed',
    (snapshot) => {
      const progress = (snapshot.bytesTransferred / snapshot.totalBytes) * 100;
      console.log('Upload is ' + progress.toFixed(0) + '% done');
    },
    (error) => { console.error('Upload task error:', error); }
  );

  await uploadTask;
  return fileRef.getDownloadURL();
}
window.uploadEvidenceFile = uploadEvidenceFile;

async function handleFileUpload(input, previewId, urlInputId) {
  const rawFile = input.files && input.files[0];
  if (!rawFile) return;

  toast('Otimizando imagem...', 'info');
  try {
    const optimizer = window.optimizeImageFile || (typeof optimizeImageFile === 'function' ? optimizeImageFile : null);
    const { file: optimizedFile, dataUrl, width, height, size } = optimizer
      ? await optimizer(rawFile, { maxDim: 1280, quality: 0.75 })
      : { file: rawFile, dataUrl: null };

    const preview = document.getElementById(previewId);
    if (preview) {
      preview.style.display = 'block';
      const img = preview.querySelector('img');
      if (img && dataUrl) img.src = dataUrl;
    }
    const removeBtn = document.getElementById('btn-remove-tf-photo');
    if (removeBtn && urlInputId === 'tf-photo-url') {
      removeBtn.style.display = 'inline-flex';
    }

    let url = '';
    toast('Enviando foto...', 'info');
    try {
      url = await uploadEvidenceFile(optimizedFile || rawFile);
    } catch (storageErr) {
      console.warn('Firebase Storage indisponível, usando foto otimizada:', storageErr);
      if (dataUrl) {
        url = dataUrl;
      } else {
        throw storageErr;
      }
    }

    safeSetValue(urlInputId, url);
    if (preview) {
      const img = preview.querySelector('img');
      if (img) img.src = url;
    }

    const kbSize = size ? Math.round(size / 1024) : (rawFile.size ? Math.round(rawFile.size / 1024) : 0);
    toast(`Foto otimizada salva com sucesso! (${kbSize ? kbSize + ' KB' : 'OK'})`, 'success');
  } catch (err) {
    console.error('Upload Error Completo:', err);
    toast(`${uploadErrorMessage(err)} (${err.code || 'Ver console'})`, 'error');
  }
}

// ==================== FOTOS DE TAREFAS (MÚLTIPLAS + LEGENDAS) ====================
const MAX_TAREFA_FOTOS = 6;

/** Normaliza fotos de tarefas (formato atual, legado photoUrl ou foto antigo). */
function taskPhotoList(t) {
  if (!t) return [];
  const list = Array.isArray(t.photos) && t.photos.length ? t.photos : [t.photoUrl, t.foto];
  return list.filter(Boolean).filter(u => /^(https?:\/\/|data:image\/)/i.test(String(u)));
}
window.taskPhotoList = taskPhotoList;

/** A legenda da foto é sempre herdada da descrição da tarefa. */
function taskPhotoCaption(t, index = 0, total = 1) {
  const desc = String((t && t.desc) || '').trim() || 'Tarefa';
  return total > 1 ? `${desc} · Foto ${index + 1}/${total}` : desc;
}
window.taskPhotoCaption = taskPhotoCaption;

function renderTarefaPhotoPreview() {
  const box = document.getElementById('tf-photo-preview');
  if (!box) return;
  const photos = Array.isArray(window._tarefaPhotos) ? window._tarefaPhotos : [];
  const desc = document.getElementById('tf-desc')?.value || '';
  box.style.display = photos.length ? 'grid' : 'none';
  box.innerHTML = photos.map((u, i) => {
    const legenda = taskPhotoCaption({ desc }, i, photos.length);
    return `<div class="tf-photo-card">
      <img src="${auditEsc(u)}" alt="${auditEsc(legenda)}" data-photo="${auditEsc(u)}" onclick="openLightbox(this.dataset.photo)" title="Clique para ampliar" loading="lazy">
      <button type="button" class="tf-photo-remove" onclick="removeTarefaPhoto(${i})" title="Remover foto ${i + 1}" aria-label="Remover foto ${i + 1}"><span class="material-symbols-outlined md-16">close</span></button>
      <span class="tf-photo-caption" title="${auditEsc(legenda)}">${auditEsc(legenda)}</span>
    </div>`;
  }).join('');
  // Compatibilidade com leitores antigos que ainda usam photoUrl.
  safeSetValue('tf-photo-url', photos[0] || '');
}
window.renderTarefaPhotoPreview = renderTarefaPhotoPreview;

async function handleTarefaPhotos(input) {
  const files = Array.from(input.files || []);
  if (!files.length) return;
  if (!Array.isArray(window._tarefaPhotos)) window._tarefaPhotos = [];
  const room = Math.max(0, MAX_TAREFA_FOTOS - window._tarefaPhotos.length);
  const selected = files.slice(0, room);
  if (files.length > room) toast(`Limite de ${MAX_TAREFA_FOTOS} fotos por tarefa. ${files.length - room} arquivo(s) ignorado(s).`, 'error');
  if (!selected.length) { input.value = ''; return; }

  const optimizer = window.optimizeImageFile || (typeof optimizeImageFile === 'function' ? optimizeImageFile : null);
  for (const rawFile of selected) {
    toast('Otimizando foto...', 'info');
    try {
      const { file: optimizedFile, dataUrl } = optimizer
        ? await optimizer(rawFile, { maxDim: 1280, quality: 0.75 })
        : { file: rawFile, dataUrl: null };
      let url = '';
      try {
        url = await uploadEvidenceFile(optimizedFile || rawFile);
      } catch (storageErr) {
        console.warn('Storage indisponível para tarefa, usando foto otimizada:', storageErr);
        if (dataUrl) url = dataUrl;
        else throw storageErr;
      }
      window._tarefaPhotos.push(url);
      renderTarefaPhotoPreview();
    } catch (err) {
      console.error('Upload Error:', err);
      toast(`${uploadErrorMessage(err)} (${err.code || 'Ver console'})`, 'error');
      break;
    }
  }
  input.value = '';
  if (window._tarefaPhotos.length) toast(`${window._tarefaPhotos.length} foto(s) anexada(s) com legenda da descrição.`, 'success');
}
window.handleTarefaPhotos = handleTarefaPhotos;

function removeTarefaPhoto(idx) {
  if (!Array.isArray(window._tarefaPhotos) || !window._tarefaPhotos.length) return;
  if (idx === undefined || idx === null) window._tarefaPhotos = [];
  else window._tarefaPhotos.splice(parseInt(idx, 10), 1);
  const fileInput = document.getElementById('tf-file');
  if (fileInput) fileInput.value = '';
  renderTarefaPhotoPreview();
  toast('Foto removida.');
}
window.removeTarefaPhoto = removeTarefaPhoto;

/** Galeria navegável das evidências de uma tarefa (usa o mesmo player das medições). */
function openTarefaFotos(idx, startIndex = 0) {
  const t = DB.tarefas[idx];
  if (!t) return;
  const photos = taskPhotoList(t);
  if (!photos.length) { toast('Nenhuma foto registrada nesta tarefa.', 'error'); return; }
  window._medicaoGallery = {
    photos,
    index: Math.max(0, Math.min(Number(startIndex) || 0, photos.length - 1)),
    title: t.desc || 'Tarefa',
    meta: [t.cod, obName(t.obra), t.conclusao || t.prazo || ''].filter(Boolean).join(' · '),
    heading: 'Evidências da tarefa',
    label: 'Fotos da tarefa',
    captionFn: (i, total) => taskPhotoCaption(t, i, total)
  };
  renderMedicaoGallery();
  document.addEventListener('keydown', medicaoGalleryKeydown);
}
window.openTarefaFotos = openTarefaFotos;



function openLightbox(url) {
  const destino = String(url == null ? '' : url).trim();
  if (!destino) return;
  let lb = document.getElementById('lightbox-container');
  if (!lb) {
    lb = document.createElement('div');
    lb.id = 'lightbox-container';
    lb.className = 'lightbox-overlay';
    lb.onclick = closeLightbox;
    lb.innerHTML = `<div class="lightbox-content"><img alt="Evidência em tamanho completo"><div class="lightbox-erro" hidden>Não foi possível carregar esta imagem.</div><span class="lightbox-close"><span class="material-symbols-outlined md-18">close</span></span></div>`;
    document.body.appendChild(lb);
  }
  const img = lb.querySelector('img');
  const erro = lb.querySelector('.lightbox-erro');
  img.onload = () => { img.hidden = false; erro.hidden = true; };
  img.onerror = () => { img.hidden = true; erro.hidden = false; };
  img.hidden = false;
  erro.hidden = true;
  img.src = destino;
  lb.classList.add('open');
}

function closeLightbox() {
  document.getElementById('lightbox-container').classList.remove('open');
}

// SaaS: Inicialização ÚNICA e SEGURA após carregamento de todos os componentes
if (typeof window.safeCheckAuth === 'function') {
  window.safeCheckAuth();
}

// FECHAR SIDEBAR AO CLICAR FORA (Mobile / Dashboard Overlay)
document.addEventListener('click', (event) => {
  const sidebar = document.querySelector('.sidebar');
  const menuToggle = document.querySelector('.menu-toggle');

  if (sidebar && sidebar.classList.contains('open')) {
    // Se o clique não foi dentro da sidebar E não foi no botão de abrir o menu...
    if (!sidebar.contains(event.target) && !menuToggle.contains(event.target)) {
      sidebar.classList.remove('open');
    }
  }
});

// ==================== SYNC STATUS FEEDBACK ====================
window.addEventListener('syncStatus', (e) => {
  const { status, code } = e.detail;
  let indicator = document.getElementById('sync-indicator');

  if (!indicator) {
    const container = document.querySelector('.header-right');
    if (!container) return;
    indicator = document.createElement('div');
    indicator.id = 'sync-indicator';
    indicator.className = 'sync-indicator';
    container.prepend(indicator);
  }

  indicator.style.opacity = '1';
  indicator.onclick = null; // Reseta clique
  indicator.style.cursor = 'default';

  if (status === 'saving') {
    indicator.innerHTML = '<div class="sync-dot"></div><span>Salvando...</span>';
    indicator.className = 'sync-indicator saving';
  } else if (status === 'synced') {
    indicator.innerHTML = '<div class="sync-dot"></div><span>Sincronizado</span>';
    indicator.className = 'sync-indicator synced';
    setTimeout(() => {
      if (indicator.classList.contains('synced')) indicator.style.opacity = '0.3';
    }, 3000);
  } else if (status === 'error') {
    const msg = code === 'PERMISSION_DENIED' ? 'Acesso Negado (Firebase)' :
      code === 'DISCONNECTED' ? 'Sem Conexão' : 'Erro na Nuvem';

    indicator.innerHTML = `<div class="sync-dot"></div><span>${msg}</span> 
                         <button class="sync-retry-btn" onclick="persistDB(true); event.stopPropagation();"><span class="material-symbols-outlined md-16">sync</span> Tentar Agora</button>`;
    indicator.className = 'sync-indicator error';
    indicator.title = `Código do Erro: ${code}`;
    indicator.style.cursor = 'pointer';
    indicator.onclick = () => persistDB(true);
  }
});







