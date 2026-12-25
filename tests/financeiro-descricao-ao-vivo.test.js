// Financeiro: descricao interna de lancamento automatico resolve ao vivo
// da origem vinculada (print do Tony, 25/12/2026: renomeou descricao/nomes
// no Orcamento e o Financeiro seguiu mostrando o snapshot da medicao).
// Descricao editada a mao manda; origem apagada mantem o ultimo texto;
// totais e compensacao nao mudam ao centavo.
import { describe, it, expect } from 'vitest';
import {
  buildFinanceEntries, buildObraReport, adiantamentoPendente,
  previewCompensacaoMedicao
} from './utils_wrapper.js';

const contexto = (db) => ({
  orcamento: db.orcamento || [],
  trabalhadores: db.trabalhadores || [],
  obras: db.obras || []
});

const entradas = (db) => buildFinanceEntries(
  db.financeiro || [], db.presenca || [], db.medicao || [], db.almocos || [],
  contexto(db));

const dbEdmilson = ({ renomeado = true } = {}) => ({
  obras: [{ cod: 'OB1', nome: 'Timbumba', status: 'Em andamento' }],
  orcamento: [{
    id: 'svc-banheiro', obra: 'OB1',
    etapa: renomeado ? 'Acabamento' : 'Revestimentos',
    desc: renomeado ? 'Revestimento banheiros suíte' : 'Banheiros',
    empreiteiro: renomeado ? 'Edmilson Sousa' : 'Edmilson',
    qtd: 64, unid: 'm²', vunit: 30, vtotal: 1920
  }],
  financeiro: [{
    obra: 'OB1', etapa: 'Revestimentos', tipo: 'Adiantamento',
    desc: 'Adiantamento — Edmilson', forn: 'Edmilson', destino: 'emp:Edmilson',
    data: '2026-12-03', real: 600, prev: 600, status: 'Pago', valpago: 600
  }],
  presenca: [],
  medicao: [{
    obra: 'OB1', etapa: 'Revestimentos', servico: 'Banheiros',
    serviceId: 'svc-banheiro', equipe: 'Edmilson', semana: '2026-12-10',
    qprev: 64, qreal: 64, vunit: 30, vtotal: 1920,
    pgtoStatus: 'Parcial', valpago: 1500, aprovacao: 'Aprovada'
  }],
  almocos: [],
  trabalhadores: []
});

describe('financeiro — descricao ao vivo da origem vinculada', () => {
  it('renomear descricao, etapa e empreiteiro no orcamento reflete na medicao', () => {
    const { all } = entradas(dbEdmilson());
    const medicao = all.find(e => e.source === 'med');
    expect(medicao.desc).toBe('Revestimento banheiros suíte');
    expect(medicao.etapa).toBe('Acabamento');
    expect(medicao.benef).toBe('Edmilson Sousa');
    expect(medicao.forn).toBe('Edmilson Sousa');
    // Snapshot gravado nao e reescrito: a resolucao e so na leitura.
    expect(dbEdmilson().medicao[0].servico).toBe('Banheiros');
  });

  it('adiantamento do nome antigo agrupa sob o nome atual e a descricao gerada acompanha', () => {
    const { all } = entradas(dbEdmilson());
    const adiantamento = all.find(e => e.categoria === 'adiantamento');
    expect(adiantamento.benef).toBe('Edmilson Sousa');
    expect(adiantamento.desc).toBe('Adiantamento — Edmilson Sousa');
  });

  it('renomear nao muda total, caixa, a pagar nem compensavel', () => {
    const antes = entradas(dbEdmilson({ renomeado: false }));
    const depois = entradas(dbEdmilson({ renomeado: true }));
    expect(depois.kpis).toEqual(antes.kpis);
    expect(depois.byCategory.empreiteiro).toEqual(antes.byCategory.empreiteiro);
    expect(depois.byCategory.adiantamento).toEqual(antes.byCategory.adiantamento);
    const medAntes = antes.all.find(e => e.source === 'med');
    const medDepois = depois.all.find(e => e.source === 'med');
    expect(medDepois.compensavel).toBe(medAntes.compensavel);
    expect(medDepois.pendente).toBe(medAntes.pendente);
    expect(medDepois.jaPago).toBe(medAntes.jaPago);
  });

  it('compensacao segue encontrando o adiantamento do nome antigo', () => {
    const db = dbEdmilson();
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson Sousa')).toBe(600);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(600);
    // excludeIdx: a previa e da propria medicao existente; sem ele a copia
    // contaria como medicao nova e a original reservaria a falta dela
    // (420) na fila, sobrando 180 dos 600 (regra parcial-compensa).
    const previa = previewCompensacaoMedicao(db, {
      ...db.medicao[0], pgtoStatus: 'Pendente', valpago: 0
    }, { excludeIdx: 0 });
    expect(previa.compensado).toBe(600);
    expect(previa.liquido).toBe(1320);
  });

  it('descricao editada a mao no lancamento continua mandando', () => {
    const db = dbEdmilson();
    db.financeiro.push({
      obra: 'OB1', etapa: 'Revestimentos', tipo: 'Empreiteiro',
      desc: 'Pagamento combinado do banheiro', forn: 'Edmilson',
      serviceId: 'svc-banheiro', data: '2026-12-11',
      real: 100, prev: 100, status: 'Pago', valpago: 100
    }, {
      obra: 'OB1', tipo: 'Adiantamento', desc: 'Adiantamento — Edmilson (pix da sexta)',
      forn: 'Edmilson', destino: 'emp:Edmilson', data: '2026-12-12',
      real: 50, prev: 50, status: 'Pago', valpago: 50
    }, {
      obra: 'OB1', tipo: 'Material', desc: 'Argamassa AC3 (compra do Tony)',
      forn: 'Casa do Construtor', data: '2026-12-12',
      real: 80, prev: 80, status: 'Pago', valpago: 80
    });
    const { all } = entradas(db);
    expect(all.find(e => e.desc.includes('Pagamento combinado')).desc)
      .toBe('Pagamento combinado do banheiro');
    expect(all.find(e => e.desc.includes('pix da sexta')).desc)
      .toBe('Adiantamento — Edmilson (pix da sexta)');
    expect(all.find(e => e.categoria === 'material').desc)
      .toBe('Argamassa AC3 (compra do Tony)');
    // Beneficiario vinculado resolve ao vivo mesmo com descricao manual.
    expect(all.find(e => e.desc.includes('Pagamento combinado')).benef)
      .toBe('Edmilson Sousa');
  });

  it('origem apagada mantem o ultimo texto conhecido, nunca vazio', () => {
    const db = dbEdmilson();
    db.orcamento = [];
    const { all } = entradas(db);
    const medicao = all.find(e => e.source === 'med');
    expect(medicao.desc).toBe('Banheiros');
    expect(medicao.etapa).toBe('Revestimentos');
    expect(medicao.benef).toBe('Edmilson');
    const adiantamento = all.find(e => e.categoria === 'adiantamento');
    expect(adiantamento.desc).toBe('Adiantamento — Edmilson');
    expect(adiantamento.benef).toBe('Edmilson');
  });

  it('medicao legada sem serviceId resolve pela chave unica do orcamento', () => {
    const db = dbEdmilson();
    delete db.medicao[0].serviceId;
    db.orcamento[0].desc = 'Banheiros';
    db.orcamento[0].etapa = 'Revestimentos';
    const medicao = entradas(db).all.find(e => e.source === 'med');
    expect(medicao.desc).toBe('Banheiros');
    expect(medicao.benef).toBe('Edmilson Sousa');
  });

  it('diarista, CLT e almoco vinculados por codigo mostram nome/funcao atuais', () => {
    const db = {
      obras: [{ cod: 'OB1', nome: 'Timbumba' }],
      orcamento: [],
      trabalhadores: [
        { cod: 'TR1', nome: 'Valdenir Santos', funcao: 'Pedreiro', status: 'Ativo' },
        { cod: 'TR2', nome: 'Maria Clara', funcao: 'Mestre', vinculo: 'CLT', salarioBase: 3000, status: 'Ativo' }
      ],
      presenca: [{
        data: '2026-12-22', obra: 'OB1', trab: 'TR1', nome: 'Valdenir',
        funcao: 'Ajudante', presenca: 'Presente', total: 70, pgtoStatus: 'Pendente'
      }],
      financeiro: [
        {
          obra: 'OB1', tipo: 'Adiantamento', desc: 'Adiantamento — Valdenir',
          forn: 'Valdenir', trab: 'TR1', destino: 'trab:TR1',
          data: '2026-12-23', real: 500, prev: 500, status: 'Pago', valpago: 500,
          pagamentoDiarista: true
        },
        {
          obra: 'Geral', tipo: 'CLT', desc: 'Fechamento CLT 12/2026',
          forn: 'Maria', trab: 'TR2', data: '2026-12-31',
          real: 3000, prev: 3000, status: 'Pago', valpago: 3000,
          cltCompetencia: '2026-12', cltDetalhe: { liquido: 2700, custoMes: 3000, provisoes: { total: 0 } }
        }
      ],
      medicao: [],
      almocos: [{
        data: '2026-12-22', obra: 'OB1', empreiteiro: 'Valdenir', trab: 'TR1',
        qtd: 1, vunit: 20, vtotal: 20, pgtoStatus: 'Pendente'
      }]
    };
    const { all } = entradas(db);
    const presenca = all.find(e => e.source === 'pre');
    expect(presenca.desc).toBe('Valdenir Santos');
    expect(presenca.benef).toBe('Valdenir Santos');
    expect(presenca.funcao).toBe('Pedreiro');
    const adiantamento = all.find(e => e.pagamentoDiarista);
    expect(adiantamento.benef).toBe('Valdenir Santos');
    expect(adiantamento.desc).toBe('Adiantamento — Valdenir Santos');
    const clt = all.find(e => e.categoria === 'clt');
    expect(clt.benef).toBe('Maria Clara');
    expect(clt.desc).toBe('Fechamento CLT 12/2026');
    const almoco = all.find(e => e.source === 'alm');
    expect(almoco.desc).toBe('Valdenir Santos');
    expect(almoco.benef).toBe('Valdenir Santos');
  });

  it('relatorio da obra usa a descricao atual na entrada e na medicao listada', () => {
    const relatorio = buildObraReport(dbEdmilson(), 'OB1', { hoje: '2026-12-25' });
    expect(relatorio.entradas.find(e => e.source === 'med').desc)
      .toBe('Revestimento banheiros suíte');
    expect(relatorio.medicoes[0].servico).toBe('Revestimento banheiros suíte');
    expect(relatorio.medicoes[0].etapa).toBe('Acabamento');
    expect(relatorio.medicoes[0].equipe).toBe('Edmilson Sousa');
  });

  it('busca pelo nome novo encontra descricao, beneficiario e etapa atuais', () => {
    const { all } = entradas(dbEdmilson());
    const hay = all.map(e => [e.desc, e.benef, e.forn, e.etapa].join(' '))
      .join(' ').toLowerCase();
    expect(hay).toContain('revestimento banheiros suíte');
    expect(hay).toContain('edmilson sousa');
    expect(hay).toContain('acabamento');
  });
});
