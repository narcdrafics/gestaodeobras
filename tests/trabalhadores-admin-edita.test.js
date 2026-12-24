// tests/trabalhadores-admin-edita.test.js
// Regressão do resgate de 0b1cc15: admin edita trabalhador sem aprovação
// (encarregado/engenheiro/RH seguem desviados) e o saldo não herda
// registros de um código reaproveitado (filtro aposAdmissao).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const appSrc = read('public/js/app_core.js');
const uiSrc = read('public/js/aprovacoes_ui.js');

const trecho = (src, inicio, fim) => src.slice(src.indexOf(inicio), src.indexOf(fim, src.indexOf(inicio)));

describe('trabalhadores — admin edita sem aprovação', () => {
  it('saveTrabalhador só desvia/bloqueia quem requer aprovação', () => {
    const save = trecho(appSrc, 'async function saveTrabalhador(', 'async function editTrabalhador(');
    expect(save).toContain("typeof window.desviarParaAprovacao === 'function'");
    expect(save).toContain("typeof window.requerAprovacao === 'function' && window.requerAprovacao('trabalhadores')");
    // O bloqueio de edição fica dentro do desvio: admin não cai nele.
    const desvio = save.slice(save.indexOf("window.requerAprovacao('trabalhadores')"));
    expect(desvio).toContain('Alteração de cadastro exige aprovação');
    expect(desvio).toContain("'trabalhador_add'");
  });

  it('requerAprovacao cobre encarregado/engenheiro/RH — nunca admin/super_admin', () => {
    const requer = trecho(uiSrc, 'function requerAprovacao(', 'window.requerAprovacao');
    expect(requer).toContain("role === 'encarregado' || role === 'engenheiro' || role === 'rh'");
    // admin/super só aparecem na exceção de medição (nunca desviam);
    // nos demais módulos quem desvia é encarregado/engenheiro/RH.
    expect(requer).toContain("moduloId === 'medicoes'");
    expect(requer).toContain("role === 'admin' || role === 'super_admin'");
  });
});

describe('trabalhadores — saldo não herda código reaproveitado', () => {
  it('renderTrabalhadores filtra presença e pagamentos por aposAdmissao', () => {
    const render = trecho(appSrc, 'function renderTrabalhadores(', 'function getAlmocoWeekDates(');
    const bloco = render.length > 200 ? render : appSrc.slice(appSrc.indexOf('function renderTrabalhadores('), appSrc.indexOf('function renderTrabalhadores(') + 4000);
    expect(bloco).toContain('const aposAdmissao = (data) =>');
    expect(bloco).toContain('aposAdmissao(p.data)');
    expect(bloco).toContain('window.saldoDiarista(DB, t)');
  });

  it('aposAdmissao exclui registro anterior à admissão e mantém os demais', () => {
    const m = appSrc.match(/const aposAdmissao = \(data\) => ([^;]+);/);
    expect(m).toBeTruthy();
    const aposAdmissao = new Function('t', `return (data) => ${m[1]};`)({ admissao: '2026-12-01' });
    expect(aposAdmissao('2026-11-30')).toBe(false); // cadastro antigo, código reaproveitado
    expect(aposAdmissao('2026-12-01')).toBe(true);
    expect(aposAdmissao('2026-12-10')).toBe(true);
    expect(aposAdmissao(null)).toBe(true); // sem data, não exclui
    const semAdmissao = new Function('t', `return (data) => ${m[1]};`)({});
    expect(semAdmissao('2020-01-01')).toBe(true); // sem admissão, comportamento antigo
  });

  it('último pagamento no modal também respeita a admissão', () => {
    // Desde o resgate do destino do valor, o filtro vive em
    // finVinculadoAoTrabalhador (admissão incluída) e o modal o reutiliza.
    const edit = trecho(appSrc, 'async function editTrabalhador(', 'function savePresenca(');
    const bloco = edit.length > 200 ? edit : appSrc.slice(appSrc.indexOf('async function editTrabalhador('), appSrc.indexOf('async function editTrabalhador(') + 6000);
    expect(bloco).toContain('finVinculadoAoTrabalhador(f, t)');
    expect(bloco).toContain('entradasTrab.find(finEntradaPaga)');
    const helper = trecho(appSrc, 'function finVinculadoAoTrabalhador(', 'function finValorEntrada(');
    expect(helper).toContain('String(f.data) >= String(t.admissao)');
  });
});
