/**
 * functions/whatsapp/fluxo-trabalhador.js
 *
 * Executa o cadastro de trabalhador pedido pelo WhatsApp depois do
 * CONFIRMAR: admin grava direto em `tenants/<id>/trabalhadores`;
 * encarregado/engenheiro/RH geram uma solicitação `trabalhador_add` em
 * `tenants/<id>/aprovacoes` (o mesmo registro que o painel cria — quem
 * aplica é o trigger de aprovações, após a decisão de um administrador).
 *
 * Fica separado do `index.js` para poder ser testado com um banco falso,
 * sem inicializar o firebase-admin. O Admin SDK ignora as rules do
 * cliente, então as mesmas travas das rules são refeitas aqui:
 * - RH só solicita com o módulo Funcionários liberado no perfil;
 * - solicitante com acesso a obras específicas só solicita para obra do
 *   escopo (sem obra identificável, a aplicação da aprovação falharia
 *   fechada — melhor pedir a obra antes);
 * - a solicitação carrega o uid real do solicitante, para a trava de
 *   auto-aprovação (F2) comparar com o decisor.
 */

const {
  papelDoUsuario,
  modoCadastroTrabalhador,
  proximoCodigoTrabalhador,
  montarTrabalhadorSalvo,
  montarMensagemTrabalhadorSalvo,
  montarMensagemSolicitacaoTrabalhador,
  norm
} = require('./trabalhador');

const { moduloEfetivo } = require('../permissoes');

const PRAZO_APROVACAO_MS = 15 * 24 * 60 * 60 * 1000; // mesmo prazo do painel

function comoArray(colecao) {
  if (Array.isArray(colecao)) return [...colecao];
  if (!colecao || typeof colecao !== 'object') return [];
  return Object.keys(colecao)
    .filter(k => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b))
    .map(k => colecao[k]);
}

async function lerLista(db, caminho) {
  const snap = await db.ref(caminho).once('value');
  return comoArray(snap && typeof snap.val === 'function' ? snap.val() : null);
}

/**
 * Valida quem está pedindo o cadastro (antes da prévia e de novo no
 * CONFIRMAR, porque papel/módulos/escopo podem ter mudado no meio).
 * Devolve { ok, modo, uid, perfil } ou { ok: false, motivo }.
 */
async function validarSolicitanteCadastro({ db, tenantId, user = {}, obraCod } = {}) {
  const modoLegado = modoCadastroTrabalhador(user);
  if (modoLegado === 'direto') return { ok: true, modo: 'direto', uid: String(user?.uid || '') };

  const uid = String(user?.uid || '');
  if (!uid) return { ok: false, motivo: 'sem_uid' };

  const [perfilSnap, configSnap] = await Promise.all([
    db.ref(`profiles/${uid}`).once('value'),
    db.ref(`tenants/${tenantId}/config/permissoesRoles`).once('value').catch(() => null)
  ]);
  const perfil = (perfilSnap && typeof perfilSnap.val === 'function' ? perfilSnap.val() : null) || {};
  const config = (configSnap && typeof configSnap.val === 'function' ? configSnap.val() : null) || null;

  if (perfil.tenantId && String(perfil.tenantId) !== String(tenantId)) {
    return { ok: false, motivo: 'tenant_divergente' };
  }
  if (['inativo', 'bloqueado', 'desativado'].includes(String(perfil.status || '').toLowerCase())) {
    return { ok: false, motivo: 'usuario_inativo' };
  }
  // O perfil é a fonte do papel; se ele diz que a pessoa não solicita
  // cadastro, o passaporte desatualizado não basta. Comprador só solicita
  // se a matriz liberar bot_whatsapp + trabalhadores para comprador.
  const papel = papelDoUsuario(perfil.role ? { role: perfil.role } : user);
  const solicitanteLegado = ['encarregado', 'engenheiro', 'rh'].includes(papel);
  const compradorLiberado = papel === 'comprador'
    && moduloEfetivo(papel, 'bot_whatsapp', { config })
    && moduloEfetivo(papel, 'trabalhadores', { config });
  if (!solicitanteLegado && !compradorLiberado) {
    return { ok: false, motivo: 'sem_autoridade' };
  }
  // Bot revogado na matriz bloqueia engenheiro/RH também neste fluxo.
  // Encarregado mantém a exceção histórica de pedir cadastro.
  if (papel !== 'encarregado' && !moduloEfetivo(papel, 'bot_whatsapp', { config })) {
    return { ok: false, motivo: 'sem_autoridade' };
  }
  const modo = 'aprovacao';

  if (papel === 'rh') {
    const modulosRh = perfil.modulosPermitidos || user?.modulosPermitidos || null;
    if (!moduloEfetivo('rh', 'trabalhadores', { config, modulosRh })) {
      return { ok: false, motivo: 'sem_modulo_funcionarios' };
    }
  }

  if (perfil.acessoObras === 'especificas') {
    const permitidas = new Set((perfil.obrasPermitidas || []).map(String));
    if (!obraCod || !permitidas.has(String(obraCod))) {
      return { ok: false, motivo: 'obra_fora_do_escopo' };
    }
  }

  return { ok: true, modo, uid, perfil };
}

function mensagemMotivoCadastro(motivo) {
  switch (motivo) {
    case 'sem_uid':
      return '⚠️ Não consegui identificar seu usuário para a solicitação. Peça ao administrador para revincular seu número na Administração.';
    case 'sem_modulo_funcionarios':
      return '⚠️ Seu acesso de RH não inclui o módulo Funcionários. Peça ao administrador.';
    case 'obra_fora_do_escopo':
      return '⚠️ Informe uma obra do seu acesso: envie TRABALHADOR <nome> na obra <obra>.';
    case 'usuario_inativo':
      return '⚠️ Seu usuário está inativo. Fale com o administrador.';
    default:
      return '⚠️ O cadastro de trabalhador via WhatsApp exige administrador, engenheiro, RH ou encarregado vinculado. Peça ao admin ou solicite pelo painel.';
  }
}

/**
 * CONFIRMAR do cadastro: revalida o solicitante, confere duplicidade,
 * gera o código sem reaproveitar códigos de presença/financeiro e grava
 * (direto) ou solicita (aprovação). Devolve { ok, mensagem }.
 */
async function confirmarCadastroTrabalhador({ db, tenantId, draft, user, hoje, agora = Date.now() } = {}) {
  const validacao = await validarSolicitanteCadastro({
    db, tenantId, user, obraCod: draft?.obra || ''
  });
  if (!validacao.ok) {
    return { ok: false, mensagem: mensagemMotivoCadastro(validacao.motivo) };
  }

  const nome = String(draft?.nome || '').trim();
  if (!nome) {
    return { ok: false, mensagem: '👷 Qual o nome do trabalhador?\nEnvie: TRABALHADOR <nome> [como <função>] [na obra <obra>]' };
  }

  const [trabalhadores, presenca, financeiro] = await Promise.all([
    lerLista(db, `tenants/${tenantId}/trabalhadores`),
    lerLista(db, `tenants/${tenantId}/presenca`),
    lerLista(db, `tenants/${tenantId}/financeiro`)
  ]);
  // Presença e financeiro guardam o código mesmo depois da exclusão:
  // reaproveitar um código herdaria saldos do cadastro antigo (0b1cc15).
  const codigosUsados = [...presenca, ...financeiro]
    .map(r => r && r.trab)
    .filter(Boolean)
    .map(String);

  const existente = trabalhadores.find(t => t && norm(t.nome) === norm(nome));
  if (existente) {
    return {
      ok: false,
      mensagem: `⚠️ *${existente.nome}* já está cadastrado (${existente.cod || 'sem código'}).`
    };
  }

  const cod = proximoCodigoTrabalhador(trabalhadores, codigosUsados);
  const trabalhador = montarTrabalhadorSalvo(draft, { user, hoje, cod });

  if (validacao.modo === 'direto') {
    const ref = db.ref(`tenants/${tenantId}/trabalhadores`);
    let gravado = null;
    if (typeof ref.transaction === 'function') {
      const tx = await ref.transaction((atual) => {
        const lista = comoArray(atual);
        if (lista.some(t => t && norm(t.nome) === norm(nome))) return undefined;
        // Recalcula dentro da transação: outro cadastro pode ter entrado
        // entre a leitura e a gravação.
        const registro = {
          ...trabalhador,
          cod: proximoCodigoTrabalhador(lista, codigosUsados)
        };
        lista.push(registro);
        gravado = registro;
        return lista;
      });
      if (!tx.committed || !gravado) {
        return { ok: false, mensagem: `⚠️ *${nome}* já está cadastrado.` };
      }
    } else {
      trabalhadores.push(trabalhador);
      await ref.set(trabalhadores);
      gravado = trabalhador;
    }
    return { ok: true, trabalhador: gravado, mensagem: montarMensagemTrabalhadorSalvo(gravado, draft?.obraNome) };
  }

  // Aprovação: mesmo formato que o painel grava em solicitarAprovacao().
  const ref = db.ref(`tenants/${tenantId}/aprovacoes`).push();
  const registro = {
    id: ref.key,
    tipo: 'trabalhador_add',
    status: 'pendente',
    solicitadoPor: validacao.uid,
    // Carimbo legível para a tela de decisão (o uid segue autoritativo).
    solicitadoPorNome: String(validacao.perfil?.nome || validacao.perfil?.name || ''),
    solicitadoPorEmail: String(validacao.perfil?.email || ''),
    solicitadoPorPapel: String(validacao.perfil?.role || ''),
    solicitadoEm: agora,
    expiraEm: agora + PRAZO_APROVACAO_MS,
    descricao: `Incluir trabalhador ${nome} (${cod})`,
    payload: { trabalhador, obra: draft?.obra || '' },
    alvo: cod,
    origem: 'WhatsApp'
  };
  await ref.set(registro);
  return {
    ok: true,
    trabalhador,
    aprovacaoId: ref.key,
    mensagem: montarMensagemSolicitacaoTrabalhador(trabalhador, draft?.obraNome)
  };
}

module.exports = {
  PRAZO_APROVACAO_MS,
  validarSolicitanteCadastro,
  mensagemMotivoCadastro,
  confirmarCadastroTrabalhador
};
