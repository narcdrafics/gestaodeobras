/**
 * functions/whatsapp/trabalhador.js
 *
 * Cadastro de trabalhador pelo WhatsApp: detecção local do comando, prévia
 * de confirmação e montagem do registro. Tudo puro (sem Firebase) para
 * poder ser testado sem credenciais; quem lê/grava é o `index.js` (rascunho)
 * e o `fluxo-trabalhador.js` (gravação/solicitação após o CONFIRMAR).
 *
 * Resgate do commit a201c1b (06/12/2026, "intenção de cadastrar trabalhador
 * no bot") + a parte de `functions/index.js` do 0b1cc15 (código gerado sem
 * reaproveitar códigos presentes em presença/financeiro), adaptado à main
 * atual:
 * - O original gravava direto, sem confirmação; agora segue o fluxo
 *   CONFIRMAR/EDITAR/CANCELAR das tarefas — nada é gravado antes do
 *   CONFIRMAR.
 * - O original só aceitava admin/super_admin e recusava os demais; agora
 *   encarregado/engenheiro/RH caem no fluxo de aprovações existente
 *   (`trabalhador_add`), como no painel. Admin continua direto.
 * - O código segue o `nextCod` do painel (maior número + 1) e ainda evita
 *   códigos que só existem em presença/financeiro (0b1cc15): reaproveitar
 *   um código herdaria saldos do cadastro antigo.
 */

const { chaveRemetente } = require('./tarefas');

function norm(str) {
  if (!str) return '';
  return String(str).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/**
 * Reconhece o comando local de cadastro, sem GPT:
 *   "adicionar trabalhador <nome> [como <função>] [na obra <obra>]"
 *   "cadastrar trabalhadora Maria, servente na obra Casa 5"
 *   "TRABALHADOR <nome> ..." (sintaxe que o próprio bot sugere)
 * Devolve null quando a mensagem não é um pedido de cadastro.
 */
function extrairComandoTrabalhador(texto) {
  const txt = String(texto == null ? '' : texto).trim();
  if (!txt) return null;
  if (!/\btrabalhador(?:a)?\b/i.test(txt)) return null;

  const comecaComTrabalhador = /^trabalhador(?:a)?\b/i.test(txt);
  const temVerbo = /\b(adicionar|adiciona|incluir|inclui|cadastrar|cadastra|novo|nova|criar|cria|registrar|registra)\b/i.test(txt);
  if (!comecaComTrabalhador && !temVerbo) return null;

  let resto = txt.replace(/^[\s\S]*?\btrabalhador(?:a)?\b\s*[-:]?\s*/i, '').trim();

  let obraNome = null;
  const mObra = resto.match(/\s*(?:\b(?:na|da|em|para a|pra)\s+)?\bobra\s+(.+)$/i);
  if (mObra) { obraNome = mObra[1].trim(); resto = resto.slice(0, mObra.index).trim(); }

  let funcao = '';
  const mFuncao = resto.match(/\s*\b(?:como|fun[cç][aã]o[:\s])\s+(.+)$/i);
  if (mFuncao) { funcao = mFuncao[1].trim(); resto = resto.slice(0, mFuncao.index).trim(); }

  let nome = resto
    .replace(/^(?:um|uma|o|a|de|chamado|chamada)\s+/i, '')
    .replace(/[,;.]+$/, '')
    .trim();

  // "Maria, servente" → nome Maria, função servente.
  if (!funcao && nome.includes(',')) {
    const partes = nome.split(',').map(p => p.trim()).filter(Boolean);
    if (partes.length > 1) { nome = partes[0]; funcao = partes.slice(1).join(', '); }
  }

  return { nome, funcao, obra_nome: obraNome };
}

/** Papel normalizado do remetente (`mestre` é o alias legado de encarregado). */
function papelDoUsuario(user = {}) {
  const papel = String(user?.papelRole || user?.role || '').toLowerCase();
  return papel === 'mestre' ? 'encarregado' : papel;
}

/**
 * Quem pode cadastrar pelo bot e como:
 * - admin/super_admin: grava direto (como no painel);
 * - encarregado/engenheiro/RH: solicitação de aprovação `trabalhador_add`
 *   (como no painel; o RH ainda precisa do módulo Funcionários, conferido
 *   no perfil pelo fluxo);
 * - qualquer outro papel (comprador, allowlist sem papel, desconhecido):
 *   sem acesso.
 */
function modoCadastroTrabalhador(user = {}) {
  const papel = papelDoUsuario(user);
  if (papel === 'admin' || papel === 'super_admin') return 'direto';
  if (papel === 'encarregado' || papel === 'engenheiro' || papel === 'rh') return 'aprovacao';
  return null;
}

function formatarDiaria(diaria) {
  const valor = Number(diaria) || 0;
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function montarDraftTrabalhador({ trabalhador, obra, user, from, textoOriginal, modo } = {}) {
  return {
    tipo: 'trabalhador',
    nome: String(trabalhador?.nome || '').trim(),
    funcao: String(trabalhador?.funcao || '').trim(),
    diaria: Number(trabalhador?.diaria) || 0,
    obra: obra ? String(obra.cod || obra._id || '') : '',
    obraNome: obra ? String(obra.nome || '').trim() : '',
    modo: modo || modoCadastroTrabalhador(user) || '',
    criadoEm: Date.now(),
    criadoPor: String(user?.nome || user?.email || 'WhatsApp'),
    uid: String(user?.uid || ''),
    telefone: chaveRemetente(from),
    textoOriginal: String(textoOriginal || '')
  };
}

function montarPreviewTrabalhador(draft = {}) {
  const aprovacao = draft.modo === 'aprovacao';
  const linhas = [
    aprovacao ? '👷 *Enviar cadastro para aprovação?*' : '👷 *Confirmar cadastro?*',
    '',
    `📌 *Nome:* ${draft.nome || '—'}`
  ];
  if (draft.funcao) linhas.push(`🔧 *Função:* ${draft.funcao}`);
  if (draft.obraNome || draft.obra) linhas.push(`🏗️ *Obra:* ${draft.obraNome || draft.obra}`);
  if (Number(draft.diaria) > 0) linhas.push(`💵 *Diária:* ${formatarDiaria(draft.diaria)}`);
  linhas.push(
    '',
    aprovacao
      ? 'Nada foi cadastrado ainda: um administrador decide no painel.'
      : 'Nada foi salvo ainda.',
    '',
    aprovacao ? '✅ Responda *CONFIRMAR* para enviar' : '✅ Responda *CONFIRMAR* para salvar',
    '✏️ *EDITAR <nome> [como <função>]* para ajustar',
    '❌ *CANCELAR* para descartar'
  );
  return linhas.join('\n');
}

/** EDITAR <nome> [como <função>] — mantém obra/diária do rascunho. */
function atualizarDraftTrabalhador(draft, texto) {
  const limpo = String(texto == null ? '' : texto).trim();
  if (!limpo) return null;

  let resto = limpo;
  let funcao = '';
  const mFuncao = resto.match(/\s*\b(?:como|fun[cç][aã]o[:\s])\s+(.+)$/i);
  if (mFuncao) { funcao = mFuncao[1].trim(); resto = resto.slice(0, mFuncao.index).trim(); }

  let nome = resto.replace(/[,;.]+$/, '').trim();
  if (!funcao && nome.includes(',')) {
    const partes = nome.split(',').map(p => p.trim()).filter(Boolean);
    if (partes.length > 1) { nome = partes[0]; funcao = partes.slice(1).join(', '); }
  }
  if (!nome) return null;

  return { ...draft, nome, funcao: funcao || draft?.funcao || '' };
}

/**
 * Próximo código TR sem colisão: maior número já usado + 1 (o `nextCod` do
 * painel), considerando também códigos que só aparecem em presença/
 * financeiro (`codigosUsados`, parte do 0b1cc15) — reaproveitar um código
 * excluído herdaria presença/pagamento do cadastro antigo.
 */
function proximoCodigoTrabalhador(trabalhadores, codigosUsados = []) {
  const lista = Array.isArray(trabalhadores)
    ? trabalhadores
    : Object.values(trabalhadores || {});
  const numeros = [];
  const coletar = (cod) => {
    const n = parseInt(String(cod || '').replace(/\D/g, ''), 10);
    if (Number.isFinite(n)) numeros.push(n);
  };
  lista.forEach(t => coletar(t?.cod));
  (codigosUsados || []).forEach(c => coletar(typeof c === 'string' ? c : (c?.trab || c?.cod)));
  return `TR${String(Math.max(0, ...numeros) + 1).padStart(3, '0')}`;
}

/** Registro igual ao que o painel grava (`saveTrabalhador`), + origem. */
function montarTrabalhadorSalvo(draft, { user, hoje, cod } = {}) {
  return {
    cod,
    nome: String(draft?.nome || '').trim(),
    cpf: '',
    funcao: String(draft?.funcao || '').trim(),
    vinculo: 'Informal',
    equipe: '',
    obras: draft?.obra ? String(draft.obra) : '',
    diaria: Number(draft?.diaria) || 0,
    pgto: '',
    pixtipo: '',
    pixkey: '',
    contato: '',
    status: 'Ativo',
    admissao: hoje || '',
    endereco: '',
    cidade: '',
    foto: null,
    origem: 'WhatsApp',
    criadoPor: String(user?.nome || user?.email || 'WhatsApp')
  };
}

function montarMensagemTrabalhadorSalvo(trabalhador, obraNome) {
  return (
    `👷 *Trabalhador cadastrado!*\n\n` +
    `📌 *${trabalhador?.nome || '—'}*\n` +
    `🆔 ${trabalhador?.cod || '—'}` +
    (trabalhador?.funcao ? `\n🔧 ${trabalhador.funcao}` : '') +
    (obraNome ? `\n🏗️ Obra: ${obraNome}` : '') +
    `\n\nJá está no painel! ✅`
  );
}

function montarMensagemSolicitacaoTrabalhador(trabalhador, obraNome) {
  return (
    `📨 *Solicitação enviada para aprovação!*\n\n` +
    `📌 *${trabalhador?.nome || '—'}* (${trabalhador?.cod || '—'})` +
    (trabalhador?.funcao ? `\n🔧 ${trabalhador.funcao}` : '') +
    (obraNome ? `\n🏗️ Obra: ${obraNome}` : '') +
    `\n\nUm administrador decide no painel; o cadastro só entra depois da aprovação.`
  );
}

module.exports = {
  extrairComandoTrabalhador,
  papelDoUsuario,
  modoCadastroTrabalhador,
  montarDraftTrabalhador,
  montarPreviewTrabalhador,
  atualizarDraftTrabalhador,
  proximoCodigoTrabalhador,
  montarTrabalhadorSalvo,
  montarMensagemTrabalhadorSalvo,
  montarMensagemSolicitacaoTrabalhador,
  norm
};
