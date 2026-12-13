// Cartões vazios no celular — Presença (Registros) e Orçamento (Serviços).
//
// O Tony gravou a página Presença no Android (~360px): cada registro virava
// um cartão mostrando SÓ o rótulo "DATA / LOCAL" e o corpo vazio — sem data,
// sem profissional, sem nenhum valor — e a lista de Serviços contratados
// (Orçamento) tinha o mesmo problema de cartões vazios.
//
// Causa (a mesma armadilha que o fix de tabelas já documentou para
// Tarefas/MovEstoque/Super admin): as duas tabelas vivem dentro de
// `.table-wrap > .table-responsive`, e `.table-responsive table` tem
// `min-width: 720px` sem nenhum reset mobile — Dashboard e Hoje já têm
// `min-width: 0` no mobile, Presença e Orçamento não tinham. As regras
// globais "RESPONSIVE CARDS" (max-width: 768px) transformam cada linha em
// card de 100% — 100% de uma tabela de 720px. O card fica com 720px de
// largura dentro do wrapper com overflow-x:auto: o rótulo aparece à
// esquerda e o valor (alinhado à direita, após o padding-left de 45%)
// cai fora da tela, e o cartão parece vazio. No Orçamento era pior: as
// linhas nem tinham `data-label`, então nem rótulo aparecia.
//
// Correção: reset `min-width: 0` no mobile para as duas tabelas (mesmo
// padrão de Dashboard/Hoje), e `data-label` nas linhas de serviço do
// Orçamento para os cartões mostrarem rótulo + valor. O quadro semanal
// (.presence-board) já tem reset próprio e continua como tabela.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('public/css/app.css');
const appCore = read('public/js/app_core.js');
const presencaHtml = read('public/pages/presenca.html');
const orcamentoHtml = read('public/pages/orcamento.html');

// Trecho do CSS a partir de um bloco @media (max-width: 768px) que contém
// o seletor dado (o arquivo tem vários blocos 768px).
function blocoMobile768Com(seletor) {
  const partes = css.split('@media (max-width: 768px)');
  const achado = partes.find((p) => p.includes(seletor));
  expect(achado, `bloco @media 768px com ${seletor} existe no CSS`).toBeDefined();
  return achado;
}

describe('cartões no celular — Presença e Orçamento têm min-width: 0', () => {
  it('a origem do problema existe: .table-responsive impõe min-width: 720px à tabela', () => {
    expect(css).toMatch(/\.table-responsive\s+table\s*\{\s*min-width:\s*720px/);
    expect(presencaHtml).toMatch(/<div class="table-responsive">[\s\S]*?<tbody id="pres-tbody">/);
    expect(orcamentoHtml).toMatch(/<div class="table-responsive">[\s\S]*?<tbody id="orc-tbody">/);
  });

  it('Presença: a tabela de Registros vira card de 100% no mobile (min-width: 0)', () => {
    const bloco = blocoMobile768Com('.presenca-page .table-wrap table');
    expect(bloco).toMatch(/\.presenca-page\s+\.table-wrap\s+table[\s\S]{0,200}?min-width:\s*0/);
  });

  it('Orçamento: a tabela de Serviços vira card de 100% no mobile (min-width: 0)', () => {
    const bloco = blocoMobile768Com('.orcamento-page .table-wrap table');
    expect(bloco).toMatch(/\.orcamento-page\s+\.table-wrap\s+table[\s\S]{0,200}?min-width:\s*0/);
  });

  it('o quadro semanal continua como tabela no mobile, com largura própria (não vira card)', () => {
    // Desde 13/12/2026 o quadro tem largura real de 582px e rola dentro
    // do contêiner (padrão Almoços); a regra genérica de cards o exclui.
    expect(css).toMatch(/\.presenca-page\s+\.presence-board\s*\{\s*display:\s*table;[^}]*min-width:\s*582px/);
    expect(css).toContain('.presenca-page .table-wrap table:not(.presence-board)');
  });

  it('Presença: as linhas de detalhe continuam com data-label (rótulo do card)', () => {
    for (const label of ['Data / Local', 'Profissional', 'Horários', 'Horas (N+E)', 'Status', 'Valor Total', 'Pgto', 'Saldo']) {
      expect(appCore).toContain(`data-label="${label}"`);
    }
  });

  it('Orçamento: as linhas de serviço agora têm data-label igual às colunas do thead', () => {
    for (const label of ['Etapa / Subetapa', 'Serviço', 'Empreiteiro', 'Unid.', 'Qtd. Prev.', 'Vl. Unit.', 'Previsto', 'Medido', 'Pago', 'A pagar', '% exec.']) {
      expect(appCore).toContain(`data-label="${label}"`);
    }
    // O rótulo tem de estar na linha de serviço (.orc-service), não só em outro lugar.
    const i = appCore.indexOf('class="orc-service"');
    expect(i, 'template da linha .orc-service existe').toBeGreaterThan(-1);
    const trecho = appCore.slice(i, i + 1500);
    expect(trecho).toMatch(/data-label="Serviço"/);
    expect(trecho).toMatch(/data-label="A pagar"/);
  });

  it('Presença: o agrupamento Por Peão continua com cabeçalho expansível e linhas recolhidas', () => {
    expect(appCore).toContain('group-header');
    expect(appCore).toContain('grp-pres-${idx}');
    expect(appCore).toContain('class="${cls}"');
    expect(appCore).toContain('style="display:none; transition: all 0.3s"');
    expect(appCore).toContain('toggleGroup');
  });
});
