/**
 * functions/whatsapp/foto-obra.js
 *
 * Fase 1 (23/12/2026): foto com legenda enviada ao bot pelo encarregado
 * ou engenheiro vira foto da obra (`tenants/<id>/fotos_obra`), exibida na
 * página Fotos (relatório fotográfico) e nas evidências da obra.
 *
 * Sem borrão de rostos por decisão do Tony nesta fase: o original, como a
 * Meta entrega (já comprimido), é o que vai ao Storage — caveat conhecido.
 *
 * Sem dependência de firebase-admin: download/salvamento/cota são injetados
 * pelo index.js (testável com mock, nenhuma mensagem real em teste).
 */
'use strict';

const { identificarObraNoTexto, normTexto } = require('./obra-texto');
const { perguntarObra, obrasNoEscopo } = require('./obra-pendente');
const { chaveRemetente } = require('./tarefas');

// Foto do WhatsApp já vem comprimida pela Meta (tipicamente centenas de
// KB); o teto aqui é o mesmo espírito do áudio e abaixo dos 10 MB das
// rules do Storage. Sem biblioteca de imagem no servidor, não há
// recompressão nesta fase — aceita como a Meta entrega.
const LIMITE_FOTO = 8 * 1024 * 1024;
const COTA_FOTOS_DIA = 30;
const JANELA_COTA_MS = 24 * 60 * 60 * 1000;

const TIPOS_FOTO = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

function extensaoFotoPorMime(mime) {
  return TIPOS_FOTO[String(mime || '').toLowerCase().split(';')[0].trim()] || '';
}

function papelDoUsuario(user = {}) {
  const bruto = String(user.papelRole || user.role || '').toLowerCase();
  return bruto === 'mestre' ? 'encarregado' : bruto;
}

function obrasAtivasDe(valor) {
  const lista = Array.isArray(valor) ? valor : Object.values(valor || {});
  const norm = (s) => normTexto(s);
  return lista.filter(o => o && ['ativa', 'em andamento', 'planejada', 'execucao'].includes(norm(o.status)));
}

/**
 * Obra citada na legenda: nome completo (identificarObraNoTexto) ou código
 * exato como token ("OB001 reboco pronto"). Empate/sem citação = null —
 * quem chama pergunta, nunca chuta.
 */
function identificarObraNaLegenda(legenda, obras) {
  const porNome = identificarObraNoTexto(legenda, obras);
  if (porNome) return porNome;
  const tokens = new Set(normTexto(legenda).split(/[^a-z0-9]+/).filter(Boolean));
  const porCodigo = (obras || []).filter(o => o && o.cod && tokens.has(normTexto(o.cod)));
  return porCodigo.length === 1 ? porCodigo[0] : null;
}

function mensagemGate(motivo) {
  if (motivo === 'obra_fora_do_escopo') {
    return '⚠️ A foto foi bloqueada: a obra informada está fora do seu escopo de acesso.';
  }
  if (motivo === 'modulo_inativo') {
    return '⚠️ A automação no WhatsApp não está ativa no plano da empresa. Fale com o administrador.';
  }
  return '⚠️ O envio de foto foi bloqueado pela segurança do bot. Fale com o administrador.';
}

/**
 * Processa uma foto já autorizada pelo webhook (tenant resolvido).
 * `imagem`: { id, legenda, mimeType } extraídos do payload da Meta.
 * `obraEscolhida`: retomada após a pergunta "em qual obra?" (nome/código).
 * Devolve { ok, motivo?, obra? } e responde pelo `responder` injetado.
 */
async function processarFotoObra({
  db, tenantId, user = {}, from, imagem = {}, obraEscolhida = null,
  responder, podeRegistrarEscrita, baixarFoto, salvarFoto, consumirCota,
  agora = Date.now()
}) {
  const phoneId = String(from || '').replace(/\D/g, '');
  const legenda = String(imagem.legenda || '').trim().slice(0, 500);

  if (!imagem.id) {
    await responder(phoneId, '⚠️ Não consegui ler a foto enviada. Tente enviar de novo.');
    return { ok: false, motivo: 'sem_midia' };
  }

  // Gate antes de listar obras: papel sem autoridade não recebe nomes.
  const gatePrevio = await podeRegistrarEscrita(db, tenantId, user, null, { fotoObra: true });
  if (!gatePrevio.ok) {
    await responder(phoneId, mensagemGate(gatePrevio.motivo));
    return { ok: false, motivo: gatePrevio.motivo };
  }

  const obrasSnap = await db.ref(`tenants/${tenantId}/obras`).once('value');
  const noEscopo = obrasNoEscopo(obrasAtivasDe(obrasSnap.val()), user);
  if (!noEscopo.length) {
    await responder(phoneId, '⚠️ Nenhuma obra ativa no seu escopo para registrar a foto.');
    return { ok: false, motivo: 'sem_obra_ativa' };
  }

  let obra = null;
  if (obraEscolhida) {
    obra = noEscopo.find(o =>
      String(o.cod || '') === String(obraEscolhida) ||
      normTexto(o.nome) === normTexto(obraEscolhida)) || null;
  } else {
    obra = identificarObraNaLegenda(legenda, noEscopo);
    // Uma única obra no escopo não é ambiguidade: registra nela, como o
    // fluxo de tarefa/ponto já faz. Com várias, pergunta antes de gravar.
    if (!obra && noEscopo.length === 1) obra = noEscopo[0];
  }

  if (!obra) {
    const pergunta = await perguntarObra({
      db, tenantId, from,
      dados: { intencao: 'foto_obra', foto: { id: imagem.id, legenda, mimeType: imagem.mimeType || '' } },
      obras: noEscopo
    });
    await responder(phoneId, `📸 Recebi a foto${legenda ? ` ("${legenda}")` : ''}. ${pergunta}`);
    return { ok: false, motivo: 'aguardando_obra' };
  }

  const gate = await podeRegistrarEscrita(db, tenantId, user, obra.cod, { fotoObra: true });
  if (!gate.ok) {
    await responder(phoneId, mensagemGate(gate.motivo));
    return { ok: false, motivo: gate.motivo };
  }

  // Cota diária por usuário: foto é o vetor óbvio para encher o bucket.
  try {
    await consumirCota(
      db,
      `whatsapp-foto:${tenantId}:${chaveRemetente(from)}`,
      COTA_FOTOS_DIA,
      JANELA_COTA_MS
    );
  } catch (e) {
    if (e && e.status === 429) {
      await responder(phoneId, `⚠️ Limite de ${COTA_FOTOS_DIA} fotos por dia atingido. Tente amanhã ou envie pelo app.`);
      return { ok: false, motivo: 'cota_excedida' };
    }
    throw e;
  }

  const { bytes, contentType } = await baixarFoto(imagem);
  const tipo = String(contentType || imagem.mimeType || '').toLowerCase().split(';')[0].trim();
  const extensao = extensaoFotoPorMime(tipo);
  if (!extensao) {
    await responder(phoneId, '⚠️ Formato de imagem não suportado. Envie uma foto JPEG, PNG ou WebP.');
    return { ok: false, motivo: 'formato_invalido' };
  }
  if (!bytes || !bytes.length || bytes.length > LIMITE_FOTO) {
    await responder(phoneId, '⚠️ A foto excede o tamanho permitido (8 MB). Envie uma versão menor.');
    return { ok: false, motivo: 'foto_muito_grande' };
  }

  const url = await salvarFoto({ tenantId, bytes, contentType: tipo, extensao });
  const registro = {
    obra: String(obra.cod || ''),
    obraNome: String(obra.nome || ''),
    legenda,
    url,
    origem: 'whatsapp',
    autorNome: String(user.nome || user.name || ''),
    autorEmail: String(user.email || ''),
    autorPapel: papelDoUsuario(user),
    data: new Date(agora).toISOString().slice(0, 10),
    criadoEm: agora
  };
  const ref = db.ref(`tenants/${tenantId}/fotos_obra`);
  if (typeof ref.push === 'function') await ref.push(registro);
  else await ref.child(String(agora)).set(registro);

  await responder(phoneId,
    `📸 Foto registrada na obra *${obra.nome || obra.cod}*` +
    (legenda ? `\n"${legenda}"` : '') +
    `\nEla já aparece no relatório fotográfico do ObraReal.`);
  return { ok: true, obra, registro };
}

module.exports = {
  processarFotoObra,
  identificarObraNaLegenda,
  extensaoFotoPorMime,
  obrasAtivasDe,
  LIMITE_FOTO,
  COTA_FOTOS_DIA,
  JANELA_COTA_MS
};
