// WhatsApp — comandos MENU / TAREFA (listar) / PONTO (nome da obra).
// Defeitos apontados pelo Tony em vídeo em 16/12/2026: "Menu não mostra
// nada, listagem de tarefas quer adicionar tarefas, ponto manda obra em
// código". "Tarefa" sozinho caía na criação com título vazio e montava
// confirmação "O que: —"; MENU caía na saudação/resumo; a consulta de
// ponto imprimia o código interno da obra (OB001) em vez do nome.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectarComandoConsulta,
  montarMenuBot,
  montarListaTarefas,
  montarPresencaHoje,
  nomeObraDeRegistro
} from '../functions/whatsapp/comandos.js';

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');

const OBRAS = [
  { cod: 'OB001', nome: 'Timbumba', status: 'ativa' },
  { cod: 'OB002', nome: 'Obra Pindaí', status: 'ativa' }
];

describe('WhatsApp — detecção de comandos de consulta', () => {
  it('MENU (qualquer caixa/acento) é comando de menu', () => {
    expect(detectarComandoConsulta('MENU')).toBe('menu');
    expect(detectarComandoConsulta('menu')).toBe('menu');
    expect(detectarComandoConsulta(' Menu ')).toBe('menu');
    expect(detectarComandoConsulta('ajuda')).toBe('menu');
    expect(detectarComandoConsulta('opções')).toBe('menu');
  });

  it('TAREFA sozinho lista, não cria', () => {
    expect(detectarComandoConsulta('Tarefa')).toBe('listar_tarefas');
    expect(detectarComandoConsulta('TAREFA')).toBe('listar_tarefas');
    expect(detectarComandoConsulta('tarefas')).toBe('listar_tarefas');
    expect(detectarComandoConsulta('listar tarefas')).toBe('listar_tarefas');
    expect(detectarComandoConsulta('tarefas abertas')).toBe('listar_tarefas');
    expect(detectarComandoConsulta('LISTA')).toBe('listar_tarefas');
  });

  it('criação com descrição não vira listagem', () => {
    expect(detectarComandoConsulta('tarefa rebocar parede obra Timbumba')).toBeNull();
    expect(detectarComandoConsulta('TAREFA Timbumba - rebocar parede')).toBeNull();
    expect(detectarComandoConsulta('criar tarefa de reboco')).toBeNull();
    expect(detectarComandoConsulta('adicionar tarefa reboco')).toBeNull();
  });
});

describe('WhatsApp — MENU por papel', () => {
  it('admin vê consultas e escritas', () => {
    const menu = montarMenuBot({ papelRole: 'admin', nome: 'Tony' });
    expect(menu).toContain('*TAREFA*');
    expect(menu).toContain('tarefas abertas');
    expect(menu).toContain('*PONTO*');
    expect(menu).toContain('*MENU*');
    expect(menu).toContain("*ADIANTAMENTO* ao nome de R$ valor obra X");
    expect(menu).toContain("_Ex.: ADIANTAMENTO ao Edmilson de R$ 600 obra Timbumba_");
    expect(menu).toMatch(/TRABALHADOR/);
  });

  it('encarregado não recebe promessa de escrita bloqueada', () => {
    const menu = montarMenuBot({ papelRole: 'encarregado' });
    expect(menu).toContain('*TAREFA*');
    expect(menu).not.toMatch(/adiantamento/i);
    expect(menu).not.toMatch(/PONTO\* obra X/);
    expect(menu).toMatch(/TRABALHADOR/);
  });

  it('formato de celular: seções, exemplo em linha própria, sem linha gigante', () => {
    const menu = montarMenuBot({ papelRole: 'admin' });
    expect(menu).toContain('🔍 *Consultar*');
    expect(menu).toContain('✏️ *Lançar*');
    expect(menu).toContain('_Ex.: TAREFA Timbumba - rebocar parede_');
    expect(menu).toContain('✅ *CONFIRMAR*');
    expect(menu).not.toContain('<');
    for (const linha of menu.split('\n')) {
      expect([...linha].length).toBeLessThanOrEqual(56);
    }
  });

  it('papel sem escrita vê só consultas, sem rodapé de confirmação', () => {
    const menu = montarMenuBot({ papelRole: 'comprador' });
    expect(menu).toContain('🔍 *Consultar*');
    expect(menu).not.toContain('✏️ *Lançar*');
    expect(menu).not.toContain('CONFIRMAR');
  });
});

describe('WhatsApp — listagem de tarefas abertas', () => {
  const tarefas = [
    { desc: 'Rebocar parede casa 5', obra: 'OB001', etapa: 'Revestimento', prior: 'Alta', status: 'Pendente', prazo: '2026-12-20' },
    { desc: 'Pintura externa', obra: 'OB002', etapa: '', prior: 'Média', status: 'Em andamento', prazo: '' },
    { desc: 'Já feita', obra: 'OB001', status: 'Concluída' }
  ];

  it('lista só abertas, com nome da obra (não o código)', () => {
    const msg = montarListaTarefas(tarefas, OBRAS);
    expect(msg).toContain('Rebocar parede casa 5');
    expect(msg).toContain('Timbumba');
    expect(msg).toContain('Obra Pindaí');
    expect(msg).not.toContain('OB001');
    expect(msg).not.toContain('Já feita');
  });

  it('sem tarefas abertas avisa e ensina a criar', () => {
    const msg = montarListaTarefas([], OBRAS);
    expect(msg).toMatch(/nenhuma tarefa aberta/i);
    expect(msg).toMatch(/TAREFA/);
  });
});

describe('WhatsApp — ponto com nome da obra', () => {
  it('resolve código interno para o nome', () => {
    expect(nomeObraDeRegistro('OB001', OBRAS)).toBe('Timbumba');
    expect(nomeObraDeRegistro('Timbumba', OBRAS)).toBe('Timbumba');
    expect(nomeObraDeRegistro('OB999', OBRAS)).toBe('OB999');
    expect(nomeObraDeRegistro('', OBRAS)).toBe('');
  });

  it('presença de hoje mostra nome, nunca só o código', () => {
    const msg = montarPresencaHoje(
      [{ nome: 'Valdenir', presenca: 'Presente', obra: 'OB001' }],
      OBRAS,
      '16/12/2026'
    );
    expect(msg).toContain('Valdenir');
    expect(msg).toContain('Timbumba');
    expect(msg).not.toContain('OB001');
  });
});

describe('WhatsApp — fiação no index.js', () => {
  it('roteia MENU/TAREFA antes da criação e trata as intenções novas', () => {
    expect(indexSrc).toContain("require('./whatsapp/comandos')");
    expect(indexSrc).toContain("comandoConsulta === 'menu'");
    expect(indexSrc).toContain("'listar_tarefas'");
    expect(indexSrc).toContain('montarMenuBot(user)');
    expect(indexSrc).toContain('montarListaTarefas(');
    expect(indexSrc).toContain('montarPresencaHoje(');
  });

  it('nunca monta confirmação de tarefa com descrição vazia', () => {
    expect(indexSrc).toMatch(/descricaoVazia|tituloVazio|semDescricao/);
  });
});
