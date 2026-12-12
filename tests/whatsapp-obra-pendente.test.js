// Escolha da obra no WhatsApp: o bot pergunta quando há mais de uma obra ativa
// e retoma o comando original quando a resposta traz o número ou o nome.
// Resgate do commit 015f596 (06/12/2026), adaptado à main atual:
// - a pendência vive em `whatsapp_pendente/<tenant>/<telefone>` (deny-all nas
//   rules), não mais dentro do tenant;
// - a lista oferecida respeita o escopo de obras de quem lança;
// - comando de cadastro de trabalhador abandona a pergunta;
// - a fiação no index.js pergunta só em tarefa/ponto (cadastrar trabalhador
//   tem obra opcional), depois do CONFIRMAR/EDITAR/CANCELAR e antes da
//   detecção local/GPT, e a retomada segue o fluxo normal (prévia na tarefa).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  perguntarObra,
  resolverEscolhaObra,
  escolherObra,
  obrasNoEscopo,
  caminhoPendente
} = require('../functions/whatsapp/obra-pendente.js');

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8'));

function fakeDb() {
  const store = {};
  const refs = {};
  const ref = (caminho) => {
    if (!refs[caminho]) {
      refs[caminho] = {
        async once() { return { val: () => (caminho in store ? store[caminho] : null) }; },
        async set(v) { store[caminho] = v; },
        async remove() { delete store[caminho]; }
      };
    }
    return refs[caminho];
  };
  return { ref, store };
}

const obras = [
  { cod: 'OB1', nome: 'Residencial Timbumba' },
  { cod: 'OB2', nome: 'Fachada do Galpão' }
];
const CAMINHO = 'whatsapp_pendente/T1/5598';

describe('escolherObra', () => {
  it('aceita número, nome exato, código e trecho do nome', () => {
    expect(escolherObra('1', obras).nome).toBe('Residencial Timbumba');
    expect(escolherObra('2', obras).nome).toBe('Fachada do Galpão');
    expect(escolherObra('Fachada do Galpão', obras).cod).toBe('OB2');
    expect(escolherObra('OB1', obras).cod).toBe('OB1');
    expect(escolherObra('timbumba', obras).cod).toBe('OB1');
  });

  it('devolve null para número fora da lista ou texto desconhecido', () => {
    expect(escolherObra('3', obras)).toBeNull();
    expect(escolherObra('qualquer coisa', obras)).toBeNull();
  });

  it('obra sem nome/código não casa com qualquer resposta', () => {
    const comVazia = [{ cod: '', nome: '' }, ...obras];
    expect(escolherObra('qualquer coisa', comVazia)).toBeNull();
    expect(escolherObra('timbumba', comVazia).cod).toBe('OB1');
  });
});

describe('obrasNoEscopo', () => {
  it('sem escopo específico oferece todas as ativas', () => {
    expect(obrasNoEscopo(obras, {})).toEqual(obras);
    expect(obrasNoEscopo(obras, { acessoObras: 'todas', obrasPermitidas: ['OB1'] })).toEqual(obras);
    expect(obrasNoEscopo(obras, { acessoObras: 'especificas', obrasPermitidas: [] })).toEqual(obras);
  });

  it('com escopo específico só oferece as permitidas', () => {
    const user = { acessoObras: 'especificas', obrasPermitidas: ['OB2'] };
    expect(obrasNoEscopo(obras, user).map(o => o.cod)).toEqual(['OB2']);
  });
});

describe('perguntarObra / resolverEscolhaObra', () => {
  it('lista as obras numeradas e guarda a pendência fora do tenant', async () => {
    const db = fakeDb();
    const pergunta = await perguntarObra({
      db, tenantId: 'T1', from: '5598',
      dados: { intencao: 'lancar_ponto', ponto: { trabalhadores: ['valdenir'], presenca: 'Presente' } },
      obras
    });
    expect(pergunta).toContain('1) Residencial Timbumba');
    expect(pergunta).toContain('2) Fachada do Galpão');
    expect(pergunta).toContain('cancelar');
    expect(caminhoPendente('T1', '+55 98')).toBe(CAMINHO);
    expect(db.store[CAMINHO].tipo).toBe('escolher_obra');
    expect(Object.keys(db.store).some(k => k.startsWith('tenants/'))).toBe(false);
  });

  it('retoma o ponto com a obra escolhida pelo número', async () => {
    const db = fakeDb();
    await perguntarObra({
      db, tenantId: 'T1', from: '5598',
      dados: { intencao: 'lancar_ponto', ponto: { trabalhadores: ['valdenir'], presenca: 'Presente' } },
      obras
    });
    const r = await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: '2' });
    expect(r.dados.intencao).toBe('lancar_ponto');
    expect(r.dados.ponto.obra_nome).toBe('Fachada do Galpão');
    expect(r.dados.ponto.trabalhadores).toEqual(['valdenir']);
    expect(db.store[CAMINHO]).toBeUndefined();
  });

  it('retoma a tarefa quando o usuário responde com o nome da obra', async () => {
    const db = fakeDb();
    await perguntarObra({
      db, tenantId: 'T1', from: '5598',
      dados: { intencao: 'criar_tarefa', tarefa: { titulo: 'Pintar meia parede' } },
      obras
    });
    const r = await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: 'timbumba' });
    expect(r.dados.tarefa.titulo).toBe('Pintar meia parede');
    expect(r.dados.tarefa.obra_nome).toBe('Residencial Timbumba');
  });

  it('cancelar limpa a pendência sem retomar comando', async () => {
    const db = fakeDb();
    await perguntarObra({ db, tenantId: 'T1', from: '5598', dados: { intencao: 'lancar_ponto', ponto: {} }, obras });
    const r = await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: 'cancelar' });
    expect(r.cancelado).toBe(true);
    expect(r.dados).toBeUndefined();
    expect(db.store[CAMINHO]).toBeUndefined();
  });

  it('um comando novo abandona a pergunta pendente', async () => {
    const db = fakeDb();
    await perguntarObra({ db, tenantId: 'T1', from: '5598', dados: { intencao: 'lancar_ponto', ponto: {} }, obras });
    const r = await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: 'PONTO joão' });
    expect(r).toBeNull();
    expect(db.store[CAMINHO]).toBeUndefined();
  });

  it('comando de cadastrar trabalhador abandona a pergunta pendente', async () => {
    const db = fakeDb();
    await perguntarObra({ db, tenantId: 'T1', from: '5598', dados: { intencao: 'criar_tarefa', tarefa: {} }, obras });
    const r = await resolverEscolhaObra({
      db, tenantId: 'T1', from: '5598', txt: 'adicionar trabalhador Maria Silva como servente'
    });
    expect(r).toBeNull();
    expect(db.store[CAMINHO]).toBeUndefined();
  });

  it('resposta inválida avisa, mantém a pergunta e não grava nada', async () => {
    const db = fakeDb();
    await perguntarObra({ db, tenantId: 'T1', from: '5598', dados: { intencao: 'lancar_ponto', ponto: {} }, obras });
    const r = await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: '9' });
    expect(r.aviso).toContain('Não entendi');
    expect(r.dados).toBeUndefined();
    expect(db.store[CAMINHO]).toBeTruthy();
    expect(Object.keys(db.store)).toEqual([CAMINHO]);
  });

  it('expira após 30 minutos', async () => {
    const db = fakeDb();
    await perguntarObra({ db, tenantId: 'T1', from: '5598', dados: { intencao: 'lancar_ponto', ponto: {} }, obras });
    const r = await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: '1', agora: Date.now() + 31 * 60 * 1000 });
    expect(r).toBeNull();
    expect(db.store[CAMINHO]).toBeUndefined();
  });

  it('sem pendência retorna null', async () => {
    const db = fakeDb();
    expect(await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: '1' })).toBeNull();
  });
});

describe('WhatsApp — fiação da pergunta no webhook', () => {
  it('importa o módulo e resolve a resposta antes da detecção local/GPT', () => {
    expect(indexSrc).toContain("require('./whatsapp/obra-pendente')");
    expect(indexSrc).toContain('resolverEscolhaObra({ db, tenantId, from, txt })');
    const posAcao = indexSrc.indexOf('detectarAcaoPendente(txt)');
    const posResolver = indexSrc.indexOf('resolverEscolhaObra({ db, tenantId, from, txt })');
    const posLocal = indexSrc.indexOf('if (isTextoCurto && !dados)');
    expect(posAcao).toBeGreaterThan(-1);
    expect(posResolver).toBeGreaterThan(posAcao);
    expect(posLocal).toBeGreaterThan(posResolver);
  });

  it('só pergunta com mais de uma ativa, lista no escopo e gate antes de listar', () => {
    expect(indexSrc).toContain('obrasAtivasDaBusca = listaAtivas');
    expect(indexSrc).toContain('obrasNoEscopo(obrasAtivasDaBusca, user)');
    expect(indexSrc).toContain('obrasAtivasDaBusca.length > 1');
    expect(indexSrc).toContain('perguntarObra({');
    expect(indexSrc).toContain('dados: { ...dados, _textoOriginal: txt }, obras: noEscopo');
  });

  it('uma única ativa e obra no texto continuam resolvendo sem pergunta', () => {
    expect(indexSrc).toContain('identificarObraNoTexto(textoTarefa, listaAtivas)');
    expect(indexSrc).toContain('return listaAtivas.length === 1 ? listaAtivas[0] : null');
  });

  it('pergunta só nos handlers de tarefa, ponto e financeiro', () => {
    const ocorrencias = indexSrc.split('tratarObraNaoIdentificada(').length - 1;
    // definição + chamada na tarefa + chamada no ponto + chamada no financeiro
    expect(ocorrencias).toBe(4);
  });

  it('estado da pergunta é deny-all para cliente nas rules', () => {
    expect(rules.rules.whatsapp_pendente).toEqual({ '.read': false, '.write': false });
  });
});
