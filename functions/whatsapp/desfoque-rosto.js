/**
 * functions/whatsapp/desfoque-rosto.js
 *
 * Desfoque de rostos das fotos recebidas pelo WhatsApp (23/12/2026):
 * a Google Cloud Vision só DETECTA (devolve caixas, não identifica a
 * pessoa nem gera template biométrico) e o `sharp` pixela/borra cada
 * caixa no servidor, antes de qualquer gravação no Storage. Com o
 * toggle da empresa ligado, o original nunca é gravado.
 *
 * Sem dependência carregada no topo: `sharp` é requerido tardiamente
 * (só quando uma foto chega) para não pesar o cold start das demais
 * functions, e a detecção é injetada pelo index.js (mock em teste).
 */
'use strict';

// Limiar baixo de propósito: falso positivo (borrar uma placa) é
// barato; falso negativo (rosto visível) é caro. A Vision não aceita
// limiar na requisição, então o filtro é aqui, sobre a confiança que
// ela devolve.
const LIMIAR_CONFIANCA = 0.3;
// Caixa expandida ~35% para cada lado: a caixa da Vision é justa no
// rosto e orelha/testa escapariam sem a margem.
const EXPANSAO_CAIXA = 0.35;

function sharpPadrao() {
  return require('sharp');
}

/**
 * Vértices da Vision (boundingPoly) -> caixa expandida e presa aos
 * limites da imagem. Devolve null para caixa degenerada.
 */
function caixaExpandida(vertices, largura, altura, expansao = EXPANSAO_CAIXA) {
  const pontos = Array.isArray(vertices) ? vertices : [];
  if (!pontos.length || !(largura > 0) || !(altura > 0)) return null;
  const xs = pontos.map(p => Number(p && p.x) || 0);
  const ys = pontos.map(p => Number(p && p.y) || 0);
  let left = Math.min(...xs);
  let top = Math.min(...ys);
  let right = Math.max(...xs);
  let bottom = Math.max(...ys);
  const w = right - left;
  const h = bottom - top;
  if (!(w > 0) || !(h > 0)) return null;
  left -= w * expansao;
  right += w * expansao;
  top -= h * expansao;
  bottom += h * expansao;
  left = Math.max(0, Math.floor(left));
  top = Math.max(0, Math.floor(top));
  right = Math.min(largura, Math.ceil(right));
  bottom = Math.min(altura, Math.ceil(bottom));
  const width = right - left;
  const height = bottom - top;
  if (width < 2 || height < 2) return null;
  return { left, top, width, height };
}

/**
 * Resposta da Vision (`images:annotate`) -> caixas expandidas.
 * Erro da API vira exceção: quem chama é fail-closed e não publica
 * o original.
 */
function extrairCaixas(resposta, largura, altura) {
  const item = resposta && Array.isArray(resposta.responses)
    ? resposta.responses[0]
    : resposta;
  if (!item) throw new Error('Resposta vazia da detecção de rostos.');
  if (item.error) {
    const erro = new Error('Detecção de rostos recusada pela Vision.');
    erro.code = item.error.code || item.error.status || 'vision_error';
    throw erro;
  }
  const anotacoes = Array.isArray(item.faceAnnotations) ? item.faceAnnotations : [];
  const caixas = [];
  for (const face of anotacoes) {
    const confianca = Number(face && face.detectionConfidence);
    if (Number.isFinite(confianca) && confianca < LIMIAR_CONFIANCA) continue;
    const poly = (face && (face.boundingPoly || face.fdBoundingPoly)) || {};
    const caixa = caixaExpandida(poly.vertices, largura, altura);
    if (caixa) caixas.push(caixa);
  }
  return caixas;
}

const FORMATO_PARA_MIME = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
};

/**
 * Orienta a foto pelo EXIF e regrava em memória: a detecção e o
 * borrão trabalham sobre os mesmos pixels que serão salvos (sem
 * isso, foto deitada do celular borraria no lugar errado) e o EXIF
 * (que pode trazer GPS) não vai para o Storage.
 */
async function orientarImagem(bytes, sharpImpl) {
  const sharp = sharpImpl || sharpPadrao();
  const { data, info } = await sharp(bytes, { failOn: 'error' })
    .rotate()
    .toBuffer({ resolveWithObject: true });
  return {
    bytes: data,
    largura: info.width,
    altura: info.height,
    formato: info.format,
    contentType: FORMATO_PARA_MIME[info.format] || ''
  };
}

/**
 * Pixela em blocos grandes + blur por cima de cada caixa. Blur leve
 * sozinho é parcialmente reversível; pixelação grossa não é.
 */
async function aplicarDesfoque(bytes, caixas, sharpImpl) {
  if (!caixas || !caixas.length) return bytes;
  const sharp = sharpImpl || sharpPadrao();
  const composites = [];
  for (const caixa of caixas) {
    const blocoW = Math.max(4, Math.round(caixa.width / 12));
    const blocoH = Math.max(4, Math.round(caixa.height / 12));
    const sigma = Math.max(2, Math.min(12, caixa.width / 25));
    const regiao = await sharp(bytes)
      .extract(caixa)
      .resize(blocoW, blocoH, { kernel: 'nearest' })
      .resize(caixa.width, caixa.height, { kernel: 'nearest' })
      .blur(sigma)
      .png()
      .toBuffer();
    composites.push({ input: regiao, left: caixa.left, top: caixa.top });
  }
  return sharp(bytes).composite(composites).toBuffer();
}

/**
 * Pipeline completo em memória: orienta -> detecta -> borra.
 * `detectarRostos(bytes)` é injetado (Vision no index.js, mock em
 * teste) e devolve a resposta bruta da Vision. Qualquer falha sobe
 * como exceção para o chamador aplicar fail-closed.
 */
async function processarDesfoqueRosto({ bytes, detectarRostos, sharpImpl } = {}) {
  if (typeof detectarRostos !== 'function') {
    throw new Error('Detecção de rostos não configurada.');
  }
  const orientada = await orientarImagem(bytes, sharpImpl);
  if (!orientada.contentType) {
    throw new Error('Formato de imagem não suportado para desfoque.');
  }
  const resposta = await detectarRostos(orientada.bytes);
  const caixas = extrairCaixas(resposta, orientada.largura, orientada.altura);
  const borrada = await aplicarDesfoque(orientada.bytes, caixas, sharpImpl);
  return {
    bytes: borrada,
    contentType: orientada.contentType,
    rostosBorrados: caixas.length,
    largura: orientada.largura,
    altura: orientada.altura
  };
}

module.exports = {
  processarDesfoqueRosto,
  orientarImagem,
  aplicarDesfoque,
  extrairCaixas,
  caixaExpandida,
  LIMIAR_CONFIANCA,
  EXPANSAO_CAIXA
};
