import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  selecionarAtrasadas,
  montarMensagemLembrete,
  montarParametroTemplate,
  detectarComandoConcluir,
  concluirPorNumeros,
  enviarLembretesTarefasAtrasadas,
  caminhoLista
} from '../functions/whatsapp/lembrete-tarefas.js';

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8'));

const HOJE = '2026-12-16';
const OBRAS = [
  { cod: 'OB001', nome: 'Timbumba', status: 'ativa' },
  { cod: 'OB002', nome: 'Obra Pindaí', status: 'ativa' }
];
const TAREFAS = [
  { cod: 'TF001', obra: 'OB001', desc: 'Rebocar parede casa 5', status: 'Pendente', prazo: '2026-12-10' },
  { cod: 'TF002', obra: 'OB002', desc: 'Pintar fachada', status: 'Em andamento', prazo: '2026-12-15' },
  { cod: 'TF003', obra: 'OB001', desc: 'Vence hoje', status: 'Pendente', prazo: '2026-12-16' },
  { cod: 'TF004', obra: 'OB001', desc: 'Já feita', status: 'Concluída', prazo: '2026-12-01' },
  { cod: 'TF005', obra: 'OB001', desc: 'Sem prazo', status: 'Pendente', prazo: '' }
];

function fakeDb(dados) {
  const store = JSON.parse(JSON.stringify(dados));
  function ref(caminho) {
    const partes = caminho.split('/');
    const get = () => partes.reduce((o, p) => (o == null ? o : o[p]), store);
    const set = (v) => {
      let o = store;
      for (const p of partes.slice(0, -1)) { o[p] = o[p] || {}; o = o[p]; }
      o[partes[partes.length - 1]] = v;
    };
    return {
      once: async () => ({ val: () => get() ?? null, exists: () => get() != null }),
      set: async (v) => set(v),
      update: async (v) => set({ ...(get() || {}), ...v }),
      remove: async () => set(null),
      transaction: async (fn) => { const novo = fn(get()); if (novo !== undefined) set(novo); return { committed: novo !== undefined }; }
    };
  }
  return { ref, store };
}

describe('lembrete de tarefas atrasadas — seleção e mensagem', () => {
  it('só atrasadas: prazo vencido e não concluída, mais antiga primeiro', () => {
    const lista = selecionarAtrasadas(TAREFAS, OBRAS, { role: 'admin' }, HOJE);
    expect(lista.map(t => t.cod)).toEqual(['TF001', 'TF002']);
  });

  it('respeita o escopo de obras do usuário', () => {
    const user = { role: 'rh', acessoObras: 'especificas', obrasPermitidas: ['OB002'] };
    const lista = selecionarAtrasadas(TAREFAS, OBRAS, user, HOJE);
    expect(lista.map(t => t.cod)).toEqual(['TF002']);
  });

  it('mensagem numerada com obra, prazo, dias de atraso e instrução', () => {
    const msg = montarMensagemLembrete(selecionarAtrasadas(TAREFAS, OBRAS, {}, HOJE), OBRAS, HOJE);
    expect(msg).toContain('Tarefas atrasadas (2)');
    expect(msg).toContain('1) Rebocar parede casa 5 (Timbumba · prazo 10/12 · 6 dias de atraso)');
    expect(msg).toContain('2) Pintar fachada (Obra Pindaí · prazo 15/12 · 1 dia de atraso)');
    expect(msg).toContain('CONCLUIR');
    expect(msg).not.toContain('OB001');
  });

  it('sem atrasadas, silêncio (null)', () => {
    expect(montarMensagemLembrete([], OBRAS, HOJE)).toBeNull();
  });
});

describe('lembrete — comando CONCLUIR por número', () => {
  it('detecta variações e múltiplos números', () => {
    expect(detectarComandoConcluir('CONCLUIR 1')).toEqual([1]);
    expect(detectarComandoConcluir('fechar 1, 3')).toEqual([1, 3]);
    expect(detectarComandoConcluir('encerrar 2 e 4')).toEqual([2, 4]);
    expect(detectarComandoConcluir('concluir')).toEqual([]);
    expect(detectarComandoConcluir('tarefa rebocar parede')).toBeNull();
    expect(detectarComandoConcluir('oi')).toBeNull();
  });

  function dbComLista() {
    return fakeDb({
      tenants: { t1: { tarefas: JSON.parse(JSON.stringify(TAREFAS)), obras: OBRAS } },
      whatsapp_lembrete_tarefas: {
        t1: {
          '98999990000': {
            itens: [
              { n: 1, cod: 'TF001', obra: 'OB001', desc: 'Rebocar parede casa 5' },
              { n: 2, cod: 'TF002', obra: 'OB002', desc: 'Pintar fachada' }
            ],
            enviadaEm: 1000,
            expiraEm: 1000 + 24 * 3600 * 1000
          }
        }
      }
    });
  }
  const gateOk = async () => ({ ok: true });

  it('encerra por número gravando status, data, quem e via', async () => {
    const db = dbComLista();
    const msg = await concluirPorNumeros({
      db, tenantId: 't1', from: '98999990000', user: { nome: 'Tony', role: 'admin' },
      numeros: [1], hoje: HOJE, agora: 2000, podeRegistrarEscrita: gateOk
    });
    expect(msg).toContain('Encerradas');
    expect(msg).toContain('1) Rebocar parede casa 5');
    const t = db.store.tenants.t1.tarefas.find(x => x.cod === 'TF001');
    expect(t.status).toBe('Concluída');
    expect(t.conclusao).toBe(HOJE);
    expect(t.perc).toBe(100);
    expect(t.concluidaPor).toBe('Tony');
    expect(t.concluidaVia).toBe('WhatsApp');
  });

  it('encerra múltiplos e avisa número fora da lista', async () => {
    const db = dbComLista();
    const msg = await concluirPorNumeros({
      db, tenantId: 't1', from: '98999990000', user: { nome: 'Tony' },
      numeros: [1, 2, 9], hoje: HOJE, agora: 2000, podeRegistrarEscrita: gateOk
    });
    expect(db.store.tenants.t1.tarefas.filter(t => t.status === 'Concluída').length).toBe(3);
    expect(msg).toContain('fora da lista: 9');
  });

  it('lista expirada pede TAREFA e não encerra nada', async () => {
    const db = dbComLista();
    const msg = await concluirPorNumeros({
      db, tenantId: 't1', from: '98999990000', user: { nome: 'Tony' },
      numeros: [1], hoje: HOJE, agora: 1000 + 25 * 3600 * 1000, podeRegistrarEscrita: gateOk
    });
    expect(msg).toContain('TAREFA');
    expect(db.store.tenants.t1.tarefas.find(t => t.cod === 'TF001').status).toBe('Pendente');
  });

  it('sem permissão na obra não encerra', async () => {
    const db = dbComLista();
    const msg = await concluirPorNumeros({
      db, tenantId: 't1', from: '98999990000', user: { nome: 'RH' },
      numeros: [2], hoje: HOJE, agora: 2000,
      podeRegistrarEscrita: async () => ({ ok: false, motivo: 'obra_fora_do_escopo' })
    });
    expect(msg).toContain('Sem permissão');
    expect(db.store.tenants.t1.tarefas.find(t => t.cod === 'TF002').status).toBe('Em andamento');
  });
});

describe('lembrete — parâmetro do template', () => {
  it('achata descrição com quebra/tab/espaços e respeita o teto', () => {
    const sujas = [
      { cod: 'TF101', obra: 'OB001', desc: 'Rebocar\nparede\t casa   5', status: 'Pendente', prazo: '2026-12-10' },
      ...Array.from({ length: 20 }, (_, i) => ({
        cod: `TF2${i}`, obra: 'OB002', desc: `Tarefa longa numero ${i} com descricao bem comprida para estourar o teto do parametro`,
        status: 'Pendente', prazo: '2026-12-11'
      }))
    ];
    const parametro = montarParametroTemplate(sujas, OBRAS, HOJE);
    expect(parametro).not.toMatch(/[\n\t]/);
    expect(parametro).not.toMatch(/ {2,}/);
    expect(parametro.length).toBeLessThanOrEqual(900);
    expect(parametro).toContain('…e mais');
    expect(montarParametroTemplate([], OBRAS, HOJE)).toBeNull();
  });
});

describe('lembrete — job das 8h', () => {
  function cenario() {
    return fakeDb({
      tenants: {
        t1: { nome: 'Yuri', plano: 'pro', tarefas: TAREFAS, obras: OBRAS },
        t2: { nome: 'Sem atrasadas', plano: 'pro', tarefas: [], obras: OBRAS }
      },
      users: {
        'a@x.com': { tenantId: 't1', nome: 'Tony', role: 'admin', telefone: '98999990000' },
        'b@x.com': { tenantId: 't1', nome: 'Encarregado', role: 'encarregado', telefone: '98988880000' },
        'c@x.com': { tenantId: 't2', nome: 'Outro', role: 'admin', telefone: '98977770000' }
      },
      whatsapp_atividade: { t1: { '98999990000': { ultimaMensagemEm: 5000 } } }
    });
  }

  it('envia só a quem tem atrasadas e papel de escrita; grava a lista numerada', async () => {
    const db = cenario();
    const enviados = [];
    const resumo = await enviarLembretesTarefasAtrasadas({
      db, hoje: HOJE, agora: 6000,
      responder: async (para, msg, opts) => enviados.push({ para, msg, opts }),
      temModulo: () => true,
      tenantAtivo: () => true
    });
    expect(enviados.length).toBe(1);
    expect(enviados[0].para).toBe('98999990000');
    expect(enviados[0].opts.tipo).toBe('text'); // dentro da janela de 24h
    expect(resumo.silencios).toBe(1); // t2 sem atrasadas
    const lista = db.store.whatsapp_lembrete_tarefas.t1['98999990000'];
    expect(lista.itens.map(i => i.cod)).toEqual(['TF001', 'TF002']);
    expect(lista.expiraEm).toBe(6000 + 24 * 3600 * 1000);
  });

  it('fora da janela de 24h usa template configurável', async () => {
    const db = cenario();
    db.store.whatsapp_atividade = {};
    const enviados = [];
    await enviarLembretesTarefasAtrasadas({
      db, hoje: HOJE, agora: 6000,
      responder: async (para, msg, opts) => enviados.push({ para, msg, opts }),
      temModulo: () => true,
      tenantAtivo: () => true
    });
    expect(enviados[0].opts.tipo).toBe('template');
    expect(enviados[0].opts.templateName).toBe('lembrete_tarefas_atrasadas');
    expect(enviados[0].msg).not.toMatch(/[\n\t]/);
    expect(enviados[0].msg).not.toMatch(/ {2,}/);
    expect(enviados[0].msg).toContain('1) Rebocar parede casa 5');
    expect(enviados[0].msg).toContain('2) Pintar fachada');
    expect(enviados[0].msg).not.toContain('CONCLUIR');
  });

  it('tenant sem módulo ou inativo não recebe', async () => {
    const db = cenario();
    const enviados = [];
    await enviarLembretesTarefasAtrasadas({
      db, hoje: HOJE, agora: 6000,
      responder: async (...a) => enviados.push(a),
      temModulo: () => false,
      tenantAtivo: () => true
    });
    expect(enviados.length).toBe(0);
  });
});

describe('lembrete — fiação', () => {
  it('scheduled function diária às 8h America/Fortaleza', () => {
    expect(indexSrc).toContain('lembreteTarefasAtrasadas');
    expect(indexSrc).toMatch(/schedule:\s*'0 8 \* \* \*'/);
    expect(indexSrc).toContain("timeZone: 'America/Fortaleza'");
  });

  it('CONCLUIR é roteado no webhook e TAREFA grava lista numerada', () => {
    expect(indexSrc).toContain('detectarComandoConcluir(');
    expect(indexSrc).toContain('concluirPorNumeros(');
    expect(indexSrc).toContain('gravarListaNumerada(');
  });

  it('nó da lista numerada é deny-all nas rules', () => {
    expect(rules.rules.whatsapp_lembrete_tarefas['.read']).toBe(false);
    expect(rules.rules.whatsapp_lembrete_tarefas['.write']).toBe(false);
    expect(caminhoLista('t1', '+55 98 99999-0000')).toContain('whatsapp_lembrete_tarefas/t1/');
  });

  it('template: components dentro do objeto template (formato da Graph API)', () => {
    const trecho = indexSrc.slice(indexSrc.indexOf("tipo === 'template'"), indexSrc.indexOf("tipo === 'template'") + 500);
    expect(trecho).toMatch(/template:\s*\{[\s\S]*?components/);
  });
});
