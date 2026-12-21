import { describe, it, expect } from 'vitest';
import {
  montarMensagemLembrete,
  montarParametroTemplate
} from '../functions/whatsapp/lembrete-tarefas.js';

// Formatação compacta do lembrete (21/12/2026), a partir do print real
// da mensagem entregue às 13:09: parâmetro achatado repetindo
// "(Timbumba · sem prazo há X dias)" em cada item.
const OBRAS = [
  { cod: 'OB001', nome: 'Timbumba', status: 'ativa' },
  { cod: 'OB002', nome: 'Obra Pindaí', status: 'ativa' }
];
const HOJE = '2026-12-21';
// As 6 tarefas reais do print: sem prazo há 19/15/9/9/5/3 dias, mesma obra.
const DO_PRINT = [
  { desc: 'Colocação de Cobogó na frente de trabalho Guarita', obra: 'OB001', status: 'Pendente', prazo: '', criacao: '2026-12-02' },
  { desc: 'Adicionar trabalhador teste', obra: 'OB001', status: 'Pendente', prazo: '', criacao: '2026-12-06' },
  { desc: 'Limpeza da quadra', obra: 'OB001', status: 'Pendente', prazo: '', criacao: '2026-12-12' },
  { desc: 'Pintar tampa da área', obra: 'OB001', status: 'Pendente', prazo: '', criacao: '2026-12-12' },
  { desc: 'Mudar altura da porta de entrada para 2,15m obra timbumba', obra: 'OB001', status: 'Pendente', prazo: '', criacao: '2026-12-16' },
  { desc: 'Limpeza no portirary casa 4 obra timbumba', obra: 'OB001', status: 'Pendente', prazo: '', criacao: '2026-12-18' }
];

describe('lembrete — formatação compacta (print 21/12/2026)', () => {
  it('parâmetro do template: obra uma vez, idade abreviada, separador visual', () => {
    const parametro = montarParametroTemplate(DO_PRINT, OBRAS, HOJE);
    expect(parametro).toBe(
      'Sem prazo · Timbumba: ' +
      '1. Colocação de Cobogó na frente de trabalho Guarita (19d) ▪ ' +
      '2. Adicionar trabalhador teste (15d) ▪ ' +
      '3. Limpeza da quadra (9d) ▪ ' +
      '4. Pintar tampa da área (9d) ▪ ' +
      '5. Mudar altura da porta de entrada para 2,15m (5d) ▪ ' +
      '6. Limpeza no portirary casa 4 (3d)');
    expect(parametro).not.toMatch(/[\n\t]/);
    expect(parametro).not.toMatch(/ {2,}/);
    expect(parametro).not.toContain('*'); // sem marcação dentro do parâmetro
    expect(parametro.match(/Timbumba/g)).toHaveLength(1);
    expect(parametro).not.toContain('sem prazo há');
  });

  it('texto livre: mesma compactação, com quebras de linha e obra no cabeçalho', () => {
    const msg = montarMensagemLembrete(DO_PRINT, OBRAS, HOJE);
    expect(msg).toContain('Tarefas sem prazo há 3+ dias (6)');
    expect(msg).toContain('Obra: Timbumba');
    expect(msg).toContain('1. Colocação de Cobogó na frente de trabalho Guarita (19d)');
    expect(msg).toContain('6. Limpeza no portirary casa 4 (3d)');
    expect(msg).not.toContain('(Timbumba ·');
    expect(msg).toContain('CONCLUIR');
  });

  it('misto atrasadas + sem prazo, obras diferentes: obra item a item', () => {
    const misto = [
      { desc: 'Rebocar parede casa 5', obra: 'OB001', status: 'Pendente', prazo: '2026-12-15' },
      { desc: 'Pintar fachada', obra: 'OB002', status: 'Pendente', prazo: '2026-12-20' },
      { desc: 'Limpeza da quadra', obra: 'OB001', status: 'Pendente', prazo: '', criacao: '2026-12-12' }
    ];
    const parametro = montarParametroTemplate(misto, OBRAS, HOJE);
    expect(parametro).toBe(
      'Atrasadas: 1. Rebocar parede casa 5 (Timbumba · prazo 15/12, 6d de atraso) ▪ ' +
      '2. Pintar fachada (Obra Pindaí · prazo 20/12, 1d de atraso) ▪ ' +
      'Sem prazo: 3. Limpeza da quadra (Timbumba · 9d)');

    const msg = montarMensagemLembrete(misto, OBRAS, HOJE);
    expect(msg).toContain('*Atrasadas:*');
    expect(msg).toContain('1. Rebocar parede casa 5 (Timbumba · prazo 15/12, 6d de atraso)');
    expect(msg).toContain('*Sem prazo há 3+ dias:*');
    expect(msg).toContain('3. Limpeza da quadra (Timbumba · 9d)');
    expect(msg).not.toContain('Obra:');
  });

  it('misto com obra única: prefixo nomeia a obra uma vez', () => {
    const misto = [
      { desc: 'Rebocar parede casa 5', obra: 'OB001', status: 'Pendente', prazo: '2026-12-15' },
      { desc: 'Limpeza da quadra', obra: 'OB001', status: 'Pendente', prazo: '', criacao: '2026-12-12' }
    ];
    const parametro = montarParametroTemplate(misto, OBRAS, HOJE);
    expect(parametro).toBe(
      'Timbumba — Atrasadas: 1. Rebocar parede casa 5 (prazo 15/12, 6d de atraso) ▪ ' +
      'Sem prazo: 2. Limpeza da quadra (9d)');
  });

  it('só atrasadas, obra única: prefixo é a obra (corpo do template já diz atrasadas)', () => {
    const parametro = montarParametroTemplate(
      [{ desc: 'Rebocar parede casa 5', obra: 'OB001', status: 'Pendente', prazo: '2026-12-15' }],
      OBRAS, HOJE);
    expect(parametro).toBe('Timbumba: 1. Rebocar parede casa 5 (prazo 15/12, 6d de atraso)');
  });

  it('teto do parâmetro e aviso de excedente preservados', () => {
    const muitas = Array.from({ length: 20 }, (_, i) => ({
      desc: `Tarefa sem prazo numero ${i} com descricao bem comprida para estourar o teto`,
      obra: 'OB001', status: 'Pendente', prazo: '', criacao: '2026-12-01'
    }));
    const parametro = montarParametroTemplate(muitas, OBRAS, HOJE);
    expect(parametro.length).toBeLessThanOrEqual(900);
    expect(parametro).toContain('…e mais');
    expect(parametro).toContain('Veja todas no app.');
    expect(parametro).not.toMatch(/[\n\t]/);
    expect(parametro).not.toMatch(/ {2,}/);
  });
});
