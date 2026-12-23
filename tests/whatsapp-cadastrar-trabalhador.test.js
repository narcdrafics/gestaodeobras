// WhatsApp — cadastrar trabalhador pelo bot (CONFIRMAR antes de salvar).
// Resgate do a201c1b + parte de functions do 0b1cc15, adaptado à main atual:
// o original gravava direto e só aceitava admin; agora admin grava direto
// após o CONFIRMAR e encarregado/engenheiro/RH geram solicitação
// `trabalhador_add` (fluxo de aprovações do painel). O código gerado não
// reaproveita códigos presentes em presença/financeiro (0b1cc15).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  extrairComandoTrabalhador,
  modoCadastroTrabalhador,
  montarDraftTrabalhador,
  montarPreviewTrabalhador,
  atualizarDraftTrabalhador,
  proximoCodigoTrabalhador,
  montarTrabalhadorSalvo
} from '../functions/whatsapp/trabalhador.js';
import {
  validarSolicitanteCadastro,
  confirmarCadastroTrabalhador,
  PRAZO_APROVACAO_MS
} from '../functions/whatsapp/fluxo-trabalhador.js';
import { tratarAcaoPendente } from '../functions/whatsapp/fluxo-tarefas.js';

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');

function criarDbFake(inicial = {}) {
  const dados = JSON.parse(JSON.stringify(inicial));
  const segmentos = caminho => String(caminho).split('/').filter(Boolean);
  let seqPush = 0;

  function ler(caminho) {
    let atual = dados;
    for (const parte of segmentos(caminho)) {
      if (atual == null) return null;
      atual = atual[parte];
    }
    return atual === undefined ? null : atual;
  }

  function escrever(caminho, valor) {
    const partes = segmentos(caminho);
    let atual = dados;
    for (let i = 0; i < partes.length - 1; i++) {
      if (typeof atual[partes[i]] !== 'object' || atual[partes[i]] === null) {
        atual[partes[i]] = {};
      }
      atual = atual[partes[i]];
    }
    atual[partes[partes.length - 1]] = valor;
  }

  function remover(caminho) {
    const partes = segmentos(caminho);
    let atual = dados;
    for (let i = 0; i < partes.length - 1; i++) {
      if (!atual || typeof atual[partes[i]] !== 'object') return;
      atual = atual[partes[i]];
    }
    delete atual[partes[partes.length - 1]];
  }

  return {
    dados,
    ref(caminho) {
      return {
        once: async () => ({ val: () => ler(caminho) }),
        set: async valor => escrever(caminho, valor),
        remove: async () => remover(caminho),
        push() {
          const key = `-push${++seqPush}`;
          return { key, set: async valor => escrever(`${caminho}/${key}`, valor) };
        },
        transaction: async (fn) => {
          const novo = fn(ler(caminho));
          if (novo === undefined) return { committed: false };
          escrever(caminho, novo);
          return { committed: true };
        }
      };
    }
  };
}

function criarResponder() {
  const mensagens = [];
  return {
    mensagens,
    responder: async (para, texto) => { mensagens.push({ para, texto }); }
  };
}

const OBRA = { cod: 'OB001', nome: 'Casa 5', status: 'Ativa' };

function draftDe(user, extras = {}) {
  return montarDraftTrabalhador({
    trabalhador: { nome: 'Maria Silva', funcao: 'servente', diaria: 150 },
    obra: OBRA,
    user,
    from: '11999999999',
    textoOriginal: 'adicionar trabalhador Maria Silva como servente na obra Casa 5',
    ...extras
  });
}

function bancoBase(extras = {}) {
  return criarDbFake({
    tenants: {
      t1: {
        trabalhadores: [{ cod: 'TR001', nome: 'João', status: 'Ativo' }],
        presenca: [{ trab: 'TR002', data: '2026-12-01' }],
        financeiro: [{ trab: 'TR005', forn: 'Antigo' }],
        aprovacoes: {},
        ...extras
      }
    },
    profiles: {
      uidEnc: { tenantId: 't1', role: 'encarregado', name: 'Encarregado' },
      uidEng: { tenantId: 't1', role: 'engenheiro', name: 'Engenheira' },
      uidRh: {
        tenantId: 't1', role: 'rh', name: 'RH',
        modulosPermitidos: { funcionarios: true, aprovacoes: true }
      },
      uidRhSemModulo: { tenantId: 't1', role: 'rh', name: 'RH sem módulo', modulosPermitidos: {} }
    }
  });
}

describe('WhatsApp — detecção local do comando de cadastro', () => {
  it('extrai nome, função e obra das sintaxes do original', () => {
    expect(extrairComandoTrabalhador('adicionar trabalhador Maria Silva como servente na obra Casa 5'))
      .toEqual({ nome: 'Maria Silva', funcao: 'servente', obra_nome: 'Casa 5' });
    expect(extrairComandoTrabalhador('cadastrar trabalhadora Maria, servente'))
      .toEqual({ nome: 'Maria', funcao: 'servente', obra_nome: null });
    expect(extrairComandoTrabalhador('TRABALHADOR teste'))
      .toEqual({ nome: 'teste', funcao: '', obra_nome: null });
    expect(extrairComandoTrabalhador('incluir um novo trabalhador chamado José'))
      .toMatchObject({ nome: 'José' });
  });

  it('não confunde conversa nem consulta com cadastro', () => {
    expect(extrairComandoTrabalhador('quantos trabalhadores tem hoje?')).toBeNull();
    expect(extrairComandoTrabalhador('o trabalhador Maria faltou')).toBeNull();
    expect(extrairComandoTrabalhador('fazer reboco no banheiro')).toBeNull();
    expect(extrairComandoTrabalhador('')).toBeNull();
  });

  it('define quem cadastra direto, quem solicita e quem não tem acesso', () => {
    expect(modoCadastroTrabalhador({ role: 'admin' })).toBe('direto');
    expect(modoCadastroTrabalhador({ role: 'super_admin' })).toBe('direto');
    expect(modoCadastroTrabalhador({ role: 'encarregado' })).toBe('aprovacao');
    expect(modoCadastroTrabalhador({ role: 'mestre' })).toBe('aprovacao');
    expect(modoCadastroTrabalhador({ role: 'engenheiro' })).toBe('aprovacao');
    expect(modoCadastroTrabalhador({ role: 'rh' })).toBe('aprovacao');
    expect(modoCadastroTrabalhador({ role: 'comprador' })).toBeNull();
    expect(modoCadastroTrabalhador({})).toBeNull();
    expect(modoCadastroTrabalhador(null)).toBeNull();
  });
});

describe('WhatsApp — prévia, edição e código', () => {
  it('prévia do admin pede confirmação e avisa que nada foi salvo', () => {
    const preview = montarPreviewTrabalhador(draftDe({ role: 'admin', nome: 'Ana' }));
    expect(preview).toContain('*Confirmar cadastro?*');
    expect(preview).toContain('Maria Silva');
    expect(preview).toContain('servente');
    expect(preview).toContain('Casa 5');
    expect(preview).toContain('Nada foi salvo ainda.');
    expect(preview).toContain('CONFIRMAR');
    expect(preview).toContain('CANCELAR');
  });

  it('prévia de quem solicita deixa claro que vai para aprovação', () => {
    const preview = montarPreviewTrabalhador(draftDe({ role: 'encarregado', uid: 'uidEnc' }));
    expect(preview).toContain('aprovação');
    expect(preview).toContain('Nada foi cadastrado ainda');
  });

  it('EDITAR troca nome/função mantendo a obra', () => {
    const draft = draftDe({ role: 'admin' });
    const atualizado = atualizarDraftTrabalhador(draft, 'Maria Souza como pedreira');
    expect(atualizado).toMatchObject({ nome: 'Maria Souza', funcao: 'pedreira', obra: 'OB001' });
    expect(atualizarDraftTrabalhador(draft, '   ')).toBeNull();
  });

  it('código não reaproveita código de presença/financeiro (0b1cc15)', () => {
    // TR001 cadastrado, TR002 só na presença, TR005 só no financeiro.
    expect(proximoCodigoTrabalhador(
      [{ cod: 'TR001' }], ['TR002', 'TR005']
    )).toBe('TR006');
    expect(proximoCodigoTrabalhador([], [])).toBe('TR001');
    expect(proximoCodigoTrabalhador({ a: { cod: 'TR007' } }, [{ trab: 'TR003' }])).toBe('TR008');
  });

  it('registro nasce igual ao do painel, com admissão de hoje', () => {
    const t = montarTrabalhadorSalvo(draftDe({ role: 'admin', nome: 'Ana' }), {
      user: { nome: 'Ana' }, hoje: '2026-12-12', cod: 'TR006'
    });
    expect(t).toMatchObject({
      cod: 'TR006', nome: 'Maria Silva', funcao: 'servente', vinculo: 'Informal',
      obras: 'OB001', diaria: 150, status: 'Ativo', admissao: '2026-12-12',
      origem: 'WhatsApp', criadoPor: 'Ana'
    });
  });
});

describe('WhatsApp — validação do solicitante', () => {
  it('admin passa direto; papel sem acesso é recusado', async () => {
    const db = bancoBase();
    await expect(validarSolicitanteCadastro({
      db, tenantId: 't1', user: { role: 'admin' }, obraCod: 'OB001'
    })).resolves.toMatchObject({ ok: true, modo: 'direto' });
    await expect(validarSolicitanteCadastro({
      db, tenantId: 't1', user: { role: 'comprador', uid: 'x' }, obraCod: 'OB001'
    })).resolves.toMatchObject({ ok: false, motivo: 'sem_autoridade' });
    await expect(validarSolicitanteCadastro({
      db, tenantId: 't1', user: null, obraCod: 'OB001'
    })).resolves.toMatchObject({ ok: false });
  });

  it('RH precisa do módulo Funcionários (mesma trava das rules)', async () => {
    const db = bancoBase();
    await expect(validarSolicitanteCadastro({
      db, tenantId: 't1', user: { role: 'rh', uid: 'uidRh' }, obraCod: 'OB001'
    })).resolves.toMatchObject({ ok: true, modo: 'aprovacao', uid: 'uidRh' });
    await expect(validarSolicitanteCadastro({
      db, tenantId: 't1', user: { role: 'rh', uid: 'uidRhSemModulo' }, obraCod: 'OB001'
    })).resolves.toMatchObject({ ok: false, motivo: 'sem_modulo_funcionarios' });
  });

  it('solicitante sem uid não gera aprovação (auto-aprovação F2)', async () => {
    const db = bancoBase();
    await expect(validarSolicitanteCadastro({
      db, tenantId: 't1', user: { role: 'encarregado' }, obraCod: 'OB001'
    })).resolves.toMatchObject({ ok: false, motivo: 'sem_uid' });
  });
});

describe('WhatsApp — CONFIRMAR grava ou solicita, CANCELAR não grava', () => {
  function bancoComDraft(user) {
    const db = bancoBase();
    db.dados.tarefas_pendentes = {
      t1: { '11999999999': { ...draftDe(user), criadoEm: Date.now() } }
    };
    return db;
  }

  function argumentos(db, user, acao, responder) {
    return {
      db, tenantId: 't1', from: '11999999999', user, acao, responder,
      phoneId: '11999999999',
      podeRegistrarEscrita: async () => ({ ok: true }),
      hoje: '2026-12-12'
    };
  }

  it('admin: CONFIRMAR cadastra com código sem colisão e limpa o rascunho', async () => {
    const user = { role: 'admin', nome: 'Ana', uid: 'uidAdmin' };
    const db = bancoComDraft(user);
    const { mensagens, responder } = criarResponder();

    // Antes do CONFIRMAR, nada gravado.
    expect(db.dados.tenants.t1.trabalhadores).toHaveLength(1);

    const tratado = await tratarAcaoPendente(argumentos(
      db, user, { acao: 'confirmar', forte: true }, responder
    ));

    expect(tratado).toBe(true);
    const lista = db.dados.tenants.t1.trabalhadores;
    expect(lista).toHaveLength(2);
    // TR002 (presença) e TR005 (financeiro) não são reaproveitados.
    expect(lista[1]).toMatchObject({
      cod: 'TR006', nome: 'Maria Silva', funcao: 'servente', obras: 'OB001',
      status: 'Ativo', admissao: '2026-12-12', origem: 'WhatsApp'
    });
    expect(db.dados.tarefas_pendentes.t1['11999999999']).toBeUndefined();
    expect(mensagens[0].texto).toContain('*Trabalhador cadastrado!*');
    expect(mensagens[0].texto).toContain('TR006');
  });

  it('encarregado: CONFIRMAR gera solicitação trabalhador_add, sem cadastrar', async () => {
    const user = { role: 'encarregado', nome: 'Encarregado', uid: 'uidEnc' };
    const db = bancoComDraft(user);
    const { mensagens, responder } = criarResponder();
    const antes = Date.now();

    await tratarAcaoPendente(argumentos(
      db, user, { acao: 'confirmar', forte: true }, responder
    ));

    expect(db.dados.tenants.t1.trabalhadores).toHaveLength(1);
    const aprovacoes = Object.values(db.dados.tenants.t1.aprovacoes);
    expect(aprovacoes).toHaveLength(1);
    expect(aprovacoes[0]).toMatchObject({
      tipo: 'trabalhador_add',
      status: 'pendente',
      solicitadoPor: 'uidEnc',
      descricao: 'Incluir trabalhador Maria Silva (TR006)',
      alvo: 'TR006',
      origem: 'WhatsApp'
    });
    expect(aprovacoes[0].payload.trabalhador).toMatchObject({
      cod: 'TR006', nome: 'Maria Silva', obras: 'OB001', admissao: '2026-12-12'
    });
    expect(aprovacoes[0].payload.obra).toBe('OB001');
    expect(aprovacoes[0].expiraEm - aprovacoes[0].solicitadoEm).toBe(PRAZO_APROVACAO_MS);
    expect(aprovacoes[0].solicitadoEm).toBeGreaterThanOrEqual(antes);
    expect(mensagens[0].texto).toContain('Solicitação enviada para aprovação');
  });

  it('engenheiro e RH com módulo também solicitam; RH sem módulo é recusado', async () => {
    for (const user of [
      { role: 'engenheiro', uid: 'uidEng' },
      { role: 'rh', uid: 'uidRh' }
    ]) {
      const db = bancoBase();
      const resultado = await confirmarCadastroTrabalhador({
        db, tenantId: 't1', draft: draftDe(user), user, hoje: '2026-12-12'
      });
      expect(resultado.ok).toBe(true);
      expect(Object.values(db.dados.tenants.t1.aprovacoes)).toHaveLength(1);
      expect(db.dados.tenants.t1.trabalhadores).toHaveLength(1);
    }

    const db = bancoBase();
    const user = { role: 'rh', uid: 'uidRhSemModulo' };
    const resultado = await confirmarCadastroTrabalhador({
      db, tenantId: 't1', draft: draftDe(user), user, hoje: '2026-12-12'
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.mensagem).toContain('módulo Funcionários');
    expect(Object.values(db.dados.tenants.t1.aprovacoes)).toHaveLength(0);
  });

  it('CANCELAR descarta o rascunho sem gravar nem solicitar', async () => {
    const user = { role: 'admin', nome: 'Ana', uid: 'uidAdmin' };
    const db = bancoComDraft(user);
    const { mensagens, responder } = criarResponder();

    await tratarAcaoPendente(argumentos(
      db, user, { acao: 'cancelar', forte: true }, responder
    ));

    expect(db.dados.tenants.t1.trabalhadores).toHaveLength(1);
    expect(Object.values(db.dados.tenants.t1.aprovacoes)).toHaveLength(0);
    expect(db.dados.tarefas_pendentes.t1['11999999999']).toBeUndefined();
    expect(mensagens[0].texto).toContain('Cadastro descartado');
  });

  it('EDITAR ajusta nome/função e mostra a prévia de novo, sem gravar', async () => {
    const user = { role: 'admin', nome: 'Ana', uid: 'uidAdmin' };
    const db = bancoComDraft(user);
    const { mensagens, responder } = criarResponder();

    await tratarAcaoPendente(argumentos(
      db, user,
      { acao: 'editar', forte: true, novaDescricao: 'Maria Souza como pedreira' },
      responder
    ));

    expect(db.dados.tenants.t1.trabalhadores).toHaveLength(1);
    expect(db.dados.tarefas_pendentes.t1['11999999999']).toMatchObject({
      tipo: 'trabalhador', nome: 'Maria Souza', funcao: 'pedreira', obra: 'OB001'
    });
    expect(mensagens[0].texto).toContain('Confirmar cadastro?');
    expect(mensagens[0].texto).toContain('Maria Souza');
  });

  it('nome já cadastrado não duplica', async () => {
    const db = bancoBase();
    const user = { role: 'admin', nome: 'Ana', uid: 'uidAdmin' };
    const draft = draftDe(user);
    draft.nome = 'joão';
    const resultado = await confirmarCadastroTrabalhador({
      db, tenantId: 't1', draft, user, hoje: '2026-12-12'
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.mensagem).toContain('já está cadastrado');
    expect(db.dados.tenants.t1.trabalhadores).toHaveLength(1);
  });
});

describe('WhatsApp — fiação no webhook', () => {
  it('detecção local, prompt do GPT e whitelist conhecem a intenção', () => {
    expect(indexSrc).toContain("require('./whatsapp/trabalhador')");
    expect(indexSrc).toContain('extrairComandoTrabalhador(txt)');
    expect(indexSrc).toContain('"cadastrar_trabalhador"');
    expect(indexSrc).toContain(
      "'lancar_ponto', 'criar_tarefa', 'cadastrar_trabalhador', 'lancar_financeiro', 'consultar', 'consultar_ponto'"
    );
    expect(indexSrc).toContain('dados.trabalhador?.obra_nome');
  });

  it('handler salva rascunho + prévia; nada é gravado direto no webhook', () => {
    expect(indexSrc).toContain("dados.intencao === 'cadastrar_trabalhador'");
    expect(indexSrc).toContain('montarDraftTrabalhador');
    expect(indexSrc).toContain('montarPreviewTrabalhador(draft)');
    expect(indexSrc).toContain('validarSolicitanteCadastro');
    // A gravação direta do original não voltou: quem grava é o fluxo,
    // depois do CONFIRMAR.
    expect(indexSrc).not.toContain('trabRef.set');
    expect(indexSrc).not.toContain("db.ref(`tenants/${tenantId}/trabalhadores`).set");
  });

  it('portão de escrita só abre para encarregado neste cadastro', () => {
    expect(indexSrc).toContain('cadastroTrabalhador: true');
    expect(indexSrc).toContain("opcoes.cadastroTrabalhador === true && papel === 'encarregado'");
    // Escrita geral do bot segue o módulo bot_whatsapp da matriz
    // (padrão: engenheiro/RH; encarregado só nas exceções acima).
    expect(indexSrc).toContain("moduloPermissaoEfetivo(papel, 'bot_whatsapp'");
  });
});
