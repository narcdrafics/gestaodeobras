/**
 * public/js/whatsapp_admin.js
 *
 * Cadastro self-service dos números de WhatsApp e teste de recebimento.
 * O navegador não grava `config.telefonesPermitidos` diretamente: chama
 * /api/admin/cargo (mesma rota autenticada dos cargos), onde o servidor
 * confirma o papel de admin e grava com Admin SDK.
 */
(function () {
  'use strict';

  var API_URL = '/api/admin/cargo';
  var MAX_TELEFONES = 20;
  var WA_NUMEROS = [];
  var WA_DIRTY = false;
  var WA_ULTIMO_RESULTADO = null;

  function esc(valor) {
    if (typeof window.escHtml === 'function') return window.escHtml(String(valor == null ? '' : valor));
    return String(valor == null ? '' : valor);
  }

  function notificar(mensagem, tipo) {
    if (typeof window.toast === 'function') {
      window.toast(mensagem, tipo || 'success');
      return;
    }
    if (tipo === 'error') console.warn(mensagem);
    else console.log(mensagem);
  }

  /** DDD + número (10 ou 11 dígitos), sem o código do país. */
  function normalizar(valor) {
    var digitos = String(valor == null ? '' : valor).replace(/\D/g, '');
    if (digitos.length > 11 && digitos.indexOf('55') === 0) digitos = digitos.slice(2);
    return digitos.length >= 10 && digitos.length <= 11 ? digitos : '';
  }

  function listaDoDB() {
    var bruto = (typeof DB !== 'undefined' && DB && DB.config && DB.config.telefonesPermitidos) || [];
    var itens = Array.isArray(bruto) ? bruto : [bruto];
    var numeros = [];
    itens.forEach(function (item) {
      if (item == null) return;
      String(item).split(/[,;\n]+/).forEach(function (parte) {
        var numero = normalizar(parte);
        if (numero && numeros.indexOf(numero) === -1) numeros.push(numero);
      });
    });
    return numeros;
  }

  function formatar(numero) {
    var d = String(numero || '').replace(/\D/g, '');
    if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7);
    if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
    return d;
  }

  function dataHora(ms) {
    var numero = Number(ms);
    if (!numero) return '';
    try {
      return new Date(numero).toLocaleString('pt-BR');
    } catch (e) {
      return '';
    }
  }

  async function chamarApi(acao, payload) {
    var user = firebase.auth().currentUser;
    if (!user) throw new Error('Sessão expirada. Entre novamente.');
    var token = await user.getIdToken();
    var resposta = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + token
      },
      body: JSON.stringify(Object.assign({ acao: acao }, payload || {}))
    });
    var dados = await resposta.json().catch(function () { return {}; });
    if (!resposta.ok || dados.ok === false) {
      var erro = new Error(dados.mensagem || dados.erro || ('Falha na operação (' + resposta.status + ').'));
      erro.dados = dados;
      throw erro;
    }
    return dados;
  }

  function renderLista() {
    var lista = document.getElementById('wa-numeros-lista');
    if (lista) {
      if (!WA_NUMEROS.length) {
        lista.innerHTML = '<span style="font-size:12px;color:var(--text3)">Nenhum número cadastrado ainda.</span>';
      } else {
        lista.innerHTML = WA_NUMEROS.map(function (numero, indice) {
          var rotulo = formatar(numero);
          return '<span class="badge badge-gray" style="display:inline-flex;align-items:center;gap:8px;padding:6px 10px;font-size:12px;">' +
            esc(rotulo) +
            '<button type="button" onclick="whatsappRemoverNumero(' + indice + ')" title="Remover" ' +
            'aria-label="Remover ' + esc(rotulo) + '" ' +
            'style="background:none;border:none;color:inherit;cursor:pointer;font-size:15px;line-height:1;padding:0;">&times;</button>' +
            '</span>';
        }).join('');
      }
    }

    var aviso = document.getElementById('wa-numeros-aviso');
    if (aviso) {
      if (WA_DIRTY) {
        aviso.textContent = 'Há alterações não salvas. Clique em "Salvar números".';
        aviso.style.color = 'var(--accent)';
      } else if (WA_NUMEROS.length) {
        aviso.textContent = WA_NUMEROS.length + ' de ' + MAX_TELEFONES + ' números cadastrados.';
        aviso.style.color = 'var(--text3)';
      } else {
        aviso.textContent = '';
      }
    }
  }

  function renderAviso() {
    var aviso = document.getElementById('wa-trial-aviso');
    if (!aviso) return;

    var plano = (typeof DB !== 'undefined' && DB && DB.plano) || '';
    if (plano === 'free_trial') {
      var expiracao = Number(typeof DB !== 'undefined' && DB && DB.trialExpiracao);
      var dias = expiracao > 0 ? Math.max(0, Math.ceil((expiracao - Date.now()) / 86400000)) : null;
      var vencido = expiracao > 0 && Date.now() >= expiracao;
      aviso.style.display = 'block';
      if (vencido) {
        aviso.innerHTML = '<b>Teste encerrado:</b> a automação está suspensa. ' +
          'Faça upgrade para o Pro para voltar a usar o bot e o cadastro de números.';
      } else {
        aviso.innerHTML = '<b>Teste grátis:</b> a automação funciona' +
          (dias == null ? ' durante o período de teste' : ' por mais ' + dias + ' dia(s)') +
          '. Ao terminar, ela é suspensa automaticamente até o upgrade para o Pro.';
      }
      return;
    }

    if (plano === 'start' || plano === 'start_anual') {
      aviso.style.display = 'block';
      aviso.innerHTML = '<b>Plano Start:</b> a automação no WhatsApp é exclusiva dos planos Pro e superiores.';
      return;
    }

    aviso.style.display = 'none';
    aviso.innerHTML = '';
  }


  // ---- Ativação obrigatória do admin no bot ----
  // Número cadastrado não basta: o vínculo só vale depois que o dono envia
  // ATIVAR <codigo> ao bot pelo próprio WhatsApp. O status vem do servidor;
  // o código em claro só vive nesta variável/DOM, nunca em storage ou log.
  var WA_ATIVACAO = null;
  var WA_ATIVACAO_EM = 0;
  var WA_ATIVACAO_PROMISE = null;
  var WA_CODIGO_ATUAL = null;

  function sessaoRole() {
    try {
      return JSON.parse(sessionStorage.getItem('gestaoUser') || '{}').role || '';
    } catch (e) {
      return '';
    }
  }

  function linkBotComando(comando) {
    var numero = String(window.APP_WHATSAPP_BOT || '').replace(/\D/g, '');
    if (!numero) return '';
    return 'https://wa.me/' + numero + '?text=' + encodeURIComponent(comando || 'OI');
  }

  function renderCodigoAtivacao() {
    var alvo = document.getElementById('wa-ativacao-codigo');
    if (!alvo) return;
    if (!WA_CODIGO_ATUAL || !WA_CODIGO_ATUAL.codigo) {
      alvo.hidden = true;
      alvo.innerHTML = '';
      return;
    }
    var comando = 'ATIVAR ' + WA_CODIGO_ATUAL.codigo;
    var link = linkBotComando(comando);
    alvo.hidden = false;
    alvo.innerHTML =
      '<b>Ative este número no bot</b>' +
      '<p>Envie o comando abaixo pelo WhatsApp de <b>' + esc(WA_CODIGO_ATUAL.email) + '</b>' +
      (WA_CODIGO_ATUAL.expiraEm ? ' até <b>' + esc(dataHora(WA_CODIGO_ATUAL.expiraEm)) + '</b>' : '') +
      '. Só esse número ativa o vínculo; a mensagem também abre a janela de avisos.</p>' +
      '<span class="wa-codigo-comando">' + esc(comando) + '</span>' +
      '<div class="wa-ativacao-acoes">' +
      (link
        ? '<a class="btn btn-primary" href="' + esc(link) + '" target="_blank" rel="noopener">' +
          '<span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">chat</span>' +
          'Abrir WhatsApp e enviar</a>'
        : '') +
      '<button class="btn btn-secondary" type="button" onclick="whatsappVerificarAtivacao()">' +
      '<span class="material-symbols-outlined md-16" style="vertical-align:middle;margin-right:4px;">sync</span>' +
      'Já enviei — verificar</button>' +
      '</div>';
  }

  function mostrarCodigoAtivacao(email, ativacao) {
    if (ativacao && ativacao.codigo) {
      WA_CODIGO_ATUAL = {
        email: email,
        codigo: ativacao.codigo,
        expiraEm: ativacao.expiraEm || null
      };
    } else if (ativacao && ativacao.status === 'verificado') {
      WA_CODIGO_ATUAL = null;
    }
    renderCodigoAtivacao();
  }

  function rotuloPendencia(admin) {
    if (admin.statusAtivacao === 'sem_numero') return 'sem WhatsApp cadastrado';
    if (admin.codigoExpirado) return 'código expirado — gere outro';
    return 'aguardando ATIVAR no bot';
  }

  function renderAtivacaoAdmin() {
    var alvo = document.getElementById('wa-ativacao-admin');
    if (!alvo) return;
    if (!WA_ATIVACAO || WA_ATIVACAO.automacaoLiberada === false) {
      alvo.hidden = true;
      alvo.innerHTML = '';
      return;
    }
    var pendencias = Array.isArray(WA_ATIVACAO.pendencias) ? WA_ATIVACAO.pendencias : [];
    alvo.hidden = false;
    if (!pendencias.length) {
      alvo.className = 'wa-ativacao-panel is-completo';
      alvo.innerHTML = '<h3>✅ WhatsApp do administrador ativado</h3>' +
        '<p>Todos os administradores estão verificados no bot e recebem os avisos.</p>';
      return;
    }
    alvo.className = 'wa-ativacao-panel';
    alvo.innerHTML =
      '<h3>⚠️ Ativação do WhatsApp pendente</h3>' +
      '<p>Administrador sem ativação não recebe lembrete nem avisos do bot. ' +
      'Vincule o número e envie o código <b>ATIVAR</b> pelo próprio WhatsApp.</p>' +
      '<div class="wa-ativacao-lista">' + pendencias.map(function (admin) {
        var quem = esc(admin.nome ? admin.nome + ' (' + admin.email + ')' : admin.email);
        var detalhe = esc(rotuloPendencia(admin)) +
          (admin.formatado ? ' · ' + esc(admin.formatado) : '');
        var acao = admin.statusAtivacao === 'sem_numero'
          ? '<button class="btn btn-primary btn-sm" type="button" data-email="' + esc(admin.email) +
            '" onclick="whatsappPrepararVinculo(this.dataset.email)">Vincular número</button>'
          : '<button class="btn btn-primary btn-sm" type="button" data-email="' + esc(admin.email) +
            '" onclick="whatsappGerarCodigoAtivacao(this.dataset.email)">Gerar código</button>';
        return '<div class="wa-ativacao-item"><span class="wa-ativacao-quem"><b>' + quem +
          '</b><small>' + detalhe + '</small></span>' + acao + '</div>';
      }).join('') + '</div>';
  }

  function renderBannerAtivacao() {
    var alvo = document.getElementById('dash-whatsapp-ativacao');
    if (!alvo) return;
    var role = sessaoRole();
    if (role !== 'admin' && role !== 'super_admin') {
      alvo.hidden = true;
      alvo.innerHTML = '';
      return;
    }
    var pendencias = WA_ATIVACAO && WA_ATIVACAO.automacaoLiberada !== false
      ? (Array.isArray(WA_ATIVACAO.pendencias) ? WA_ATIVACAO.pendencias : [])
      : [];
    if (!pendencias.length) {
      alvo.hidden = true;
      alvo.innerHTML = '';
      return;
    }
    var nomes = pendencias.slice(0, 3).map(function (a) {
      return a.nome || a.email;
    }).join(', ');
    if (pendencias.length > 3) nomes += ' e mais ' + (pendencias.length - 3);
    alvo.hidden = false;
    alvo.innerHTML =
      '<span class="wa-ativacao-icone"><span class="material-symbols-outlined">chat</span></span>' +
      '<span class="wa-ativacao-texto"><strong>Implantação incompleta: ative o WhatsApp do administrador</strong>' +
      '<p>' + esc(nomes) + ' ainda não ativou o bot e não recebe lembrete nem avisos. ' +
      'A pendência fica aqui até a ativação ser concluída.</p></span>' +
      '<button class="btn btn-primary" type="button" onclick="showPage(\'admin\')">Ativar agora</button>';
  }

  function renderAtivacao() {
    renderAtivacaoAdmin();
    renderBannerAtivacao();
    renderCodigoAtivacao();
  }

  async function carregarAtivacao(forcar) {
    var role = sessaoRole();
    if (role !== 'admin' && role !== 'super_admin') return null;
    if (!forcar && WA_ATIVACAO_EM && Date.now() - WA_ATIVACAO_EM < 30000) {
      renderAtivacao();
      return WA_ATIVACAO;
    }
    if (WA_ATIVACAO_PROMISE && !forcar) return WA_ATIVACAO_PROMISE;
    WA_ATIVACAO_PROMISE = (async function () {
      try {
        WA_ATIVACAO = await chamarApi('whatsapp_ativacao_status', {});
        WA_ATIVACAO_EM = Date.now();
        window.WA_ATIVACAO_ADMIN = WA_ATIVACAO;
      } catch (err) {
        WA_ATIVACAO = null;
        WA_ATIVACAO_EM = Date.now(); // cacheia a falha: sem loop de fetch/render
        window.WA_ATIVACAO_ADMIN = null;
      } finally {
        WA_ATIVACAO_PROMISE = null;
      }
      renderAtivacao();
      // O checklist do Dashboard depende deste status: re-renderiza uma vez
      // quando ele chega (o cache de 30s impede loop).
      if (document.getElementById('dash-onboarding') &&
          typeof window.renderDashboard === 'function') {
        window.renderDashboard();
      }
      return WA_ATIVACAO;
    })();
    return WA_ATIVACAO_PROMISE;
  }

  window.renderWhatsappAtivacaoBanner = function renderWhatsappAtivacaoBanner() {
    renderBannerAtivacao();
    carregarAtivacao(false);
  };

  window.whatsappPrepararVinculo = function whatsappPrepararVinculo(email) {
    renderUsuariosSelect();
    var sel = document.getElementById('wa-vinc-usuario');
    var input = document.getElementById('wa-vinc-numero');
    if (sel && email) sel.value = email;
    if (input) {
      input.focus();
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  window.whatsappGerarCodigoAtivacao = async function whatsappGerarCodigoAtivacao(email) {
    try {
      var dados = await chamarApi('whatsapp_ativacao_codigo', { email: email });
      mostrarCodigoAtivacao(email, dados.ativacao);
      if (dados.ativacao && dados.ativacao.status === 'verificado') {
        notificar('WhatsApp já ativado para ' + email + '.', 'success');
      } else {
        notificar('Código gerado. Envie ATIVAR pelo WhatsApp do usuário.', 'success');
      }
      await carregarAtivacao(true);
      renderCodigoAtivacao();
    } catch (err) {
      notificar(err && err.message ? err.message : 'Não foi possível gerar o código.', 'error');
    }
  };

  window.whatsappVerificarAtivacao = async function whatsappVerificarAtivacao() {
    var dados = await carregarAtivacao(true);
    await carregarVinculos();
    var pendencias = dados && Array.isArray(dados.pendencias) ? dados.pendencias : [];
    if (dados && dados.completo) {
      WA_CODIGO_ATUAL = null;
      renderCodigoAtivacao();
      notificar('WhatsApp do administrador ativado. ✅', 'success');
    } else {
      notificar(
        pendencias.length
          ? 'Ainda pendente: ' + pendencias.map(function (a) { return a.nome || a.email; }).join(', ') + '.'
          : 'Ainda não confirmamos a ativação. Envie o código pelo WhatsApp e tente de novo.',
        'info'
      );
    }
  };

  // ---- Vínculo número ↔ usuário ----
  var WA_VINCULOS = [];

  function renderUsuariosSelect() {
    var sel = document.getElementById('wa-vinc-usuario');
    if (!sel) return;
    var usuarios = (typeof DB !== 'undefined' && DB && Array.isArray(DB.usuarios)) ? DB.usuarios : [];
    var atual = sel.value;
    var opcoes = usuarios.map(function (u) {
      var email = String(u.email || u.username || '').trim().toLowerCase();
      if (!email) return '';
      return '<option value="' + esc(email) + '">' + esc((u.name || email) + ' · ' + email) + '</option>';
    }).join('');
    sel.innerHTML = opcoes || '<option value="">Nenhum usuário cadastrado</option>';
    if (atual && opcoes.indexOf('value="' + atual + '"') !== -1) sel.value = atual;
  }

  function renderVinculos() {
    var alvo = document.getElementById('wa-vinculos-lista');
    if (!alvo) return;
    if (!WA_VINCULOS.length) {
      alvo.innerHTML = '<span style="font-size:12px;color:var(--text3)">Nenhum número vinculado a usuários.</span>';
      return;
    }
    alvo.innerHTML = WA_VINCULOS.map(function (v) {
      var quem = esc(v.nome ? v.nome + ' (' + v.email + ')' : v.email);
      var verificado = v.statusAtivacao === 'verificado';
      var selo = '<span class="badge ' + (verificado ? 'badge-green' : 'badge-orange') +
        '" style="font-size:10px;">' + (verificado ? 'Ativado' : 'Pendente de ativação') + '</span>';
      var gerar = verificado
        ? ''
        : '<button type="button" class="btn btn-secondary btn-sm" data-email="' + esc(v.email) +
          '" onclick="whatsappGerarCodigoAtivacao(this.dataset.email)">Gerar código</button>';
      return '<span class="badge badge-gray" style="display:inline-flex;align-items:center;gap:8px;padding:6px 10px;font-size:12px;flex-wrap:wrap;">' +
        esc(v.formatado) + ' → ' + quem + ' ' + selo + gerar +
        '<button type="button" data-email="' + esc(v.email) + '" onclick="whatsappVincularNumero(this.dataset.email, \'\')" ' +
        'title="Desvincular" aria-label="Desvincular ' + esc(v.formatado) + '" ' +
        'style="background:none;border:none;color:inherit;cursor:pointer;font-size:15px;line-height:1;padding:0;">&times;</button>' +
        '</span>';
    }).join('');
  }

  async function carregarVinculos() {
    try {
      var dados = await chamarApi('whatsapp_vinculos', {});
      WA_VINCULOS = Array.isArray(dados.vinculos) ? dados.vinculos : [];
    } catch (err) {
      WA_VINCULOS = [];
    }
    renderVinculos();
  }

  window.whatsappVincularNumero = async function whatsappVincularNumero(email, telefone) {
    var sel = document.getElementById('wa-vinc-usuario');
    var input = document.getElementById('wa-vinc-numero');
    var alvoEmail = email || (sel && sel.value) || '';
    var numero = telefone != null ? telefone : ((input && input.value) || '');
    if (!alvoEmail) {
      notificar('Escolha o usuário.', 'error');
      return;
    }
    try {
      // Funil do trial: garante a lista atual antes de vincular, para não
      // disparar "primeiro vínculo" em tenant que já tinha número vinculado.
      if (numero && !WA_VINCULOS.length) await carregarVinculos();
      var vinculoJaExistia = WA_VINCULOS.length > 0;
      var resultadoVinculo = await chamarApi('whatsapp_vincular', { email: alvoEmail, telefone: numero });
      if (numero && typeof window.obrTrackFunil === 'function') {
        var dbAtual = (typeof DB !== 'undefined' && DB) || {};
        window.obrTrackFunil('whatsapp_bot_linked', {
          jaExistia: vinculoJaExistia,
          tenantId: dbAtual.tenantId || dbAtual.slug,
          planoPretendido: dbAtual.planoPretendido,
          trialExpiracao: dbAtual.trialExpiracao
        });
      }
      if (input) input.value = '';
      mostrarCodigoAtivacao(alvoEmail, resultadoVinculo && resultadoVinculo.ativacao);
      if (!numero) {
        WA_CODIGO_ATUAL = null;
        renderCodigoAtivacao();
        notificar('Número desvinculado.', 'success');
      } else if (resultadoVinculo && resultadoVinculo.ativacao &&
                 resultadoVinculo.ativacao.status === 'verificado') {
        notificar('Número vinculado e WhatsApp já ativado. ✅', 'success');
      } else {
        notificar('Número vinculado, mas pendente de ativação: envie o código ATIVAR ao bot.', 'info');
      }
      await carregarAtivacao(true);
      renderCodigoAtivacao();
      await carregarVinculos();
    } catch (err) {
      notificar(err && err.message ? err.message : 'Não foi possível vincular o número.', 'error');
    }
  };

  function renderLinkBot() {
    var link = document.getElementById('wa-link-bot');
    if (!link) return;
    var numero = String(window.APP_WHATSAPP_BOT || '').replace(/\D/g, '');
    if (!numero) {
      link.style.display = 'none';
      return;
    }
    link.style.display = '';
    link.href = 'https://wa.me/' + numero + '?text=' + encodeURIComponent('OI');
  }

  function textoMotivo(resultado) {
    switch (resultado.motivo) {
      case 'numero_nao_cadastrado': return 'Este número ainda não está na lista salva.';
      case 'numero_de_outra_empresa': return 'Este número já está vinculado a outra empresa e não pode ser cadastrado aqui.';
      case 'trial_encerrado': return 'O período de teste terminou. Faça upgrade para o Pro para reativar a automação.';
      case 'plano_sem_automacao': return 'O plano atual não inclui a automação. Disponível a partir do Pro.';
      case 'conta_bloqueada': return 'A conta ou o usuário está bloqueado/somente leitura no momento.';
      default: return '';
    }
  }

  function renderResultado(dados, verificando) {
    var alvo = document.getElementById('wa-teste-resultado');
    if (!alvo) return;
    var resultados = (dados && Array.isArray(dados.resultados)) ? dados.resultados : [];

    if (!resultados.length) {
      alvo.innerHTML = '<div style="font-size:12px;color:var(--text3)">Nenhum número cadastrado para testar. Adicione e salve um número primeiro.</div>';
      return;
    }

    var html = resultados.map(function (r) {
      var pronto = r.pronto === true;
      var recebida = !!r.ultimaMensagemEm;
      var cor = pronto ? 'var(--green, #10b981)' : 'var(--accent, #f59e0b)';
      var titulo = pronto
        ? (recebida ? 'Tudo certo' : 'Cadastro reconhecido')
        : 'Pendente';
      var linhas = [];

      if (r.usuario && r.usuario.nome) {
        linhas.push('Usuário vinculado: <b>' + esc(r.usuario.nome) + '</b>');
      }
      if (recebida) {
        linhas.push('Mensagem recebida em <b>' + esc(dataHora(r.ultimaMensagemEm)) + '</b>' +
          (r.ultimoStatus ? ' (' + esc(r.ultimoStatus) + ')' : ''));
      } else if (pronto) {
        linhas.push(verificando
          ? 'Ainda não recebemos mensagem deste número. Envie <b>OI</b> para o bot e tente novamente.'
          : 'Cadastro validado. Envie <b>OI</b> para o bot e use "Verificar recebimento" para confirmar a chegada.');
      }

      var motivo = textoMotivo(r);
      if (motivo) linhas.push(motivo);

      return '<div style="border:1px solid var(--border);border-left:3px solid ' + cor + ';border-radius:8px;padding:10px 12px;margin-bottom:8px;background:var(--bg2);">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
          '<b style="font-size:13px;">' + esc(r.formatado || formatar(r.numero)) + '</b>' +
          '<span class="badge ' + (pronto ? 'badge-green' : 'badge-orange') + '" style="font-size:10px;">' + esc(titulo) + '</span>' +
        '</div>' +
        (linhas.length ? '<div style="font-size:12px;color:var(--text2);line-height:1.6;margin-top:6px;">' + linhas.join('<br>') + '</div>' : '') +
      '</div>';
    }).join('');

    var planoAviso = '';
    if (dados && dados.automacaoLiberada === false) {
      planoAviso = '<div style="font-size:12px;color:var(--accent);margin-bottom:8px;">' +
        (dados.trialVencido
          ? 'O período de teste terminou. A automação fica suspensa até o upgrade para o Pro.'
          : 'O plano atual não inclui a automação no WhatsApp (Pro ou superior).') +
        '</div>';
    }

    alvo.innerHTML = planoAviso + html;
  }

  window.renderWhatsappAdmin = function renderWhatsappAdmin() {
    var card = document.getElementById('whatsapp-card');
    if (!card) return;

    // Preserva edições não salvas se um sync da nuvem re-renderizar a página.
    if (!WA_DIRTY) WA_NUMEROS = listaDoDB();
    renderLista();
    renderAviso();
    renderDesfoque();
    renderUsuariosSelect();
    carregarVinculos();
    carregarAtivacao(false);
    renderAtivacao();
    renderLinkBot();
    if (WA_ULTIMO_RESULTADO) renderResultado(WA_ULTIMO_RESULTADO, false);
  };

  // Desfoque de rostos nas fotos do bot: ligado por padrão; só o
  // `false` explícito em config desliga. Salvar registra quem e quando.
  function renderDesfoque() {
    var el = document.getElementById('wa-borrar-rostos');
    if (!el) return;
    var cfg = (typeof DB !== 'undefined' && DB && DB.config) || {};
    el.checked = cfg.borrarRostosFotosWhatsApp !== false;
  }

  window.whatsappSalvarDesfoque = function whatsappSalvarDesfoque() {
    var el = document.getElementById('wa-borrar-rostos');
    if (!el || typeof DB === 'undefined' || !DB) return;
    if (!DB.config) DB.config = {};
    DB.config.borrarRostosFotosWhatsApp = !!el.checked;
    var sessao = {};
    try { sessao = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}'); } catch (e) { /* sem sessao */ }
    DB.config.borrarRostosFotosWhatsAppAlteradoPor = sessao.email || sessao.name || '';
    DB.config.borrarRostosFotosWhatsAppAlteradoEm = Date.now();
    if (typeof persistDB === 'function') persistDB();
    notificar(el.checked
      ? 'Desfoque de rostos ligado: fotos do bot serão borradas antes de salvar.'
      : 'Desfoque de rostos desligado por decisão do administrador. Fotos novas serão salvas como enviadas.',
      'success');
  };

  window.whatsappAdicionarNumero = function whatsappAdicionarNumero() {
    var input = document.getElementById('wa-numero-input');
    var numero = normalizar(input && input.value);
    if (!numero) {
      notificar('Informe DDD + número. Ex.: (98) 99999-9999.', 'error');
      return;
    }
    if (WA_NUMEROS.indexOf(numero) !== -1) {
      notificar('Esse número já está na lista.', 'info');
      if (input) input.value = '';
      return;
    }
    if (WA_NUMEROS.length >= MAX_TELEFONES) {
      notificar('Limite de ' + MAX_TELEFONES + ' números por empresa.', 'error');
      return;
    }
    WA_NUMEROS.push(numero);
    WA_DIRTY = true;
    if (input) input.value = '';
    renderLista();
  };

  window.whatsappRemoverNumero = function whatsappRemoverNumero(indice) {
    if (indice < 0 || indice >= WA_NUMEROS.length) return;
    WA_NUMEROS.splice(indice, 1);
    WA_DIRTY = true;
    renderLista();
  };

  window.whatsappSalvarNumeros = async function whatsappSalvarNumeros(opcoes) {
    var silencioso = !!(opcoes && opcoes.silencioso);
    try {
      if (!silencioso) notificar('Salvando números...', 'info');
      var dados = await chamarApi('whatsapp_salvar', { telefones: WA_NUMEROS });
      WA_NUMEROS = (dados.telefones || []).map(function (item) { return item.numero; });
      WA_DIRTY = false;
      if (typeof DB !== 'undefined' && DB) {
        if (!DB.config) DB.config = {};
        DB.config.telefonesPermitidos = WA_NUMEROS.slice();
      }
      renderLista();
      if (!silencioso) notificar('Números de WhatsApp salvos.', 'success');
      return dados;
    } catch (err) {
      if (!silencioso) notificar(err && err.message ? err.message : 'Não foi possível salvar os números.', 'error');
      throw err;
    }
  };

  async function executarTeste(verificando) {
    try {
      if (WA_DIRTY) await window.whatsappSalvarNumeros({ silencioso: true });
      var dados = await chamarApi('whatsapp_testar', {});
      WA_ULTIMO_RESULTADO = dados;
      renderResultado(dados, verificando);
      if (verificando) {
        var recebidas = (dados.resultados || []).filter(function (r) { return r.ultimaMensagemEm; });
        notificar(
          recebidas.length
            ? 'Recebimento confirmado para ' + recebidas.length + ' número(s).'
            : 'Ainda não há mensagem recebida. Envie OI pelo WhatsApp do bot.',
          recebidas.length ? 'success' : 'info'
        );
      }
    } catch (err) {
      notificar(err && err.message ? err.message : 'Não foi possível testar o cadastro.', 'error');
    }
  }

  window.whatsappTestarCadastro = function whatsappTestarCadastro() {
    return executarTeste(false);
  };

  window.whatsappVerificarRecebimento = function whatsappVerificarRecebimento() {
    return executarTeste(true);
  };

  // Se a tela de configurações já estiver montada (ex.: cache/retorno do navegador),
  // renderiza sem depender do próximo renderAdmin.
  document.addEventListener('DOMContentLoaded', function () {
    if (document.getElementById('whatsapp-card')) window.renderWhatsappAdmin();
  });
})();
