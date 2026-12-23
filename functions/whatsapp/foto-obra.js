/**
 * functions/whatsapp/foto-obra.js
 *
 * Fase 1 (23/12/2026): foto com legenda enviada ao bot pelo encarregado
 * ou engenheiro vira foto da obra (`tenants/<id>/fotos_obra`), exibida na
 * página Fotos (relatório fotográfico) e nas evidências da obra.
 *
 * Fase 2 (23/12/2026): legenda citando o código da tarefa (`TF###`)
 * anexa a foto em `photos[]` da tarefa (teto de 6, escopo e obra
 * coerentes). Código inexistente, ambíguo ou fora do escopo NÃO cai
 * na galeria: o bot avisa e não grava em lugar nenhum — quem citou
 * uma tarefa queria aquela tarefa, não uma foto avulsa.
 *
 * Desfoque de rosto (23/12/2026): toggle por empresa
 * (`config.borrarRostosFotosWhatsApp`, ligado por padrão). Ligado, a
 * foto é detectada/borrada em memória antes do Storage e o original
 * nunca é gravado; falha na detecção é fail-closed (não publica).
 * Fotos antigas, gravadas antes desta fase, não são reprocessadas.
 *
 * Sem dependência de firebase-admin: download/salvamento/cota/desfoque
 * são injetados pelo index.js (testável com mock, nenhuma mensagem
 * real em teste).
 */
'use strict';

const { identificarObraNoTexto, normTexto } = require('./obra-texto');
const { perguntarObra, obrasNoEscopo } = require('./obra-pendente');
const { chaveRemetente } = require('./tarefas');

// Foto do WhatsApp já vem comprimida pela Meta (tipicamente centenas de
// KB); o teto aqui é o mesmo espírito do áudio e abaixo dos 10 MB das
// rules do Storage.
const LIMITE_FOTO = 8 * 1024 * 1024;
const COTA_FOTOS_DIA = 30;
const JANELA_COTA_MS = 24 * 60 * 60 * 1000;
// Mesmo teto do app (MAX_TAREFA_FOTOS em app_core.js).
const MAX_TAREFA_FOTOS = 6;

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

function listaDe(valor) {
  if (Array.isArray(valor)) return valor.slice();
  return Object.values(valor || {});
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

/**
 * Códigos de tarefa citados na legenda ("TF012 reboco pronto",
 * "tf 12"). Normaliza para o número: TF1, TF001 e TF 1 são a mesma
 * tarefa. Devolve os números distintos, na ordem citada.
 */
function codigosTarefaNaLegenda(legenda) {
  const numeros = [];
  const re = /\bTF\s*-?\s*(\d{1,6})\b/gi;
  let m;
  while ((m = re.exec(String(legenda || ''))) !== null) {
    const n = parseInt(m[1], 10);
    if (n > 0 && !numeros.includes(n)) numeros.push(n);
  }
  return numeros;
}

function numeroDoCodigoTarefa(cod) {
  const m = String(cod || '').trim().match(/^TF\s*-?\s*(\d{1,6})$/i);
  return m ? parseInt(m[1], 10) : null;
}

function rotuloCodigoTarefa(numero) {
  return `TF${String(numero).padStart(3, '0')}`;
}

/** Fotos já anexadas, aceitando o formato legado (photoUrl/foto). */
function fotosDaTarefa(tarefa = {}) {
  const lista = Array.isArray(tarefa.photos) ? tarefa.photos.filter(Boolean) : [];
  for (const legado of [tarefa.photoUrl, tarefa.foto]) {
    if (legado && !lista.includes(legado)) lista.push(legado);
  }
  return lista;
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

function linhaDesfoque(desfoque) {
  if (!desfoque || !desfoque.ativo) return '';
  return desfoque.rostosBorrados > 0
    ? `\nRostos borrados: ${desfoque.rostosBorrados}.`
    : '\nNenhum rosto detectado para borrar.';
}

/**
 * Processa uma foto já autorizada pelo webhook (tenant resolvido).
 * `imagem`: { id, legenda, mimeType } extraídos do payload da Meta.
 * `obraEscolhida`: retomada após a pergunta "em qual obra?" (nome/código).
 * Devolve { ok, motivo?, obra?, tarefa? } e responde pelo `responder`.
 */
async function processarFotoObra({
  db, tenantId, user = {}, from, imagem = {}, obraEscolhida = null,
  responder, podeRegistrarEscrita, baixarFoto, salvarFoto, excluirFoto,
  consumirCota, processarDesfoque,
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

  // ---- Fase 2: legenda com código de tarefa ----
  const codigosCitados = codigosTarefaNaLegenda(legenda);
  let tarefaAlvo = null;
  let obra = null;

  if (codigosCitados.length > 1) {
    await responder(phoneId,
      `⚠️ A legenda cita mais de uma tarefa (${codigosCitados.map(rotuloCodigoTarefa).join(', ')}). ` +
      'Envie a foto de novo citando uma só. Nada foi registrado.');
    return { ok: false, motivo: 'tarefa_ambigua' };
  }

  if (codigosCitados.length === 1) {
    const numero = codigosCitados[0];
    const rotulo = rotuloCodigoTarefa(numero);
    const tarefasSnap = await db.ref(`tenants/${tenantId}/tarefas`).once('value');
    const candidatas = listaDe(tarefasSnap.val())
      .filter(t => t && numeroDoCodigoTarefa(t.cod) === numero);
    if (!candidatas.length) {
      await responder(phoneId,
        `⚠️ Não encontrei a tarefa *${rotulo}*. Confira o código e envie de novo — ` +
        'a foto não foi registrada em nenhum lugar.');
      return { ok: false, motivo: 'tarefa_nao_encontrada' };
    }
    if (candidatas.length > 1) {
      await responder(phoneId,
        `⚠️ Há mais de uma tarefa com o código *${rotulo}*. ` +
        'A foto não foi registrada; peça ao administrador para corrigir a duplicidade.');
      return { ok: false, motivo: 'tarefa_ambigua' };
    }
    tarefaAlvo = candidatas[0];

    // Obra da tarefa precisa estar ativa e no escopo de quem envia.
    obra = noEscopo.find(o =>
      String(o.cod || '') === String(tarefaAlvo.obra || '') ||
      normTexto(o.nome) === normTexto(tarefaAlvo.obra)) || null;
    if (!obra) {
      await responder(phoneId,
        `⚠️ A tarefa *${rotulo}* está em uma obra fora do seu escopo ou inativa. ` +
        'A foto não foi registrada.');
      return { ok: false, motivo: 'tarefa_fora_do_escopo' };
    }

    // Legenda também citando outra obra é incoerência: não chuta.
    const obraCitada = obraEscolhida
      ? noEscopo.find(o =>
          String(o.cod || '') === String(obraEscolhida) ||
          normTexto(o.nome) === normTexto(obraEscolhida)) || null
      : identificarObraNaLegenda(legenda, noEscopo);
    if (obraCitada && String(obraCitada.cod || '') !== String(obra.cod || '')) {
      await responder(phoneId,
        `⚠️ A tarefa *${rotulo}* é da obra *${obra.nome || obra.cod}*, mas a legenda cita ` +
        `*${obraCitada.nome || obraCitada.cod}*. Confira e envie de novo — nada foi registrado.`);
      return { ok: false, motivo: 'obra_incoerente' };
    }

    if (fotosDaTarefa(tarefaAlvo).length >= MAX_TAREFA_FOTOS) {
      await responder(phoneId,
        `⚠️ A tarefa *${rotulo}* já tem ${MAX_TAREFA_FOTOS} fotos (limite). ` +
        'Remova uma no app ou envie a foto sem o código para a galeria da obra.');
      return { ok: false, motivo: 'tarefa_cheia' };
    }
  } else if (obraEscolhida) {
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

  // Toggle da empresa: ligado por padrão; só `false` explícito desliga
  // (decisão do admin registrada na Administração).
  const toggleSnap = await db.ref(`tenants/${tenantId}/config/borrarRostosFotosWhatsApp`).once('value');
  const desfoqueAtivo = toggleSnap.val() !== false;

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

  const baixada = await baixarFoto(imagem);
  let bytes = baixada.bytes;
  let tipo = String(baixada.contentType || imagem.mimeType || '').toLowerCase().split(';')[0].trim();
  let extensao = extensaoFotoPorMime(tipo);
  if (!extensao) {
    await responder(phoneId, '⚠️ Formato de imagem não suportado. Envie uma foto JPEG, PNG ou WebP.');
    return { ok: false, motivo: 'formato_invalido' };
  }
  if (!bytes || !bytes.length || bytes.length > LIMITE_FOTO) {
    await responder(phoneId, '⚠️ A foto excede o tamanho permitido (8 MB). Envie uma versão menor.');
    return { ok: false, motivo: 'foto_muito_grande' };
  }

  // Desfoque em memória, antes do Storage. Fail-closed: se a detecção
  // ou o borrão falhar, o original não é publicado de jeito nenhum.
  const desfoque = { ativo: desfoqueAtivo, rostosBorrados: null };
  if (desfoqueAtivo) {
    try {
      if (typeof processarDesfoque !== 'function') {
        throw new Error('Desfoque de rostos não configurado.');
      }
      const resultado = await processarDesfoque({ bytes, contentType: tipo });
      if (!resultado || !resultado.bytes || !resultado.bytes.length) {
        throw new Error('Desfoque devolveu imagem vazia.');
      }
      bytes = resultado.bytes;
      tipo = String(resultado.contentType || tipo).toLowerCase().split(';')[0].trim();
      extensao = extensaoFotoPorMime(tipo) || extensao;
      desfoque.rostosBorrados = Number(resultado.rostosBorrados) || 0;
    } catch (e) {
      // Log sem conteúdo da foto nem legenda: só o erro técnico.
      console.error('[WhatsApp foto] desfoque de rosto falhou; foto não registrada.',
        { tenantId, erro: String((e && (e.code || e.message)) || e).slice(0, 200) });
      await responder(phoneId,
        '⚠️ Não consegui processar o desfoque de rostos e a foto *não foi registrada*. ' +
        'Tente enviar de novo em alguns minutos.');
      return { ok: false, motivo: 'desfoque_falhou' };
    }
  }

  const url = await salvarFoto({ tenantId, bytes, contentType: tipo, extensao });
  const autorNome = String(user.nome || user.name || '');
  const autorPapel = papelDoUsuario(user);

  if (tarefaAlvo) {
    const numero = codigosCitados[0];
    const rotulo = rotuloCodigoTarefa(numero);
    let motivoAbort = null;
    const anexar = (current) => {
      motivoAbort = null;
      const tarefas = listaDe(current);
      const idx = tarefas.findIndex(t => t && numeroDoCodigoTarefa(t.cod) === numero);
      if (idx === -1) { motivoAbort = 'tarefa_nao_encontrada'; return undefined; }
      const atual = tarefas[idx];
      const fotos = fotosDaTarefa(atual);
      if (fotos.length >= MAX_TAREFA_FOTOS) { motivoAbort = 'tarefa_cheia'; return undefined; }
      const novasFotos = [...fotos, url];
      tarefas[idx] = {
        ...atual,
        photos: novasFotos,
        photoUrl: novasFotos[0] || '',
        alteradoPor: autorNome || String(user.email || 'WhatsApp'),
        alteradoPorRole: autorPapel,
        alteradoEm: agora,
        alteradoVia: 'WhatsApp',
        ultimaFotoWhatsApp: {
          legenda,
          autorNome,
          autorEmail: String(user.email || ''),
          autorPapel,
          data: new Date(agora).toISOString().slice(0, 10),
          criadoEm: agora,
          desfoqueRostosAtivo: desfoque.ativo,
          rostosBorrados: desfoque.rostosBorrados
        }
      };
      return tarefas;
    };

    const tarefasRef = db.ref(`tenants/${tenantId}/tarefas`);
    let gravou = false;
    if (typeof tarefasRef.transaction === 'function') {
      const resultado = await tarefasRef.transaction(anexar);
      gravou = !resultado || resultado.committed !== false;
    } else {
      const snap = await tarefasRef.once('value');
      const novas = anexar(snap.val());
      if (novas !== undefined) {
        await tarefasRef.set(novas);
        gravou = true;
      }
    }

    if (!gravou) {
      // A tarefa encheu/sumiu entre a conferência e a gravação: apaga
      // o arquivo recém-salvo para não deixar foto órfã no bucket.
      if (typeof excluirFoto === 'function') {
        try { await excluirFoto(url); } catch (_) { /* best effort */ }
      }
      await responder(phoneId, motivoAbort === 'tarefa_cheia'
        ? `⚠️ A tarefa *${rotulo}* atingiu o limite de ${MAX_TAREFA_FOTOS} fotos. A foto não foi anexada.`
        : `⚠️ A tarefa *${rotulo}* não foi encontrada ao gravar. A foto não foi anexada.`);
      return { ok: false, motivo: motivoAbort || 'tarefa_nao_encontrada' };
    }

    const desc = String(tarefaAlvo.desc || tarefaAlvo.titulo || '').trim();
    await responder(phoneId,
      `📸 Foto anexada à tarefa *${rotulo}${desc ? ` — ${desc}` : ''}* ` +
      `(obra *${obra.nome || obra.cod}*)` +
      (legenda ? `\n"${legenda}"` : '') +
      linhaDesfoque(desfoque) +
      `\nEla já aparece nas evidências da tarefa no ObraReal.`);
    return { ok: true, obra, tarefa: tarefaAlvo, url, desfoque };
  }

  const registro = {
    obra: String(obra.cod || ''),
    obraNome: String(obra.nome || ''),
    legenda,
    url,
    origem: 'whatsapp',
    autorNome,
    autorEmail: String(user.email || ''),
    autorPapel,
    data: new Date(agora).toISOString().slice(0, 10),
    criadoEm: agora,
    desfoqueRostosAtivo: desfoque.ativo,
    rostosBorrados: desfoque.rostosBorrados
  };
  const ref = db.ref(`tenants/${tenantId}/fotos_obra`);
  if (typeof ref.push === 'function') await ref.push(registro);
  else await ref.child(String(agora)).set(registro);

  await responder(phoneId,
    `📸 Foto registrada na obra *${obra.nome || obra.cod}*` +
    (legenda ? `\n"${legenda}"` : '') +
    linhaDesfoque(desfoque) +
    `\nEla já aparece no relatório fotográfico do ObraReal.`);
  return { ok: true, obra, registro, desfoque };
}

module.exports = {
  processarFotoObra,
  identificarObraNaLegenda,
  codigosTarefaNaLegenda,
  numeroDoCodigoTarefa,
  fotosDaTarefa,
  extensaoFotoPorMime,
  obrasAtivasDe,
  LIMITE_FOTO,
  COTA_FOTOS_DIA,
  JANELA_COTA_MS,
  MAX_TAREFA_FOTOS
};
