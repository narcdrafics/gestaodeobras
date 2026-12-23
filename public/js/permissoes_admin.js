// Matriz de permissões editável pelo admin (Administração).
// A tela lê a config sincronizada (DB.config.permissoesRoles/Meta) e
// grava só pelo endpoint /api/admin/cargo (Admin SDK + auditoria);
// o navegador nunca escreve a config direto nas rules.
(function () {
  'use strict';

  let sujo = false;

  function sessao() {
    try { return JSON.parse(sessionStorage.getItem('gestaoUser') || '{}') || {}; }
    catch (e) { return {}; }
  }

  function tenantIdAtual() {
    try {
      if (typeof superAdminActiveTenant !== 'undefined' && superAdminActiveTenant
        && superAdminActiveTenant.id) return superAdminActiveTenant.id;
    } catch (e) { /* fora do app */ }
    return sessao().tenantId || '';
  }

  function esc(valor) {
    return String(valor == null ? '' : valor)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function configAtual() {
    return (typeof DB !== 'undefined' && DB && DB.config
      && DB.config.permissoesRoles) || null;
  }

  function metaAtual() {
    return (typeof DB !== 'undefined' && DB && DB.config
      && DB.config.permissoesRolesMeta) || {};
  }

  function formatarMeta(meta) {
    if (!meta || !meta.por) return 'padrão do sistema';
    const quando = meta.em ? new Date(meta.em).toLocaleString('pt-BR') : '';
    return `alterado por ${meta.por}${quando ? ` em ${quando}` : ''}`;
  }

  function renderPermissoesAdmin() {
    const box = document.getElementById('permissoes-matriz');
    const catalogo = window.PERMISSOES_ROLES;
    if (!box || !catalogo) return;
    if (sujo) return; // não apagar edição em andamento num sync
    const config = configAtual();
    const meta = metaAtual();
    const roles = catalogo.ROLES_EDITAVEIS;

    const cabecalho = roles.map(role => {
      const efetivo = catalogo.matrizEfetiva(role, config);
      const difere = catalogo.MODULOS.some(m => efetivo[m.id] !== (m.padrao[role] === true));
      return `<th style="text-align:center;min-width:104px">
        <div>${esc(catalogo.ROTULOS_ROLES[role])}</div>
        <div style="font-size:10px;font-weight:400;color:var(--ux-muted)">${difere ? 'fora do padrão' : 'no padrão'} · ${esc(formatarMeta(meta[role]))}</div>
        <button type="button" class="btn btn-secondary btn-sm" style="margin-top:4px"
          onclick="permissoesResetRole('${role}')">Reset</button>
      </th>`;
    }).join('');

    const linhas = catalogo.MODULOS.map(modulo => {
      const celulas = roles.map(role => {
        const efetivo = catalogo.moduloEfetivo(role, modulo.id, { config });
        const padrao = modulo.padrao[role] === true;
        const difere = efetivo !== padrao;
        return `<td style="text-align:center;${difere ? 'background:rgba(242,107,29,.12)' : ''}">
          <input type="checkbox" class="perm-matriz-chk" data-role="${role}" data-modulo="${modulo.id}"
            ${efetivo ? 'checked' : ''} onchange="permissoesMatrizMudou(this)"
            aria-label="${esc(modulo.label)} para ${esc(catalogo.ROTULOS_ROLES[role])}"
            style="width:20px;height:20px;cursor:pointer">
          ${difere ? '<div style="font-size:10px;color:var(--ux-muted)">≠ padrão</div>' : ''}
        </td>`;
      }).join('');
      const aviso = modulo.sensivel
        ? `<div style="font-size:11px;color:#d97706">⚠️ sensível: ${esc(modulo.sensivel)}</div>`
        : '';
      const extra = modulo.id === 'aprovacoes'
        ? '<div style="font-size:11px;color:var(--ux-muted)">Decidir exige também o módulo do tipo. Correção de medição continua só do administrador.</div>'
        : modulo.id === 'bot_whatsapp'
          ? '<div style="font-size:11px;color:var(--ux-muted)">Escrita geral pelo bot. Encarregado desligado mantém pedir cadastro de trabalhador e enviar foto da obra, como hoje.</div>'
          : '';
      return `<tr><td><b>${esc(modulo.label)}</b>${aviso}${extra}</td>${celulas}</tr>`;
    }).join('');

    box.innerHTML = `
      <p style="font-size:12px;color:var(--ux-muted);line-height:1.6">
        Liga/desliga de <b>acesso ao módulo inteiro</b> (menu + escrita), não é CRUD separado.
        Nesta fase a <b>leitura total do membro continua</b>: desligar tira o menu e a escrita,
        não a leitura dos dados da empresa. Administrador não é editável (sem risco de
        trancar a empresa para fora), assim como plano, limites, usuários/cargos e esta matriz.
        No RH, os módulos marcados <b>por usuário</b> continuam vencendo esta matriz
        (exceto o Bot WhatsApp, que só existe aqui).
      </p>
      <div id="permissoes-aviso" style="display:none;font-size:12px;line-height:1.6;margin:10px 0;padding:10px 12px;border-radius:8px;background:rgba(217,119,6,.12);border:1px solid rgba(217,119,6,.4)"></div>
      <div style="overflow-x:auto">
        <table style="width:100%">
          <thead><tr><th>Módulo</th>${cabecalho}</tr></thead>
          <tbody>${linhas}</tbody>
        </table>
      </div>
      <div style="font-size:11px;color:var(--ux-muted);margin-top:8px">
        Matriz geral: ${esc(formatarMeta(meta.geral))}. Célula destacada = diferente do padrão do cargo.
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
        <button type="button" class="btn btn-primary" onclick="permissoesSalvar()">Salvar permissões</button>
        <button type="button" class="btn btn-secondary" onclick="permissoesResetTotal()">Reset total (voltar ao padrão)</button>
      </div>`;
  }
  window.renderPermissoesAdmin = renderPermissoesAdmin;

  window.permissoesMatrizMudou = function (chk) {
    sujo = true;
    const catalogo = window.PERMISSOES_ROLES;
    const modulo = catalogo && catalogo.MODULO_POR_ID[chk.dataset.modulo];
    const aviso = document.getElementById('permissoes-aviso');
    if (!aviso || !modulo) return;
    if (chk.checked && modulo.sensivel) {
      aviso.style.display = 'block';
      aviso.textContent = `⚠️ Você está liberando ${modulo.label} para `
        + `${catalogo.ROTULOS_ROLES[chk.dataset.role]}: isso expõe ${modulo.sensivel} `
        + 'para esse cargo (menu, escrita e, em Compras, os dados comerciais). '
        + 'A leitura total do membro já existe nesta fase; o que muda é o acesso ao módulo.';
    } else if (!chk.checked) {
      aviso.style.display = 'none';
    }
  };

  async function chamarEndpoint(payload) {
    if (typeof cargoApiRequest !== 'function') {
      throw new Error('API de cargos indisponível nesta tela.');
    }
    return cargoApiRequest({ ...payload, tenantId: tenantIdAtual() });
  }

  window.permissoesSalvar = async function () {
    const catalogo = window.PERMISSOES_ROLES;
    if (!catalogo) return;
    const config = configAtual();
    const porRole = {};
    document.querySelectorAll('.perm-matriz-chk').forEach(chk => {
      const role = chk.dataset.role;
      const modulo = chk.dataset.modulo;
      const atual = catalogo.moduloEfetivo(role, modulo, { config });
      if (chk.checked !== atual) {
        porRole[role] = porRole[role] || {};
        porRole[role][modulo] = chk.checked;
      }
    });
    const roles = Object.keys(porRole);
    if (!roles.length) {
      if (typeof toast === 'function') toast('Nenhuma alteração de permissão para salvar.');
      sujo = false;
      return;
    }
    try {
      for (const role of roles) {
        await chamarEndpoint({ acao: 'permissoes_definir', role, modulos: porRole[role] });
      }
      sujo = false;
      if (typeof toast === 'function') {
        toast('Permissões salvas. Valem na hora para menu, escrita, aprovações e bot.');
      }
      renderPermissoesAdmin();
    } catch (e) {
      if (typeof toast === 'function') toast('Erro ao salvar permissões: ' + (e.message || e), 'error');
    }
  };

  async function confirmar(texto) {
    if (typeof confirmarAcao === 'function') {
      return confirmarAcao({ titulo: 'Permissões por cargo', mensagem: texto, rotuloConfirmar: 'Resetar', destrutivo: true });
    }
    return window.confirm(texto);
  }

  window.permissoesResetRole = async function (role) {
    const catalogo = window.PERMISSOES_ROLES;
    const rotulo = catalogo ? catalogo.ROTULOS_ROLES[role] : role;
    if (!await confirmar(`Voltar as permissões de ${rotulo} ao padrão do sistema?`)) return;
    try {
      await chamarEndpoint({ acao: 'permissoes_reset', role });
      sujo = false;
      if (typeof toast === 'function') toast(`Permissões de ${rotulo} voltaram ao padrão.`);
      renderPermissoesAdmin();
    } catch (e) {
      if (typeof toast === 'function') toast('Erro no reset: ' + (e.message || e), 'error');
    }
  };

  window.permissoesResetTotal = async function () {
    if (!await confirmar('Voltar TODAS as permissões ao padrão do sistema?')) return;
    try {
      await chamarEndpoint({ acao: 'permissoes_reset' });
      sujo = false;
      if (typeof toast === 'function') toast('Permissões voltaram ao padrão do sistema.');
      renderPermissoesAdmin();
    } catch (e) {
      if (typeof toast === 'function') toast('Erro no reset: ' + (e.message || e), 'error');
    }
  };

  window.addEventListener('firebaseSync', () => {
    if (document.getElementById('permissoes-matriz')) renderPermissoesAdmin();
  });
})();
