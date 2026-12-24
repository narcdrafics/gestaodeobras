// Fase 2 da foto pelo WhatsApp + desfoque de rosto (23/12/2026):
// legenda com TF### anexa na tarefa; toggle ligado por padrão borra
// antes de salvar e falha de detecção é fail-closed. Mock total —
// nenhuma mensagem real, nenhuma chamada real à Vision.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  processarFotoObra,
  codigosTarefaNaLegenda,
  fotosDaTarefa,
  MAX_TAREFA_FOTOS
} = require('../functions/whatsapp/foto-obra.js');
const {
  caixaExpandida,
  extrairCaixas,
  processarDesfoqueRosto
} = require('../functions/whatsapp/desfoque-rosto.js');

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const adminHtml = fs.readFileSync(path.join(root, 'public/pages/admin.html'), 'utf8');
const legalHtml = fs.readFileSync(path.join(root, 'public/legal.html'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'functions/package.json'), 'utf8'));

const OBRAS = [
  { cod: 'OB1', nome: 'Timbumba', status: 'ativa' },
  { cod: 'OB2', nome: 'Fachada do Galpão', status: 'em andamento' }
];

function fakeDb({ tarefas = [], config } = {}) {
  const store = { 'tenants/T1/obras': OBRAS, 'tenants/T1/tarefas': tarefas };
  if (config !== undefined) {
    store['tenants/T1/config/borrarRostosFotosWhatsApp'] = config;
  }
  const pushed = [];
  const ref = (caminho) => ({
    async once() { return { val: () => (caminho in store ? store[caminho] : null) }; },
    async set(v) { store[caminho] = v; },
    async remove() { delete store[caminho]; },
    async push(v) { pushed.push({ caminho, valor: v }); return { key: 'push1' }; },
    child(k) { return ref(`${caminho}/${k}`); },
    async transaction(fn) {
      const novo = fn(store[caminho]);
      if (novo === undefined) return { committed: false };
      store[caminho] = novo;
      return { committed: true };
    }
  });
  return { ref, store, pushed };
}

function deps(db, overrides = {}) {
  const respostas = [];
  const salvas = [];
  const chamadas = { desfoque: 0, baixar: 0 };
  return {
    respostas,
    salvas,
    chamadas,
    args: {
      db,
      tenantId: 'T1',
      user: { nome: 'Carlos', email: 'carlos@x.com', role: 'encarregado' },
      from: '5598992151908',
      imagem: { id: 'media1', legenda: 'TF002 reboco pronto', mimeType: 'image/jpeg' },
      responder: async (para, texto) => { respostas.push(texto); },
      podeRegistrarEscrita: async () => ({ ok: true }),
      baixarFoto: async () => {
        chamadas.baixar += 1;
        return { bytes: Buffer.from([1, 2, 3]), contentType: 'image/jpeg' };
      },
      processarDesfoque: async () => {
        chamadas.desfoque += 1;
        return { bytes: Buffer.from([9, 9, 9]), contentType: 'image/jpeg', rostosBorrados: 2 };
      },
      salvarFoto: async (foto) => {
        salvas.push(foto);
        return 'https://storage.example/foto.jpg';
      },
      excluirFoto: async () => {},
      consumirCota: async () => {},
      agora: Date.UTC(2026, 11, 23, 15, 30, 0),
      ...overrides
    }
  };
}

const TAREFA = {
  cod: 'TF002', obra: 'OB1', desc: 'Rebocar parede', status: 'Pendente',
  photos: ['https://storage.example/antiga.jpg']
};

describe('codigosTarefaNaLegenda', () => {
  it('reconhece TF012, tf 12 e TF-12 como o mesmo número; sem código, vazio', () => {
    expect(codigosTarefaNaLegenda('TF012 reboco')).toEqual([12]);
    expect(codigosTarefaNaLegenda('tf 12 pronto')).toEqual([12]);
    expect(codigosTarefaNaLegenda('TF-12 e TF012')).toEqual([12]);
    expect(codigosTarefaNaLegenda('reboco na Timbumba')).toEqual([]);
    expect(codigosTarefaNaLegenda('TF001 e TF002')).toEqual([1, 2]);
  });

  it('fotosDaTarefa junta photos[] e legado sem duplicar', () => {
    expect(fotosDaTarefa({ photos: ['a'], photoUrl: 'a', foto: 'b' })).toEqual(['a', 'b']);
    expect(fotosDaTarefa({})).toEqual([]);
  });
});

describe('fase 2: foto anexada à tarefa citada', () => {
  it('anexa em photos[], carimba autor e confirma nomeando a tarefa', async () => {
    const db = fakeDb({ tarefas: [{ ...TAREFA }] });
    const { args, respostas, salvas } = deps(db);
    const r = await processarFotoObra(args);
    expect(r.ok).toBe(true);
    const tarefa = db.store['tenants/T1/tarefas'][0];
    expect(tarefa.photos).toEqual([
      'https://storage.example/antiga.jpg',
      'https://storage.example/foto.jpg'
    ]);
    expect(tarefa.photoUrl).toBe('https://storage.example/antiga.jpg');
    expect(tarefa.alteradoPor).toBe('Carlos');
    expect(tarefa.alteradoPorRole).toBe('encarregado');
    expect(tarefa.ultimaFotoWhatsApp).toMatchObject({
      legenda: 'TF002 reboco pronto', desfoqueRostosAtivo: true, rostosBorrados: 2
    });
    // O que foi ao Storage é a versão borrada, nunca o original.
    expect([...salvas[0].bytes]).toEqual([9, 9, 9]);
    expect(db.pushed).toHaveLength(0);
    expect(respostas[0]).toContain('Foto anexada à tarefa *TF002 — Rebocar parede*');
    expect(respostas[0]).toContain('Rostos borrados: 2');
  });

  it('teto de 6 fotos: avisa e pergunta outro destino, sem baixar nem salvar', async () => {
    const cheia = {
      ...TAREFA,
      photos: Array.from({ length: MAX_TAREFA_FOTOS }, (_, i) => `https://x/${i}.jpg`)
    };
    const db = fakeDb({ tarefas: [cheia] });
    const { args, respostas, salvas, chamadas } = deps(db);
    const r = await processarFotoObra(args);
    expect(r).toMatchObject({ ok: false, motivo: 'aguardando_destino' });
    expect(chamadas.baixar).toBe(0);
    expect(salvas).toHaveLength(0);
    expect(respostas[0]).toContain('limite');
    expect(respostas[0]).toContain('Para onde ela vai');
  });

  it('código inexistente: foto fica pendente e o bot pergunta o destino', async () => {
    const db = fakeDb({ tarefas: [{ ...TAREFA }] });
    const { args, respostas, salvas } = deps(db, {
      imagem: { id: 'm', legenda: 'TF999 reboco na Timbumba', mimeType: 'image/jpeg' }
    });
    const r = await processarFotoObra(args);
    expect(r).toMatchObject({ ok: false, motivo: 'aguardando_destino' });
    expect(db.pushed).toHaveLength(0);
    expect(salvas).toHaveLength(0);
    expect(respostas[0]).toContain('Não encontrei a tarefa *TF999*');
    expect(respostas[0]).toContain('Para onde ela vai');
  });

  it('tarefa fora do escopo do autor: não anexa nem vaza a obra', async () => {
    const db = fakeDb({ tarefas: [{ ...TAREFA, obra: 'OB2' }] });
    const { args, salvas } = deps(db, {
      user: {
        nome: 'Carlos', role: 'encarregado',
        acessoObras: 'especificas', obrasPermitidas: ['OB1']
      }
    });
    const r = await processarFotoObra(args);
    expect(r).toMatchObject({ ok: false, motivo: 'tarefa_fora_do_escopo' });
    expect(salvas).toHaveLength(0);
    expect(db.store['tenants/T1/tarefas'][0].photos).toHaveLength(1);
  });

  it('legenda citando outra obra que a da tarefa: incoerente, não grava', async () => {
    const db = fakeDb({ tarefas: [{ ...TAREFA }] });
    const { args, respostas, salvas } = deps(db, {
      imagem: { id: 'm', legenda: 'TF002 pronto na Fachada do Galpão', mimeType: 'image/jpeg' }
    });
    const r = await processarFotoObra(args);
    expect(r).toMatchObject({ ok: false, motivo: 'obra_incoerente' });
    expect(salvas).toHaveLength(0);
    expect(respostas[0]).toContain('Timbumba');
  });

  it('dois códigos na legenda: ambíguo, pergunta a obra/destino sem gravar', async () => {
    const db = fakeDb({ tarefas: [{ ...TAREFA }] });
    const { args, respostas, salvas } = deps(db, {
      imagem: { id: 'm', legenda: 'TF001 TF002 reboco', mimeType: 'image/jpeg' }
    });
    const r = await processarFotoObra(args);
    expect(r).toMatchObject({ ok: false, motivo: 'aguardando_obra' });
    expect(salvas).toHaveLength(0);
    expect(db.pushed).toHaveLength(0);
    expect(respostas[0]).toContain('mais de uma tarefa');
  });
});

describe('desfoque de rosto: toggle e fail-closed', () => {
  it('toggle ausente = ligado por padrão também na galeria (fase 1 intacta)', async () => {
    const db = fakeDb();
    const { args, salvas, chamadas } = deps(db, {
      imagem: { id: 'm', legenda: 'reboco pronto na Timbumba', mimeType: 'image/jpeg' },
      destinoEscolhido: { tipo: 'galeria', obra: 'OB1' }
    });
    const r = await processarFotoObra(args);
    expect(r.ok).toBe(true);
    expect(chamadas.desfoque).toBe(1);
    expect([...salvas[0].bytes]).toEqual([9, 9, 9]);
    expect(db.pushed[0].valor).toMatchObject({
      obra: 'OB1', desfoqueRostosAtivo: true, rostosBorrados: 2
    });
  });

  it('toggle desligado pelo admin: salva como enviada, sem detectar', async () => {
    const db = fakeDb({ config: false });
    const { args, salvas, chamadas } = deps(db, {
      imagem: { id: 'm', legenda: 'reboco pronto na Timbumba', mimeType: 'image/jpeg' },
      destinoEscolhido: { tipo: 'galeria', obra: 'OB1' }
    });
    const r = await processarFotoObra(args);
    expect(r.ok).toBe(true);
    expect(chamadas.desfoque).toBe(0);
    expect([...salvas[0].bytes]).toEqual([1, 2, 3]);
    expect(db.pushed[0].valor).toMatchObject({
      desfoqueRostosAtivo: false, rostosBorrados: null
    });
  });

  it('falha na detecção: fail-closed, original nunca é salvo', async () => {
    const db = fakeDb({ tarefas: [{ ...TAREFA }] });
    const { args, respostas, salvas } = deps(db, {
      processarDesfoque: async () => { throw new Error('Vision indisponível'); }
    });
    const r = await processarFotoObra(args);
    expect(r).toMatchObject({ ok: false, motivo: 'desfoque_falhou' });
    expect(salvas).toHaveLength(0);
    expect(db.pushed).toHaveLength(0);
    expect(db.store['tenants/T1/tarefas'][0].photos).toHaveLength(1);
    expect(respostas[0]).toContain('não foi registrada');
  });

  it('caixa expandida ~35% e presa aos limites da imagem', () => {
    const caixa = caixaExpandida(
      [{ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 200 }, { x: 100, y: 200 }],
      1000, 1000);
    expect(caixa).toEqual({ left: 65, top: 65, width: 170, height: 170 });
    const borda = caixaExpandida(
      [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 50 }],
      100, 100);
    expect(borda.left).toBe(0);
    expect(borda.top).toBe(0);
    expect(borda.width).toBe(68);
  });

  it('extrairCaixas: limiar baixo filtra ruído e erro da Vision sobe', () => {
    const resposta = {
      responses: [{
        faceAnnotations: [
          {
            detectionConfidence: 0.9,
            boundingPoly: { vertices: [{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 60 }, { x: 10, y: 60 }] }
          },
          {
            detectionConfidence: 0.1,
            boundingPoly: { vertices: [{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 60 }, { x: 10, y: 60 }] }
          }
        ]
      }]
    };
    expect(extrairCaixas(resposta, 200, 200)).toHaveLength(1);
    expect(() => extrairCaixas(
      { responses: [{ error: { code: 403, message: 'API não ativada' } }] }, 200, 200
    )).toThrow();
    expect(extrairCaixas({ responses: [{}] }, 200, 200)).toEqual([]);
  });

  it('sharp real: borra a região do rosto e preserva dimensões', async () => {
    let sharp;
    try {
      sharp = require('../functions/node_modules/sharp');
    } catch (_) {
      return; // dependência das functions não instalada neste ambiente
    }
    // Padrao xadrez: cor solida borrada seria identica ao original.
    const pixels = Buffer.alloc(200 * 200 * 3);
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++) {
        const i = (y * 200 + x) * 3;
        const claro = ((x >> 3) + (y >> 3)) % 2 === 0;
        pixels[i] = claro ? 240 : 20;
        pixels[i + 1] = claro ? 30 : 200;
        pixels[i + 2] = 90;
      }
    }
    const original = await sharp(pixels, { raw: { width: 200, height: 200, channels: 3 } })
      .jpeg().toBuffer();
    const resultado = await processarDesfoqueRosto({
      bytes: original,
      sharpImpl: sharp,
      detectarRostos: async () => ({
        responses: [{
          faceAnnotations: [{
            detectionConfidence: 0.95,
            boundingPoly: {
              vertices: [{ x: 60, y: 60 }, { x: 140, y: 60 }, { x: 140, y: 140 }, { x: 60, y: 140 }]
            }
          }]
        }]
      })
    });
    expect(resultado.rostosBorrados).toBe(1);
    expect(resultado.largura).toBe(200);
    expect(resultado.contentType).toBe('image/jpeg');
    expect(resultado.bytes.length).toBeGreaterThan(0);
    expect(resultado.bytes.equals(original)).toBe(false);
  });
});

describe('fiação: Vision, toggle e legal', () => {
  it('index injeta desfoque no chamador único da foto e usa a Vision com ADC', () => {
    expect(indexSrc).toContain('vision.googleapis.com/v1/images:annotate');
    expect(indexSrc).toContain('FACE_DETECTION');
    expect(indexSrc).toContain("require('google-auth-library')");
    expect(indexSrc.match(/processarDesfoque: processarDesfoqueFoto/g)).toHaveLength(1);
    expect(indexSrc).toContain('excluirFoto: excluirFotoObra');
  });

  it('dependências declaradas: sharp e google-auth-library', () => {
    expect(pkg.dependencies.sharp).toBeTruthy();
    expect(pkg.dependencies['google-auth-library']).toBeTruthy();
  });

  it('toggle na Administração ligado por padrão e legal nomeia a Vision', () => {
    expect(adminHtml).toContain('id="wa-borrar-rostos" checked');
    expect(adminHtml).toContain('Borrar rostos nas fotos');
    expect(legalHtml).toContain('Google Cloud Vision');
    expect(legalHtml).toContain('suboperadora apenas da etapa de detecção de rostos');
  });
});
