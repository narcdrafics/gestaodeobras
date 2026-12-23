// Comandos de consulta do bot WhatsApp: MENU, TAREFA (listar) e a
// exibição do nome da obra no ponto.
//
// Defeitos de 16/12/2026 (vídeo do Tony): MENU caía na saudação/resumo e
// não mostrava as opções; "Tarefa" sozinho caía na criação com título
// vazio (confirmação "O que: —"); a consulta de ponto imprimia o código
// interno da obra (OB001) em vez do nome.
//
// Módulo puro (sem Firebase): o index.js roteia e busca os dados; aqui
// ficam a detecção do comando e a montagem das mensagens.

const { formatarTextoTarefa } = require('./texto-tarefa');
const { moduloEfetivo } = require('../permissoes');

function normCmd(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function papelDoUsuario(user = {}) {
  const papel = String(user?.papelRole || user?.role || '').toLowerCase();
  return papel === 'mestre' ? 'encarregado' : papel;
}

/**
 * Comando de consulta digitado sozinho (case/acento-insensível):
 * - 'menu': MENU / ajuda / opções / comandos;
 * - 'listar_tarefas': TAREFA(S) sozinho, lista, listar/ver tarefas,
 *   tarefas abertas — como a saudação anuncia ("TAREFA - listar tarefas").
 * Criação ("tarefa rebocar parede", "criar tarefa...") devolve null e
 * segue o fluxo de criação existente.
 */
function detectarComandoConsulta(texto) {
  const t = normCmd(texto);
  if (!t) return null;
  if (/^(menu|ajuda|opcoes|comandos)$/.test(t)) return 'menu';
  if (/^(tarefa|tarefas|lista)$/.test(t)) return 'listar_tarefas';
  if (/^(listar|ver|mostrar)(\s+as)?\s+tarefas?(\s+abertas)?$/.test(t)) return 'listar_tarefas';
  if (/^tarefas?\s+abertas$/.test(t)) return 'listar_tarefas';
  if (/^quais(\s+sao)?(\s+as)?\s+tarefas?(\s+abertas)?$/.test(t)) return 'listar_tarefas';
  return null;
}

/**
 * Menu de comandos conforme o papel: só promete o que o gate de escrita
 * aceita (admin/super_admin/engenheiro/RH escrevem; encarregado só pede
 * cadastro de trabalhador como aprovação; financeiro é admin direto ou
 * engenheiro/RH via aprovação).
 */
function montarMenuBot(user = {}, configPermissoes = null) {
  const papel = papelDoUsuario(user);
  // Menu só promete o que a matriz permite: escrita geral = bot_whatsapp;
  // financeiro/trabalhador também dependem do módulo do fluxo (com as
  // exceções históricas do encarregado e do engenheiro/RH solicitantes).
  const escreve = moduloEfetivo(papel, 'bot_whatsapp', { config: configPermissoes });
  const financeiro = escreve && (['admin', 'super_admin', 'engenheiro', 'rh'].includes(papel)
    || moduloEfetivo(papel, 'financeiro', { config: configPermissoes }));
  const cadastraTrabalhador = papel === 'encarregado'
    || (escreve && (['admin', 'super_admin', 'engenheiro', 'rh'].includes(papel)
      || moduloEfetivo(papel, 'trabalhadores', { config: configPermissoes })));

  // Formato pensado para o celular (pedido do Tony, 16/12/2026): um
  // comando por bloco curto, exemplo em linha própria — nada de linha
  // gigante quebrando no meio da tela.
  const linhas = [
    '📋 *Menu do ObraReal*',
    '',
    '🔍 *Consultar*',
    '*TAREFA* — tarefas abertas',
    '*PONTO* — presença de hoje',
    '*OI* — resumo do dia',
    '*MENU* — estas opções'
  ];

  if (escreve || cadastraTrabalhador) {
    linhas.push('', '✏️ *Lançar*');
    if (escreve) {
      linhas.push(
        '*TAREFA* obra X - descrição',
        '_Ex.: TAREFA Timbumba - rebocar parede_',
        '',
        '*CONCLUIR* número - encerrar tarefa da lista',
        '_Ex.: CONCLUIR 1_',
        '',
        '*PONTO* obra X - nome Presente',
        '_Ex.: PONTO Timbumba - Valdenir Presente_',
        ''
      );
    }
    if (cadastraTrabalhador) {
      linhas.push(
        '📸 *FOTO* — foto com a obra na legenda',
        '_Ex.: foto + "reboco pronto na Timbumba"_',
        'Eu mostro os destinos: tarefa, nova ou galeria',
        'Responda só o número do destino',
        '',
        '*TRABALHADOR* nome como função na obra X',
        '_Ex.: TRABALHADOR João como pedreiro na obra Timbumba_',
        ''
      );
    }
    if (financeiro) {
      linhas.push(
        '*ADIANTAMENTO* ao nome de R$ valor obra X',
        '_Ex.: ADIANTAMENTO ao Edmilson de R$ 600 obra Timbumba_',
        ''
      );
    }
    linhas.push(
      'Depois de lançar, responda:',
      '✅ *CONFIRMAR* · ✏️ *EDITAR* · ❌ *CANCELAR*'
    );
  }

  return linhas.join('\n');
}

/**
 * Nome de exibição da obra a partir da referência gravada no registro
 * (código interno, id ou o próprio nome). Sem correspondência, devolve
 * a referência como está — nunca inventa nome.
 */
function nomeObraDeRegistro(ref, obras) {
  const alvo = String(ref || '').trim();
  if (!alvo) return '';
  const lista = Array.isArray(obras) ? obras : Object.values(obras || {});
  const obra = lista.find(o => o && (
    String(o.cod || '') === alvo ||
    String(o._id || '') === alvo ||
    normCmd(o.nome) === normCmd(alvo)
  ));
  return obra ? String(obra.nome || alvo).trim() : alvo;
}

function formatarPrazo(prazo) {
  const p = String(prazo || '').trim();
  const m = p.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}` : '';
}

const LIMITE_LISTA_TAREFAS = 15;

/** Lista de tarefas abertas com nome da obra (nunca só o código). */
function montarListaTarefas(tarefas, obras) {
  const lista = (Array.isArray(tarefas) ? tarefas : Object.values(tarefas || {}))
    .filter(t => t && normCmd(t.status) !== 'concluida' && String(t.desc || t.titulo || '').trim());
  if (lista.length === 0) {
    return '📋 Nenhuma tarefa aberta.\n\nPara criar:\n*TAREFA* obra - descrição\n_Ex.: TAREFA Timbumba - rebocar parede_';
  }
  const ordenadas = [...lista].sort((a, b) =>
    String(a.prazo || '9999').localeCompare(String(b.prazo || '9999')));
  const exibidas = ordenadas.slice(0, LIMITE_LISTA_TAREFAS);
  const linhas = exibidas.map((t, i) => {
    const nomeObra = nomeObraDeRegistro(t.obra, obras);
    const detalhes = [
      nomeObra,
      String(t.etapa || '').trim(),
      formatarPrazo(t.prazo) ? `prazo ${formatarPrazo(t.prazo)}` : '',
      String(t.prior || '').trim() ? `prioridade ${String(t.prior).trim()}` : ''
    ].filter(Boolean).join(' · ');
    return `${i + 1}) ${formatarTextoTarefa(t.desc || t.titulo)}${detalhes ? ` (${detalhes})` : ''}`;
  });
  const resto = ordenadas.length - exibidas.length;
  return `📋 *Tarefas abertas (${ordenadas.length})*\n${linhas.join('\n')}` +
    (resto > 0 ? `\n…e mais ${resto}. Veja todas no app.` : '');
}

/** Presença do dia com nome da obra (nunca só o código interno). */
function montarPresencaHoje(registros, obras, dataFmt) {
  const lista = Array.isArray(registros) ? registros : Object.values(registros || {});
  if (lista.length === 0) {
    return `📋 Nenhuma presença lançada hoje (${dataFmt}).`;
  }
  const linhas = lista.map(r => {
    const nomeObra = nomeObraDeRegistro(r?.obra, obras);
    return `• ${r?.nome || '—'} — ${r?.presenca || 'Presente'}${nomeObra ? ` (${nomeObra})` : ''}`;
  });
  return `📋 *Presença hoje (${dataFmt})*\n${linhas.join('\n')}`;
}

module.exports = {
  normCmd,
  detectarComandoConsulta,
  montarMenuBot,
  montarListaTarefas,
  montarPresencaHoje,
  nomeObraDeRegistro
};
