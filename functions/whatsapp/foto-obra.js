/**
 * functions/whatsapp/foto-obra.js
 *
 * Fase 1 (23/12/2026): foto com legenda enviada ao bot pelo encarregado
 * ou engenheiro vira foto da obra (`tenants/<id>/fotos_obra`), exibida na
 * página Fotos (relatório fotográfico) e nas evidências da obra.
 *
 * Fase 2 (23/12/2026): sem código na legenda, o bot mostra uma lista
 * numerada de destinos — tarefas abertas da obra, criar uma tarefa
 * nova a partir da legenda e galeria da obra — para encarregado e
 * engenheiro não precisarem abrir o app atrás de código. Legenda
 * citando `TF###` continua como atalho direto (teto de 6, escopo e
 * obra coerentes), mas não é mais o caminho anunciado. Código
 * inexistente/ambíguo/cheio não descarta a foto: ela fica pendente e
 * o bot pergunta o destino pela lista (24/12/2026). Fora do escopo
 * continua bloqueado sem vazar a obra. Se o destino sumir entre a
 * conferência e a gravação, a foto já baixada vai para a galeria da
 * obra com aviso, nunca é apagada.
 *
 * Enquanto o destino não é escolhido, a pendência (uma por número,
 * 30 min, mesmo nó transitório das outras perguntas) guarda só o ID
 * da mídia da Meta e os destinos oferecidos: nada é baixado, borrado
 * ou salvo no Storage antes da escolha, então cancelar/expirar não
 * deixa arquivo órfão nem original gravado. Foto nova substitui a
 * pendência anterior. O número escolhido é a confirmação; CANCELAR
 * descarta.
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

const { identificarObraNoTexto, normTexto, chaveDescricaoTarefa } = require('./obra-texto');
const { perguntarObra, obrasNoEscopo, caminhoPendente } = require('./obra-pendente');
const {
  chaveRemetente,
  proximoCodigoTarefa,
  montarTarefaSalva,
  formatarTextoTarefa
} = require('./tarefas');

// Foto do WhatsApp já vem comprimida pela Meta (tipicamente centenas de
// KB); o teto aqui é o mesmo espírito do áudio e abaixo dos 10 MB das
// rules do Storage.
const LIMITE_FOTO = 8 * 1024 * 1024;
const COTA_FOTOS_DIA = 30;
const JANELA_COTA_MS = 24 * 60 * 60 * 1000;
// Mesmo teto do app (MAX_TAREFA_FOTOS em app_core.js).
const MAX_TAREFA_FOTOS = 6;
// Mesma validade das outras perguntas do bot (obra/destino financeiro).
const TTL_DESTINO_FOTO_MS = 30 * 60 * 1000;
// Lista curta para o celular: tarefas mais urgentes primeiro; criar
// nova e galeria entram sempre depois delas.
const LIMITE_TAREFAS_DESTINO = 10;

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

/**
 * Quem pode criar a tarefa nova do destino da foto. Encarregado e
 * engenheiro já gravam tarefas no app (`ROLE_WRITE_ALLOW`), então a
 * criação aqui é uma exceção estreita do bot: só a tarefa da legenda,
 * na obra em escopo, já com a foto — não abre criação geral de tarefa
 * para o encarregado (F7 segue valendo para o resto). RH só com o
 * módulo de tarefas liberado; sem ele, a opção some da lista.
 */
function podeCriarTarefaFoto(user = {}) {
  const papel = papelDoUsuario(user);
  if (['admin', 'super_admin', 'engenheiro', 'encarregado'].includes(papel)) return true;
  if (papel === 'rh') return !!(user.modulosPermitidos && user.modulosPermitidos.tarefas === true);
  return false;
}

function tarefaAberta(tarefa = {}) {
  return !/(conclu|cancel|finaliz)/.test(normTexto(tarefa.status));
}

function tarefaDaObra(tarefa, obra) {
  if (!tarefa || !obra) return false;
  return String(tarefa.obra || '') === String(obra.cod || '') ||
    normTexto(tarefa.obra) === normTexto(obra.nome);
}

function descricaoTarefa(tarefa = {}) {
  return String(tarefa.desc || tarefa.titulo || '').trim();
}

function descricaoNovaTarefa(legenda, obra) {
  return formatarTextoTarefa(legenda) ||
    `Foto da obra ${String((obra && (obra.nome || obra.cod)) || '').trim()}`.trim();
}

/**
 * Destinos oferecidos para a foto sem código: tarefas abertas da obra
 * (prazo mais próximo primeiro, sem prazo por último), criar tarefa
 * nova a partir da legenda (se o papel pode) e galeria da obra. Sem
 * tarefa aberta, a lista é criar nova + galeria — nunca vazia.
 * Tarefa cheia aparece marcada; escolher uma cheia avisa e mantém a
 * pendência para outra escolha.
 */
function montarDestinosFoto({ tarefas = [], obra, legenda = '', podeCriar = false } = {}) {
  const abertas = listaDe(tarefas)
    .filter(t => t && tarefaDaObra(t, obra) && tarefaAberta(t))
    .sort((a, b) => {
      // Destino utilizável primeiro: cheia continua listada e marcada,
      // mas não ocupa o lugar de uma tarefa que ainda aceita foto.
      const cheiaA = fotosDaTarefa(a).length >= MAX_TAREFA_FOTOS ? 1 : 0;
      const cheiaB = fotosDaTarefa(b).length >= MAX_TAREFA_FOTOS ? 1 : 0;
      if (cheiaA !== cheiaB) return cheiaA - cheiaB;
      const prazoA = String(a.prazo || '9999-12-31');
      const prazoB = String(b.prazo || '9999-12-31');
      if (prazoA !== prazoB) return prazoA.localeCompare(prazoB);
      const criacaoA = String(a.criacao || '9999-12-31');
      const criacaoB = String(b.criacao || '9999-12-31');
      if (criacaoA !== criacaoB) return criacaoA.localeCompare(criacaoB);
      return (numeroDoCodigoTarefa(a.cod) || 999999) - (numeroDoCodigoTarefa(b.cod) || 999999);
    });

  const exibidas = abertas.slice(0, LIMITE_TAREFAS_DESTINO);
  const destinos = exibidas.map((tarefa) => {
    const fotos = fotosDaTarefa(tarefa).length;
    const base = {
      tipo: 'tarefa',
      id: String(tarefa.id || tarefa._id || ''),
      cod: String(tarefa.cod || ''),
      desc: descricaoTarefa(tarefa).slice(0, 160),
      obra: String(obra.cod || ''),
      prazo: String(tarefa.prazo || ''),
      status: String(tarefa.status || ''),
      resp: String(tarefa.resp || ''),
      criacao: String(tarefa.criacao || ''),
      fotos,
      cheia: fotos >= MAX_TAREFA_FOTOS
    };
    // Sem ID estável na tarefa, a identidade do destino é a impressão
    // dos campos visíveis + a ocorrência entre iguais. Se a lista mudar
    // a ponto de a impressão deixar de casar, a foto não é anexada no
    // escuro: o bot avisa para enviar de novo.
    const iguais = abertas.filter(t =>
      String(t.cod || '') === base.cod &&
      descricaoTarefa(t).slice(0, 160) === base.desc &&
      String(t.prazo || '') === base.prazo &&
      String(t.status || '') === base.status &&
      String(t.resp || '') === base.resp &&
      String(t.criacao || '') === base.criacao);
    base.ocorrencia = iguais.indexOf(tarefa);
    base.totalIguais = iguais.length;
    return base;
  });

  if (podeCriar) {
    destinos.push({
      tipo: 'nova_tarefa',
      desc: descricaoNovaTarefa(legenda, obra),
      obra: String(obra.cod || '')
    });
  }
  destinos.push({ tipo: 'galeria', obra: String(obra.cod || '') });
  return { destinos, totalAbertas: abertas.length, exibidas: exibidas.length };
}

function formatarPrazoCurto(prazo) {
  const m = String(prazo || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}` : '';
}

function rotuloDestinoFoto(destino, obra) {
  if (!destino) return '';
  if (destino.tipo === 'nova_tarefa') {
    return `➕ Criar tarefa nova: "${destino.desc}"`;
  }
  if (destino.tipo === 'galeria') {
    return `🖼️ Galeria da obra ${obra.nome || obra.cod}`;
  }
  const detalhes = [
    formatarPrazoCurto(destino.prazo) ? `prazo ${formatarPrazoCurto(destino.prazo)}` : '',
    destino.cheia ? `${MAX_TAREFA_FOTOS}/${MAX_TAREFA_FOTOS} fotos — cheia` : ''
  ].filter(Boolean).join(' · ');
  return `${destino.desc || 'Tarefa sem descrição'}${detalhes ? ` (${detalhes})` : ''}`;
}

function mensagemDestinosFoto({ obra, legenda, destinos, totalAbertas, exibidas }) {
  const linhas = [
    `📸 Recebi a foto${legenda ? ` ("${legenda}")` : ''}.`,
    `Para onde ela vai na obra *${obra.nome || obra.cod}*?`,
    ''
  ];
  if (!totalAbertas) linhas.push('Não há tarefa aberta nessa obra.', '');
  destinos.forEach((destino, i) => {
    linhas.push(`${i + 1}) ${rotuloDestinoFoto(destino, obra)}`);
  });
  if (totalAbertas > exibidas) {
    linhas.push('', `Mostrei as ${exibidas} tarefas abertas mais urgentes de ${totalAbertas}.`);
  }
  linhas.push('', 'Responda só com o *número* do destino (ou *CANCELAR*).');
  return linhas.join('\n');
}

async function perguntarDestinoFoto({ db, tenantId, from, imagem, legenda, obra, destinos, agora }) {
  await db.ref(caminhoPendente(tenantId, from)).set({
    tipo: 'escolher_destino_foto',
    intencao: 'foto_obra',
    dados: {
      intencao: 'foto_obra',
      foto: { id: imagem.id, legenda, mimeType: imagem.mimeType || '' },
      obra: { cod: String(obra.cod || ''), nome: String(obra.nome || '') }
    },
    destinos,
    timestamp: agora
  });
}

// Comando novo abandona a pergunta de destino (mesmo espírito das
// outras pendências). CONFIRMAR/EDITAR sozinhos não escolhem destino:
// o número é a confirmação.
const NOVO_COMANDO_FOTO = /^(tarefa|tarefas|ponto|presenca|entrada|saida|falta|presente|meio periodo|trabalhador|trabalhadora|cadastrar|adicionar|incluir|registrar|adiantamento|pagamento|despesa|gasto|financeiro|pagar|paguei|gastei|recebi|oi|ola|bom dia|boa tarde|boa noite|lista|menu|ajuda|opcoes|concluir)\b/;

/**
 * Resolve a resposta à lista de destinos da foto. Devolve null quando
 * não há essa pendência (ou um comando novo a abandonou); { cancelado },
 * { expirado }, { aviso } (pendência mantida) ou { dados } com o
 * destino escolhido para retomar `processarFotoObra`.
 */
async function resolverDestinoFotoPendente({ db, tenantId, from, txt, agora = Date.now() }) {
  const ref = db.ref(caminhoPendente(tenantId, from));
  const snap = await ref.once('value');
  const pend = snap.val();
  if (!pend || pend.tipo !== 'escolher_destino_foto') return null;

  if (agora - (pend.timestamp || 0) > TTL_DESTINO_FOTO_MS) {
    await ref.remove();
    return { expirado: true };
  }

  const texto = String(txt || '').trim();
  const norm = normTexto(texto);
  if (/^(cancelar|cancela|descartar|descarta|sair|parar|desistir)$/.test(norm)) {
    await ref.remove();
    return { cancelado: true };
  }
  if (NOVO_COMANDO_FOTO.test(norm)) {
    await ref.remove();
    return null;
  }

  const destinos = Array.isArray(pend.destinos) ? pend.destinos : [];
  if (!/^\d+$/.test(texto)) {
    return {
      aviso: `📸 A foto ainda está aguardando destino. Responda com o número (1-${destinos.length}) da lista ou *CANCELAR*.`
    };
  }
  const escolhido = destinos[parseInt(texto, 10) - 1] || null;
  if (!escolhido) {
    return {
      aviso: `⚠️ Destino ${texto} não existe na lista. Responda com um número de 1 a ${destinos.length} ou *CANCELAR*.`
    };
  }
  if (escolhido.tipo === 'tarefa' && escolhido.cheia) {
    return {
      aviso: `⚠️ A tarefa "${escolhido.desc}" já tem ${MAX_TAREFA_FOTOS} fotos (limite). ` +
        'Escolha outro destino da lista ou responda *CANCELAR*.'
    };
  }

  await ref.remove();
  return {
    dados: {
      ...(pend.dados || {}),
      intencao: 'foto_obra',
      destinoEscolhido: escolhido
    }
  };
}

/** Foto nova substitui a pendência de foto anterior do mesmo número. */
async function limparPendenciaFoto({ db, tenantId, from }) {
  const ref = db.ref(caminhoPendente(tenantId, from));
  const snap = await ref.once('value');
  const pend = snap.val();
  if (!pend) return;
  const ehFoto = pend.tipo === 'escolher_destino_foto' ||
    (pend.tipo === 'escolher_obra' && pend.dados && pend.dados.intencao === 'foto_obra');
  if (ehFoto) await ref.remove();
}

/**
 * Reencontra a tarefa do destino escolhido. Identidade, nesta ordem:
 * ID estável, código único na obra, descrição normalizada (sem
 * pontuação de borda, acento, caixa nem sufixo "obra <nome>") com os
 * campos da lista como desempate — nunca como portão. Editar
 * status/prazo/responsável/descrição entre a lista e a gravação não
 * faz a tarefa "sumir" (relato 24/12/2026: tarefa existente com
 * descrição ", mudar altura da porta de entrada para 2,15m obra
 * timbumba" não foi encontrada ao gravar). Ambíguo de verdade = null,
 * e quem chama preserva a foto em vez de descartar.
 */
function encontrarTarefaDestino(tarefas, destino, obra) {
  const daObra = listaDe(tarefas).filter(t => t && tarefaDaObra(t, obra));
  if (!daObra.length || !destino) return null;

  if (destino.id) {
    const porId = daObra.filter(t => String(t.id || t._id || '') === String(destino.id));
    if (porId.length === 1) return porId[0];
    if (porId.length > 1) return null;
  }

  const cod = String(destino.cod || '');
  const porCodigo = cod ? daObra.filter(t => String(t.cod || '') === cod) : [];
  if (porCodigo.length === 1) return porCodigo[0];

  const chave = chaveDescricaoTarefa(destino.desc, obra && obra.nome);
  let candidatas = porCodigo.length > 1 ? porCodigo : daObra;
  if (chave) {
    candidatas = candidatas.filter(t =>
      chaveDescricaoTarefa(descricaoTarefa(t), obra && obra.nome) === chave);
  }
  if (!candidatas.length) return null;
  if (candidatas.length === 1) return candidatas[0];

  // Desempate pelos campos que a lista exibiu; só resolve com vencedor
  // único. Ocorrência entre idênticas continua valendo como último
  // recurso, como antes.
  const pontos = (t) =>
    (String(t.prazo || '') === String(destino.prazo || '') ? 1 : 0) +
    (String(t.status || '') === String(destino.status || '') ? 1 : 0) +
    (String(t.resp || '') === String(destino.resp || '') ? 1 : 0) +
    (String(t.criacao || '') === String(destino.criacao || '') ? 1 : 0) +
    (tarefaAberta(t) ? 1 : 0);
  const ordenadas = [...candidatas].sort((a, b) => pontos(b) - pontos(a));
  if (pontos(ordenadas[0]) > pontos(ordenadas[1])) return ordenadas[0];
  const identicas = candidatas.filter(t =>
    String(t.cod || '') === cod &&
    descricaoTarefa(t).slice(0, 160) === String(destino.desc || '') &&
    String(t.prazo || '') === String(destino.prazo || '') &&
    String(t.status || '') === String(destino.status || '') &&
    String(t.resp || '') === String(destino.resp || '') &&
    String(t.criacao || '') === String(destino.criacao || ''));
  if (identicas.length > 1 &&
      identicas.length === Number(destino.totalIguais) &&
      identicas[Number(destino.ocorrencia) || 0]) {
    return identicas[Number(destino.ocorrencia) || 0];
  }
  return null;
}

function dataFortaleza(agora) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Fortaleza',
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date(agora));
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
 * `destinoEscolhido`: retomada após a lista de destinos (tarefa aberta,
 * nova tarefa ou galeria). Sem código e sem destino, pergunta o destino
 * e não baixa nem grava nada ainda.
 * Devolve { ok, motivo?, obra?, tarefa? } e responde pelo `responder`.
 */
async function processarFotoObra({
  db, tenantId, user = {}, from, imagem = {}, obraEscolhida = null,
  destinoEscolhido = null,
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

  // Foto nova substitui a pendência de foto anterior (uma por número).
  // Nas retomadas a pendência já foi consumida pelo resolver.
  if (!obraEscolhida && !destinoEscolhido) {
    await limparPendenciaFoto({ db, tenantId, from });
  }

  // Foto não se perde por casamento de código/título: quando o alvo
  // citado não resolve, a foto fica pendente e o bot pergunta o
  // destino (lista da obra citada/única, ou a obra primeiro). Nada é
  // baixado nem gravado antes da escolha, como no fluxo sem código.
  const oferecerDestinos = async (obraAlvo, aviso) => {
    const gateObra = await podeRegistrarEscrita(db, tenantId, user, obraAlvo.cod, { fotoObra: true });
    if (!gateObra.ok) {
      await responder(phoneId, mensagemGate(gateObra.motivo));
      return { ok: false, motivo: gateObra.motivo };
    }
    const tarefasSnap = await db.ref(`tenants/${tenantId}/tarefas`).once('value');
    const { destinos, totalAbertas, exibidas } = montarDestinosFoto({
      tarefas: tarefasSnap.val(),
      obra: obraAlvo,
      legenda,
      podeCriar: podeCriarTarefaFoto(user)
    });
    await perguntarDestinoFoto({
      db, tenantId, from, imagem, legenda, obra: obraAlvo, destinos, agora
    });
    const lista = mensagemDestinosFoto({ obra: obraAlvo, legenda, destinos, totalAbertas, exibidas });
    await responder(phoneId, aviso ? `${aviso}\n\n${lista}` : lista);
    return { ok: false, motivo: 'aguardando_destino', obra: obraAlvo, destinos };
  };
  const preservarPerguntandoDestino = async (aviso) => {
    const obraAlvo = (obraEscolhida
      ? noEscopo.find(o =>
          String(o.cod || '') === String(obraEscolhida) ||
          normTexto(o.nome) === normTexto(obraEscolhida))
      : null) ||
      identificarObraNaLegenda(legenda, noEscopo) ||
      (noEscopo.length === 1 ? noEscopo[0] : null);
    if (obraAlvo) return oferecerDestinos(obraAlvo, aviso);
    const pergunta = await perguntarObra({
      db, tenantId, from,
      dados: { intencao: 'foto_obra', foto: { id: imagem.id, legenda, mimeType: imagem.mimeType || '' } },
      obras: noEscopo
    });
    await responder(phoneId, `${aviso}\n\n📸 A foto ficou guardada aguardando destino. ${pergunta}`);
    return { ok: false, motivo: 'aguardando_obra' };
  };

  // ---- Atalho: legenda com código de tarefa ----
  // O destino escolhido na lista vence qualquer código: a lista só é
  // oferecida sem código, então os dois não coexistem no fluxo real.
  const codigosCitados = destinoEscolhido ? [] : codigosTarefaNaLegenda(legenda);
  let tarefaAlvo = null;
  let obra = null;

  if (codigosCitados.length > 1) {
    return preservarPerguntandoDestino(
      `⚠️ A legenda cita mais de uma tarefa (${codigosCitados.map(rotuloCodigoTarefa).join(', ')}). ` +
      'Não vou chutar o destino.');
  }

  if (codigosCitados.length === 1) {
    const numero = codigosCitados[0];
    const rotulo = rotuloCodigoTarefa(numero);
    const tarefasSnap = await db.ref(`tenants/${tenantId}/tarefas`).once('value');
    const candidatas = listaDe(tarefasSnap.val())
      .filter(t => t && numeroDoCodigoTarefa(t.cod) === numero);
    if (!candidatas.length) {
      return preservarPerguntandoDestino(
        `⚠️ Não encontrei a tarefa *${rotulo}*.`);
    }
    if (candidatas.length > 1) {
      // Código duplicado não descarta a foto: a lista separa as tarefas
      // pela descrição e a escolha resolve por identidade.
      const obraDuplicada = identificarObraNaLegenda(legenda, noEscopo) ||
        noEscopo.find(o => candidatas.some(t => tarefaDaObra(t, o))) || null;
      const aviso = `⚠️ Há mais de uma tarefa com o código *${rotulo}*.`;
      return obraDuplicada
        ? oferecerDestinos(obraDuplicada, aviso)
        : preservarPerguntandoDestino(aviso);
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
      return oferecerDestinos(obra,
        `⚠️ A tarefa *${rotulo}* já tem ${MAX_TAREFA_FOTOS} fotos (limite). Escolha outro destino.`);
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

  // ---- Sem código: lista de destinos antes de baixar/gravar ----
  if (!tarefaAlvo && !destinoEscolhido) {
    return oferecerDestinos(obra, '');
  }

  // ---- Destino escolhido na lista: revalida antes de baixar ----
  if (destinoEscolhido) {
    if (String(destinoEscolhido.obra || '') !== String(obra.cod || '')) {
      return oferecerDestinos(obra, '⚠️ O destino escolhido não é dessa obra.');
    }
    if (destinoEscolhido.tipo === 'tarefa') {
      const tarefasSnap = await db.ref(`tenants/${tenantId}/tarefas`).once('value');
      tarefaAlvo = encontrarTarefaDestino(tarefasSnap.val(), destinoEscolhido, obra);
      if (!tarefaAlvo) {
        return oferecerDestinos(obra,
          `⚠️ Não consegui reencontrar a tarefa "${destinoEscolhido.desc}". Escolha o destino de novo.`);
      }
      if (fotosDaTarefa(tarefaAlvo).length >= MAX_TAREFA_FOTOS) {
        return oferecerDestinos(obra,
          `⚠️ A tarefa "${descricaoTarefa(tarefaAlvo)}" já tem ${MAX_TAREFA_FOTOS} fotos (limite). Escolha outro destino.`);
      }
    } else if (destinoEscolhido.tipo === 'nova_tarefa') {
      if (!podeCriarTarefaFoto(user)) {
        return oferecerDestinos(obra,
          '⚠️ Seu papel não pode criar tarefa. Escolha uma tarefa aberta ou a galeria.');
      }
    } else if (destinoEscolhido.tipo !== 'galeria') {
      return oferecerDestinos(obra, '⚠️ Destino inválido.');
    }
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
  const ultimaFotoWhatsApp = {
    legenda,
    autorNome,
    autorEmail: String(user.email || ''),
    autorPapel,
    data: dataFortaleza(agora),
    criadoEm: agora,
    desfoqueRostosAtivo: desfoque.ativo,
    rostosBorrados: desfoque.rostosBorrados
  };

  // Último recurso depois de baixar/borrar/salvar: se o destino sumiu
  // ou encheu entre a conferência e a gravação, a foto vai para a
  // galeria da obra com aviso — nunca é apagada/descartada.
  const salvarNaGaleria = async (aviso, motivo) => {
    const registro = {
      obra: String(obra.cod || ''),
      obraNome: String(obra.nome || ''),
      legenda,
      url,
      origem: 'whatsapp',
      autorNome,
      autorEmail: String(user.email || ''),
      autorPapel,
      data: dataFortaleza(agora),
      criadoEm: agora,
      desfoqueRostosAtivo: desfoque.ativo,
      rostosBorrados: desfoque.rostosBorrados
    };
    const ref = db.ref(`tenants/${tenantId}/fotos_obra`);
    if (typeof ref.push === 'function') await ref.push(registro);
    else await ref.child(String(agora)).set(registro);
    await responder(phoneId, aviso
      ? `${aviso}\n📸 A foto foi guardada na galeria da obra *${obra.nome || obra.cod}* para não se perder.` +
        (legenda ? `\n"${legenda}"` : '') + linhaDesfoque(desfoque)
      : `📸 Foto registrada na obra *${obra.nome || obra.cod}*` +
        (legenda ? `\n"${legenda}"` : '') +
        linhaDesfoque(desfoque) +
        `\nEla já aparece no relatório fotográfico do ObraReal.`);
    return {
      ok: !aviso, obra, registro, desfoque, destino: 'galeria',
      ...(aviso ? { motivo, preservadaNaGaleria: true } : {})
    };
  };

  if (tarefaAlvo) {
    const numero = codigosCitados[0];
    const rotulo = numero ? rotuloCodigoTarefa(numero) : '';
    const descAlvo = descricaoTarefa(tarefaAlvo);
    let motivoAbort = null;
    let tarefaGravada = null;
    const anexar = (current) => {
      motivoAbort = null;
      tarefaGravada = null;
      const tarefas = listaDe(current);
      let idx = -1;
      if (destinoEscolhido && destinoEscolhido.tipo === 'tarefa') {
        const achada = encontrarTarefaDestino(tarefas, destinoEscolhido, obra);
        idx = achada ? tarefas.indexOf(achada) : -1;
      } else {
        idx = tarefas.findIndex(t => t && numeroDoCodigoTarefa(t.cod) === numero);
      }
      // Devolver `current` (não undefined): a função de transação pode
      // ser chamada primeiro com valor local velho/nulo; abortar aí
      // impede a rechamada com o valor do servidor e a tarefa
      // existente "some" ao gravar. Sem casamento no valor final,
      // tarefaGravada fica null e a foto é preservada na galeria.
      if (idx === -1) { motivoAbort = 'tarefa_nao_encontrada'; return current; }
      const atual = tarefas[idx];
      const fotos = fotosDaTarefa(atual);
      if (fotos.length >= MAX_TAREFA_FOTOS) { motivoAbort = 'tarefa_cheia'; return current; }
      const novasFotos = [...fotos, url];
      tarefas[idx] = {
        ...atual,
        photos: novasFotos,
        photoUrl: novasFotos[0] || '',
        alteradoPor: autorNome || String(user.email || 'WhatsApp'),
        alteradoPorRole: autorPapel,
        alteradoEm: agora,
        alteradoVia: 'WhatsApp',
        ultimaFotoWhatsApp
      };
      tarefaGravada = tarefas[idx];
      return tarefas;
    };

    const tarefasRef = db.ref(`tenants/${tenantId}/tarefas`);
    if (typeof tarefasRef.transaction === 'function') {
      await tarefasRef.transaction(anexar);
    } else {
      const snap = await tarefasRef.once('value');
      const novas = anexar(snap.val());
      if (tarefaGravada && novas !== undefined) await tarefasRef.set(novas);
    }

    if (!tarefaGravada) {
      const nomeAlvo = rotulo ? `*${rotulo}*` : `"${descAlvo}"`;
      const motivo = motivoAbort || 'tarefa_nao_encontrada';
      return salvarNaGaleria(motivo === 'tarefa_cheia'
        ? `⚠️ A tarefa ${nomeAlvo} atingiu o limite de ${MAX_TAREFA_FOTOS} fotos e a foto não foi anexada nela.`
        : `⚠️ Não consegui reencontrar a tarefa ${nomeAlvo} ao gravar.`, motivo);
    }

    const desc = descAlvo;
    const nomeDestino = rotulo
      ? `*${rotulo}${desc ? ` — ${desc}` : ''}*`
      : `*${desc || 'sem descrição'}*`;
    await responder(phoneId,
      `📸 Foto anexada à tarefa ${nomeDestino} ` +
      `(obra *${obra.nome || obra.cod}*)` +
      (legenda ? `\n"${legenda}"` : '') +
      linhaDesfoque(desfoque) +
      `\nEla já aparece nas evidências da tarefa no ObraReal.`);
    return {
      ok: true, obra, tarefa: tarefaGravada || tarefaAlvo, url, desfoque,
      destino: destinoEscolhido ? destinoEscolhido.tipo : 'tarefa_codigo'
    };
  }

  // ---- Destino: criar tarefa nova a partir da legenda ----
  if (destinoEscolhido && destinoEscolhido.tipo === 'nova_tarefa') {
    const descricao = String(destinoEscolhido.desc || '').trim() ||
      descricaoNovaTarefa(legenda, obra);
    let tarefaCriada = null;
    const criar = (current) => {
      tarefaCriada = null;
      const tarefas = listaDe(current);
      const base = montarTarefaSalva(
        { obra: String(obra.cod || ''), descricao },
        {
          user: { ...user, nome: autorNome || String(user.email || 'WhatsApp'), role: autorPapel },
          hoje: dataFortaleza(agora),
          cod: proximoCodigoTarefa(tarefas)
        }
      );
      tarefaCriada = {
        ...base,
        photos: [url],
        photoUrl: url,
        alteradoPor: autorNome || String(user.email || 'WhatsApp'),
        alteradoPorRole: autorPapel,
        alteradoEm: agora,
        alteradoVia: 'WhatsApp',
        ultimaFotoWhatsApp
      };
      return [...tarefas, tarefaCriada];
    };

    const tarefasRef = db.ref(`tenants/${tenantId}/tarefas`);
    let gravou = false;
    if (typeof tarefasRef.transaction === 'function') {
      const resultado = await tarefasRef.transaction(criar);
      gravou = !resultado || resultado.committed !== false;
    } else {
      const snap = await tarefasRef.once('value');
      await tarefasRef.set(criar(snap.val()));
      gravou = true;
    }

    if (!gravou || !tarefaCriada) {
      return salvarNaGaleria(
        '⚠️ Não consegui criar a tarefa agora.', 'criar_tarefa_falhou');
    }

    await responder(phoneId,
      `📸 Tarefa nova criada e foto anexada: *${tarefaCriada.desc}* ` +
      `(obra *${obra.nome || obra.cod}*)` +
      linhaDesfoque(desfoque) +
      `\nEla já aparece nas tarefas do ObraReal.`);
    return {
      ok: true, obra, tarefa: tarefaCriada, url, desfoque,
      destino: 'nova_tarefa'
    };
  }

  return salvarNaGaleria('');
}

module.exports = {
  processarFotoObra,
  resolverDestinoFotoPendente,
  montarDestinosFoto,
  mensagemDestinosFoto,
  podeCriarTarefaFoto,
  identificarObraNaLegenda,
  codigosTarefaNaLegenda,
  numeroDoCodigoTarefa,
  fotosDaTarefa,
  extensaoFotoPorMime,
  obrasAtivasDe,
  LIMITE_FOTO,
  COTA_FOTOS_DIA,
  JANELA_COTA_MS,
  MAX_TAREFA_FOTOS,
  TTL_DESTINO_FOTO_MS,
  LIMITE_TAREFAS_DESTINO
};
