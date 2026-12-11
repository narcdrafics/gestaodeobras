// tests/presenca-massa-lista-totais.test.js
// Presença em massa: cada linha da lista mostra função, diária (da ficha do
// trabalhador) e o total que ele receberia com as horas/status do formulário
// (prévia por trabalhador, regra única — calcCustoPresenca). O save já
// calculava o total por trabalhador (fix/presenca-massa-total-por-trabalhador,
// 2026-12-08); faltava a lista mostrar isso antes de salvar.
// Casos da auditoria: João R$ 70 + Maria R$ 120 em massa com total único
// R$ 70 → Maria era salva com R$ 70; agora cada um vê (e recebe) o seu.
// (fix/ux-presenca-massa-hora-extra)
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calcCustoPresenca, fmt } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');
const modalHtml = fs.readFileSync(path.join(root, 'public/modals/modal-presenca.html'), 'utf8');

const codigoLista = appSrc.slice(
  appSrc.indexOf('function filterTrabByObra() {'),
  appSrc.indexOf('function fillTrabInfo() {')
);
const codigoTotais = appSrc.slice(
  appSrc.indexOf('function atualizarTotaisMassa() {'),
  appSrc.indexOf('function fillTrabInfo() {')
);

function carregarLista({ trabalhadores, obra = 'OB1' } = {}) {
  const els = {};
  const mk = (id) => {
    if (!els[id]) els[id] = { value: '', innerHTML: '', style: {} };
    return els[id];
  };
  mk('pr-obra').value = obra;
  const DB = { trabalhadores };
  const fakeWindow = { DB, trabNaObra: () => true };
  const chamadas = [];
  const document = {
    getElementById: (id) => mk(id),
    querySelectorAll: () => [],
  };
  const fabrica = new Function(
    'document', 'window', 'DB', 'trabalhadoresDaObraTela', 'fillTrabInfo', 'fmt', 'calcCustoPresenca',
    codigoLista + '\nreturn { filterTrabByObra, atualizarTotaisMassa };'
  );
  const api = fabrica(
    document, fakeWindow, DB,
    (codigo) => trabalhadores.filter(t => String(t.obras || '').split(',').map(s => s.trim()).includes(codigo)),
    () => chamadas.push('fillTrabInfo'),
    fmt, calcCustoPresenca
  );
  return { ...api, els, chamadas };
}

function carregarTotais({ trabalhadores, campos = {} }) {
  const valores = { 'pr-presenca': 'Presente', 'pr-hnorm': '8', 'pr-hextra': '0', ...campos };
  const spans = trabalhadores.map(t => ({ dataset: { cod: t.cod }, textContent: '' }));
  const DB = { trabalhadores };
  const fakeWindow = { DB };
  const document = {
    getElementById: (id) => ({ value: valores[id] ?? '' }),
    querySelectorAll: (sel) => (sel === '.pr-massa-total' ? spans : []),
  };
  const fabrica = new Function(
    'document', 'window', 'DB', 'fmt', 'calcCustoPresenca',
    codigoTotais + '\nreturn { atualizarTotaisMassa };'
  );
  const api = fabrica(document, fakeWindow, DB, fmt, calcCustoPresenca);
  return { atualizarTotaisMassa: api.atualizarTotaisMassa, spans, valores };
}

const joao = { cod: 'J1', nome: 'João', funcao: 'Servente', vinculo: 'CLT', diaria: 70, obras: 'OB1', status: 'Ativo' };
const maria = { cod: 'M1', nome: 'Maria', funcao: 'Pedreira', vinculo: 'CLT', diaria: 120, obras: 'OB1', status: 'Ativo' };

describe('lista em massa: função, diária e total por trabalhador', () => {
  it('cada linha mostra função e diária da ficha (não só o nome)', () => {
    const { filterTrabByObra, els } = carregarLista({ trabalhadores: [joao, maria] });

    filterTrabByObra();

    const html = els['pr-lista-trabs-massa'].innerHTML;
    expect(html).toContain('João');
    expect(html).toContain('Servente');
    expect(html).toContain('R$ 70,00');
    expect(html).toContain('Maria');
    expect(html).toContain('Pedreira');
    expect(html).toContain('R$ 120,00');
    expect(html).toContain('pr-massa-total');
    expect(html).toContain('data-cod="J1"');
    expect(html).toContain('data-cod="M1"');
  });

  it('sem trabalhador na obra mostra a mensagem de lista vazia', () => {
    const { filterTrabByObra, els } = carregarLista({ trabalhadores: [] });

    filterTrabByObra();

    expect(els['pr-lista-trabs-massa'].innerHTML).toContain('Nenhum funcionário ativo na obra.');
  });
});

describe('atualizarTotaisMassa: prévia do total por trabalhador', () => {
  it('caso da auditoria: 8h Presente, João 70 → R$ 70,00; Maria 120 → R$ 120,00', () => {
    const { atualizarTotaisMassa, spans } = carregarTotais({ trabalhadores: [joao, maria] });

    atualizarTotaisMassa();

    expect(spans[0].textContent).toBe('R$ 70,00');
    expect(spans[1].textContent).toBe('R$ 120,00');
  });

  it('meio período: metade da diária de cada um', () => {
    const { atualizarTotaisMassa, spans } = carregarTotais({
      trabalhadores: [joao, maria], campos: { 'pr-presenca': 'Meio período', 'pr-hnorm': '4' },
    });

    atualizarTotaisMassa();

    expect(spans[0].textContent).toBe('R$ 35,00');
    expect(spans[1].textContent).toBe('R$ 60,00');
  });

  it('com 2h extras: extra calculada com a diária de cada um', () => {
    const { atualizarTotaisMassa, spans } = carregarTotais({
      trabalhadores: [joao, maria], campos: { 'pr-hextra': '2' },
    });

    atualizarTotaisMassa();

    // João: 70 + 2*(70/8)*1,5 = 96,25; Maria: 120 + 2*(120/8)*1,5 = 165.
    expect(spans[0].textContent).toBe('R$ 96,25');
    expect(spans[1].textContent).toBe('R$ 165,00');
  });

  it('informal não soma hora extra na prévia', () => {
    const vicenteInformal = { cod: 'V2', nome: 'Vicente', funcao: 'Pedreiro', vinculo: 'Informal', diaria: 120, obras: 'OB1', status: 'Ativo' };
    const { atualizarTotaisMassa, spans } = carregarTotais({
      trabalhadores: [joao, vicenteInformal], campos: { 'pr-hextra': '2' },
    });

    atualizarTotaisMassa();

    expect(spans[0].textContent).toBe('R$ 96,25');
    expect(spans[1].textContent).toBe('R$ 120,00');
  });

  it('a prévia acompanha a mudança das horas extras', () => {
    const { atualizarTotaisMassa, spans, valores } = carregarTotais({ trabalhadores: [joao, maria] });

    atualizarTotaisMassa();
    expect(spans[0].textContent).toBe('R$ 70,00');

    valores['pr-hextra'] = '2';
    atualizarTotaisMassa();
    expect(spans[0].textContent).toBe('R$ 96,25');
    expect(spans[1].textContent).toBe('R$ 165,00');
  });

  it('falta zera a prévia de todos', () => {
    const { atualizarTotaisMassa, spans } = carregarTotais({
      trabalhadores: [joao, maria], campos: { 'pr-presenca': 'Falta' },
    });

    atualizarTotaisMassa();

    expect(spans[0].textContent).toBe('R$ 0,00');
    expect(spans[1].textContent).toBe('R$ 0,00');
  });
});

describe('modal de presença: regra do total escrita no formulário', () => {
  it('exibe a regra do total e o aviso de cálculo por trabalhador em massa', () => {
    expect(modalHtml).toContain('Regra do total');
    expect(modalHtml).toContain('meio período paga metade');
    expect(modalHtml).toContain('Em massa, o total é calculado por trabalhador');
  });
});
