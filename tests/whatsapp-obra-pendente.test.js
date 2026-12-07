// Escolha da obra no WhatsApp: o bot pergunta quando há mais de uma obra ativa
// e retoma o comando original quando a resposta traz o número ou o nome.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { perguntarObra, resolverEscolhaObra, escolherObra } = require('../functions/whatsapp/obra-pendente.js');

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
});

describe('perguntarObra / resolverEscolhaObra', () => {
  it('lista as obras numeradas e guarda a pendência', async () => {
    const db = fakeDb();
    const pergunta = await perguntarObra({
      db, tenantId: 'T1', from: '5598',
      dados: { intencao: 'lancar_ponto', ponto: { trabalhadores: ['valdenir'], presenca: 'Presente' } },
      obras
    });
    expect(pergunta).toContain('1) Residencial Timbumba');
    expect(pergunta).toContain('2) Fachada do Galpão');
    expect(pergunta).toContain('cancelar');
    expect(db.store['tenants/T1/whatsapp_pendente/5598'].tipo).toBe('escolher_obra');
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
    expect(db.store['tenants/T1/whatsapp_pendente/5598']).toBeUndefined();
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

  it('cancelar limpa a pendência', async () => {
    const db = fakeDb();
    await perguntarObra({ db, tenantId: 'T1', from: '5598', dados: { intencao: 'lancar_ponto', ponto: {} }, obras });
    const r = await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: 'cancelar' });
    expect(r.cancelado).toBe(true);
    expect(db.store['tenants/T1/whatsapp_pendente/5598']).toBeUndefined();
  });

  it('um comando novo abandona a pergunta pendente', async () => {
    const db = fakeDb();
    await perguntarObra({ db, tenantId: 'T1', from: '5598', dados: { intencao: 'lancar_ponto', ponto: {} }, obras });
    const r = await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: 'PONTO joão' });
    expect(r).toBeNull();
    expect(db.store['tenants/T1/whatsapp_pendente/5598']).toBeUndefined();
  });

  it('resposta inválida avisa e mantém a pergunta', async () => {
    const db = fakeDb();
    await perguntarObra({ db, tenantId: 'T1', from: '5598', dados: { intencao: 'lancar_ponto', ponto: {} }, obras });
    const r = await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: '9' });
    expect(r.aviso).toContain('Não entendi');
    expect(db.store['tenants/T1/whatsapp_pendente/5598']).toBeTruthy();
  });

  it('expira após 30 minutos', async () => {
    const db = fakeDb();
    await perguntarObra({ db, tenantId: 'T1', from: '5598', dados: { intencao: 'lancar_ponto', ponto: {} }, obras });
    const r = await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: '1', agora: Date.now() + 31 * 60 * 1000 });
    expect(r).toBeNull();
    expect(db.store['tenants/T1/whatsapp_pendente/5598']).toBeUndefined();
  });

  it('sem pendência retorna null', async () => {
    const db = fakeDb();
    expect(await resolverEscolhaObra({ db, tenantId: 'T1', from: '5598', txt: '1' })).toBeNull();
  });
});
