/**
 * functions/whatsapp/ativacao.js
 *
 * Ativação obrigatória do vínculo WhatsApp (decisão do Tony, 22/12/2026).
 *
 * Cadastrar um número no app NÃO basta: o vínculo nasce pendente e só vira
 * verificado quando o bot recebe `ATIVAR 123456` DAQUELE número. Essa
 * primeira mensagem também abre a janela de 24h da Meta — sem ela, lembrete
 * e avisos proativos não têm como chegar como texto livre.
 *
 * Estado server-only em `whatsapp_ativacao/<tenant>/<emailKey>` (deny-all
 * nas rules). O código nunca é gravado em claro nem logado: só o hash
 * SHA-256 amarrado a tenant+e-mail+número. Código expira em 30 min, é de
 * uso único, aceita no máximo 5 tentativas e regenerar invalida o anterior
 * (com cooldown de 60s para não resetar tentativas em loop).
 *
 * Admins existentes (vínculo anterior a esta regra): sem registro de
 * ativação, atividade inbound já registrada em `whatsapp_atividade` para
 * aquele número conta como verificação legada — a pessoa já falou com o
 * bot, que é exatamente a evidência que o código produz. Sem atividade,
 * entra pendente e é cobrado igual. Registro pendente explícito sempre
 * vence a atividade: mandar mensagem qualquer (ou código errado) não
 * ativa vínculo novo/trocado.
 */

'use strict';

const crypto = require('crypto');
const {
  normalizarTelefone,
  variantesTelefone,
  chaveTelefone
} = require('../whatsapp_auth');

const VALIDADE_CODIGO_MS = 30 * 60 * 1000;
const MAX_TENTATIVAS = 5;
const COOLDOWN_REGERAR_MS = 60 * 1000;
const RE_COMANDO_ATIVACAO = /^ativar[\s:-]*(\d{6})$/i;

function chaveEmail(email) {
  return String(email || '').trim().toLowerCase().replace(/\./g, ',');
}

function emailDeChave(chave) {
  return String(chave || '').replace(/,/g, '.');
}

function caminhoAtivacao(tenantId, email) {
  return `whatsapp_ativacao/${tenantId}/${chaveEmail(email)}`;
}

/** `ATIVAR 123456` -> '123456'; qualquer outra coisa -> null. */
function detectarComandoAtivacao(texto) {
  const m = String(texto == null ? '' : texto).trim().match(RE_COMANDO_ATIVACAO);
  return m ? m[1] : null;
}

/** O código não pode ir para log nem para a trilha de auditoria. */
function mascararCodigoAtivacao(texto) {
  return String(texto == null ? '' : texto)
    .replace(/(ativar[\s:-]*)\d{6}/gi, '$1******');
}

function hashCodigo({ tenantId, email, numero, codigo }) {
  return crypto.createHash('sha256')
    .update([
      'obrareal-whatsapp-ativacao-v1',
      String(tenantId || ''),
      chaveEmail(email),
      chaveTelefone(numero),
      String(codigo || '')
    ].join(':'))
    .digest('hex');
}

function hashesIguais(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (!ba.length || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function erroAtivacao(status, code, message, extra = {}) {
  const e = new Error(message);
  e.status = status;
  e.code = code;
  Object.assign(e, extra);
  return e;
}

async function lerNo(db, caminho) {
  try {
    const snap = await db.ref(caminho).once('value');
    return snap && typeof snap.val === 'function' ? snap.val() : null;
  } catch (_) {
    return null;
  }
}

/** Atividade inbound mais recente do número (chave canônica + legadas). */
function atividadeDoNumero(atividades, numero) {
  let melhor = null;
  const chaves = [...new Set([chaveTelefone(numero), ...variantesTelefone(numero)].filter(Boolean))];
  for (const chave of chaves) {
    const valor = atividades && atividades[chave];
    if (valor && (!melhor || Number(valor.ultimaMensagemEm || 0) > Number(melhor.ultimaMensagemEm || 0))) {
      melhor = valor;
    }
  }
  return melhor;
}

/**
 * Status de um vínculo a partir das peças já lidas.
 * -> { status: 'verificado'|'pendente'|'sem_numero', origem, ... }
 */
function statusVinculo({ registro, atividade, numero, agora = Date.now() } = {}) {
  const chave = chaveTelefone(numero);
  if (!chave) return { status: 'sem_numero', origem: 'sem_numero' };

  const mesmoNumero = registro && chaveTelefone(registro.numero) === chave;
  if (mesmoNumero && registro.status === 'verificado') {
    return {
      status: 'verificado',
      origem: registro.origemVerificacao || 'codigo',
      verificadoEm: Number(registro.verificadoEm || 0) || null
    };
  }
  if (mesmoNumero && registro.status === 'pendente') {
    const expiraEm = Number(registro.expiraEm || 0) || null;
    return {
      status: 'pendente',
      origem: 'codigo',
      codigoExpiraEm: expiraEm,
      codigoExpirado: !registro.codigoHash || !expiraEm || agora > expiraEm,
      tentativas: Number(registro.tentativas || 0)
    };
  }
  // Sem registro (vínculo legado): já ter falado com o bot é a evidência.
  const ultima = Number(atividade && atividade.ultimaMensagemEm || 0);
  if (ultima > 0) {
    return { status: 'verificado', origem: 'atividade_legada', ultimaMensagemEm: ultima };
  }
  return { status: 'pendente', origem: registro ? 'numero_trocado' : 'sem_interacao' };
}

/** Lê ativação + atividade do tenant uma vez, para filtrar destinatários. */
async function carregarEstadosAtivacao(db, tenantId) {
  const [ativacoes, atividades] = await Promise.all([
    lerNo(db, `whatsapp_ativacao/${tenantId}`),
    lerNo(db, `whatsapp_atividade/${tenantId}`)
  ]);
  return {
    ativacoes: ativacoes && typeof ativacoes === 'object' ? ativacoes : {},
    atividades: atividades && typeof atividades === 'object' ? atividades : {}
  };
}

function vinculoVerificado(estados, email, numero, agora = Date.now()) {
  const registro = estados && estados.ativacoes
    ? estados.ativacoes[chaveEmail(email)]
    : null;
  const atividade = atividadeDoNumero(estados && estados.atividades, numero);
  return statusVinculo({ registro, atividade, numero, agora }).status === 'verificado';
}

/**
 * Número solto (ex.: tenant.adminPhone, sem usuário): pendente explícito
 * bloqueia; registro verificado ou atividade legada libera; sem nenhuma
 * evidência, não é destinatário ativo.
 */
function numeroVerificado(estados, numero) {
  const chave = chaveTelefone(numero);
  if (!chave) return false;
  const registros = Object.values((estados && estados.ativacoes) || {})
    .filter((r) => r && chaveTelefone(r.numero) === chave);
  if (registros.some((r) => r.status === 'pendente')) return false;
  if (registros.some((r) => r.status === 'verificado')) return true;
  const atividade = atividadeDoNumero(estados && estados.atividades, numero);
  return Number(atividade && atividade.ultimaMensagemEm || 0) > 0;
}

/**
 * Gera um código novo para o vínculo e grava só o hash. Devolve o código
 * em claro UMA vez, para a API mostrar ao admin autenticado — quem chama
 * nunca loga esse retorno.
 */
async function gerarCodigoAtivacao({
  db, tenantId, email, numero, agora = Date.now(), codigo, respeitarCooldown = false
}) {
  const chave = chaveTelefone(numero);
  if (!chave) throw erroAtivacao(400, 'telefone_invalido', 'Informe DDD + número.');
  const caminho = caminhoAtivacao(tenantId, email);

  if (respeitarCooldown) {
    const atual = await lerNo(db, caminho);
    if (atual && atual.status === 'pendente' && chaveTelefone(atual.numero) === chave
      && atual.codigoHash && Number(atual.expiraEm || 0) > agora
      && agora - Number(atual.criadoEm || 0) < COOLDOWN_REGERAR_MS) {
      const retryAfter = Math.ceil(
        (COOLDOWN_REGERAR_MS - (agora - Number(atual.criadoEm || 0))) / 1000
      );
      throw erroAtivacao(
        429,
        'ativacao_cooldown',
        `Aguarde ${retryAfter}s para gerar outro código de ativação.`,
        { retryAfter }
      );
    }
  }

  const codigoFinal = codigo != null
    ? String(codigo).padStart(6, '0').slice(-6)
    : String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const expiraEm = agora + VALIDADE_CODIGO_MS;
  await db.ref(caminho).set({
    status: 'pendente',
    numero: chave,
    numeroCadastro: normalizarTelefone(numero),
    codigoHash: hashCodigo({ tenantId, email, numero, codigo: codigoFinal }),
    criadoEm: agora,
    expiraEm,
    tentativas: 0
  });
  return {
    status: 'pendente',
    codigo: codigoFinal,
    comando: `ATIVAR ${codigoFinal}`,
    expiraEm
  };
}

async function removerAtivacao(db, tenantId, email) {
  await db.ref(caminhoAtivacao(tenantId, email)).set(null);
}

async function atualizarRegistro(db, caminho, fn) {
  const ref = db.ref(caminho);
  if (typeof ref.transaction === 'function') {
    const tx = await ref.transaction((atual) => fn(atual || null));
    return tx && tx.snapshot && typeof tx.snapshot.val === 'function'
      ? tx.snapshot.val()
      : null;
  }
  const atual = await lerNo(db, caminho);
  const novo = fn(atual);
  if (novo !== undefined) await ref.set(novo);
  return novo === undefined ? atual : novo;
}

/**
 * Confirma `ATIVAR <codigo>` vindo do bot. O remetente precisa ser o
 * número vinculado ao usuário: código certo de outro número não ativa
 * (e conta como tentativa errada do vínculo do remetente, se ele tiver um).
 * Devolve null quando o texto não é comando de ativação.
 */
async function confirmarCodigoAtivacao({ db, tenantId, from, texto, agora = Date.now() }) {
  const codigo = detectarComandoAtivacao(texto);
  if (!codigo) return null;

  const chavesRemetente = new Set(variantesTelefone(from));
  const users = (await lerNo(db, 'users')) || {};
  const candidatos = Object.entries(users).filter(([, u]) => {
    if (!u || String(u.tenantId || '') !== String(tenantId)) return false;
    const ids = [u.whatsappId, u.telefone]
      .reduce((todos, bruto) => todos.concat(variantesTelefone(bruto)), []);
    return ids.some((id) => chavesRemetente.has(id));
  });

  if (candidatos.length !== 1) {
    return {
      ok: false,
      motivo: candidatos.length > 1 ? 'numero_ambigu' : 'sem_vinculo',
      mensagem: 'Não encontrei um usuário vinculado a este número. ' +
        'Confira o cadastro no ObraReal (Administração → Automação no WhatsApp) e tente de novo.'
    };
  }

  const [chave, user] = candidatos[0];
  const email = emailDeChave(chave);
  const numero = normalizarTelefone(user.whatsappId || user.telefone);
  const caminho = caminhoAtivacao(tenantId, email);
  const registro = await lerNo(db, caminho);

  if (registro && registro.status === 'verificado'
    && chaveTelefone(registro.numero) === chaveTelefone(numero)) {
    return {
      ok: true,
      motivo: 'ja_verificado',
      email,
      mensagem: '✅ Seu WhatsApp já está ativado no ObraReal. Envie *MENU* para ver os comandos.'
    };
  }
  if (!registro) {
    // Vínculo legado sem código pendente: esta conversa já é a evidência
    // de interação que a regra reconhece para admins existentes.
    return {
      ok: true,
      motivo: 'ja_verificado_legado',
      email,
      mensagem: '✅ Seu WhatsApp já está ativado no ObraReal. Envie *MENU* para ver os comandos.'
    };
  }
  if (chaveTelefone(registro.numero) !== chaveTelefone(numero)) {
    return {
      ok: false,
      motivo: 'numero_divergente',
      email,
      mensagem: 'Este código foi gerado para outro número. Gere um código novo no ObraReal e envie deste WhatsApp.'
    };
  }
  if (!registro.codigoHash || agora > Number(registro.expiraEm || 0)) {
    await atualizarRegistro(db, caminho, (atual) => (atual
      ? { ...atual, status: 'pendente', codigoHash: null, expiradoEm: agora }
      : atual));
    return {
      ok: false,
      motivo: 'codigo_expirado',
      email,
      mensagem: '⌛ Este código de ativação expirou. Gere um novo no ObraReal e envie *ATIVAR* + código.'
    };
  }
  if (Number(registro.tentativas || 0) >= MAX_TENTATIVAS) {
    await atualizarRegistro(db, caminho, (atual) => (atual
      ? { ...atual, status: 'pendente', codigoHash: null, bloqueadoEm: agora }
      : atual));
    return {
      ok: false,
      motivo: 'tentativas_esgotadas',
      email,
      mensagem: 'Muitas tentativas com código errado. Gere um código novo no ObraReal.'
    };
  }

  const esperado = registro.codigoHash;
  const recebido = hashCodigo({ tenantId, email, numero, codigo });
  if (!hashesIguais(recebido, esperado)) {
    let tentativas = Number(registro.tentativas || 0) + 1;
    await atualizarRegistro(db, caminho, (atual) => {
      if (!atual || atual.codigoHash !== esperado) return atual;
      tentativas = Number(atual.tentativas || 0) + 1;
      return {
        ...atual,
        status: 'pendente',
        tentativas,
        ...(tentativas >= MAX_TENTATIVAS
          ? { codigoHash: null, bloqueadoEm: agora }
          : {})
      };
    });
    return {
      ok: false,
      motivo: 'codigo_invalido',
      email,
      tentativas,
      mensagem: tentativas >= MAX_TENTATIVAS
        ? 'Muitas tentativas com código errado. Gere um código novo no ObraReal.'
        : 'Código de ativação inválido. Confira o código no ObraReal e envie *ATIVAR* + código.'
    };
  }

  const digitos = String(from == null ? '' : from).replace(/\D/g, '');
  const waId = digitos.length >= 12 && digitos.length <= 13 && digitos.startsWith('55')
    ? digitos
    : null;
  await atualizarRegistro(db, caminho, (atual) => {
    if (!atual || atual.codigoHash !== esperado) return atual;
    return {
      status: 'verificado',
      numero: chaveTelefone(numero),
      numeroCadastro: numero,
      codigoHash: null,
      criadoEm: Number(atual.criadoEm || agora),
      expiraEm: null,
      tentativas: Number(atual.tentativas || 0),
      verificadoEm: agora,
      origemVerificacao: 'codigo',
      ...(waId ? { waId } : {})
    };
  });

  return {
    ok: true,
    motivo: 'ativado',
    email,
    mensagem: '✅ *WhatsApp ativado!* Agora você recebe os avisos do ObraReal por aqui. ' +
      'Envie *MENU* para ver os comandos.'
  };
}

module.exports = {
  VALIDADE_CODIGO_MS,
  MAX_TENTATIVAS,
  COOLDOWN_REGERAR_MS,
  chaveEmail,
  emailDeChave,
  caminhoAtivacao,
  detectarComandoAtivacao,
  mascararCodigoAtivacao,
  hashCodigo,
  atividadeDoNumero,
  statusVinculo,
  carregarEstadosAtivacao,
  vinculoVerificado,
  numeroVerificado,
  gerarCodigoAtivacao,
  removerAtivacao,
  confirmarCodigoAtivacao
};
