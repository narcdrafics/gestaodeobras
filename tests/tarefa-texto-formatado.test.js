// Formatação do texto da tarefa (pedido do Tony, 16/12/2026):
// "texto deve entrar com primeira letra maiuscula, sem pontos no início,
// e ter a mesma forma nas notificações diárias".
// Trava: a função canônica do bot, a cópia mínima do app web com a mesma
// regra, a entrada formatada (rascunho/gravação) e a listagem do bot
// exibindo tarefa antiga já formatada sem alterar o dado gravado.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { formatarTextoTarefa } from '../functions/whatsapp/texto-tarefa.js';
import { montarDraft, montarTarefaSalva, limparDescricao } from '../functions/whatsapp/tarefas.js';
import { montarListaTarefas } from '../functions/whatsapp/comandos.js';
import { montarMensagemLembrete } from '../functions/whatsapp/lembrete-tarefas.js';
import '../public/js/utils.module.js?tarefa-texto-formatado';

const root = process.cwd();
const appCoreSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

describe('formatarTextoTarefa — regra única', () => {
  it('remove ponto no início e capitaliza', () => {
    expect(formatarTextoTarefa('.comprar cimento')).toBe('Comprar cimento');
  });

  it('remove vários pontos e espaços no início', () => {
    expect(formatarTextoTarefa('... ligar pro fornecedor')).toBe('Ligar pro fornecedor');
    expect(formatarTextoTarefa('  -  rebocar parede')).toBe('Rebocar parede');
  });

  it('capitaliza minúscula preservando o resto como digitado', () => {
    expect(formatarTextoTarefa('instalar PVC no banheiro do João'))
      .toBe('Instalar PVC no banheiro do João');
  });

  it('mantém texto já formatado', () => {
    expect(formatarTextoTarefa('Rebocar parede casa 5')).toBe('Rebocar parede casa 5');
  });

  it('texto vazio ou só pontuação vira vazio', () => {
    expect(formatarTextoTarefa('')).toBe('');
    expect(formatarTextoTarefa('   ')).toBe('');
    expect(formatarTextoTarefa('...')).toBe('');
    expect(formatarTextoTarefa(null)).toBe('');
    expect(formatarTextoTarefa(undefined)).toBe('');
  });

  it('limparDescricao (EDITAR) segue a mesma forma', () => {
    expect(limparDescricao('.comprar cimento.')).toBe('Comprar cimento');
  });
});

describe('entrada formatada no bot', () => {
  it('rascunho e tarefa gravada nascem formatados', () => {
    const draft = montarDraft({
      pedido: { obra: { cod: 'T1', nome: 'Timbumba' }, descricao: '.comprar cimento' },
      user: { nome: 'Ana' },
      from: '11999999999'
    });
    expect(draft.descricao).toBe('Comprar cimento');
    const tarefa = montarTarefaSalva(draft, { user: { nome: 'Ana' }, hoje: '2026-12-16', cod: 'TF001' });
    expect(tarefa.desc).toBe('Comprar cimento');
  });

  it('listagem exibe tarefa antiga formatada sem alterar o dado', () => {
    const tarefas = [
      { desc: '... ligar pro fornecedor', obra: 'OB001', status: 'Pendente', prazo: '' },
      { desc: 'rebocar parede', obra: 'OB001', status: 'Pendente', prazo: '' }
    ];
    const msg = montarListaTarefas(tarefas, [{ cod: 'OB001', nome: 'Timbumba' }]);
    expect(msg).toContain('Ligar pro fornecedor');
    expect(msg).toContain('Rebocar parede');
    expect(tarefas[0].desc).toBe('... ligar pro fornecedor');
  });
});

describe('notificação diária — mesma forma', () => {
  it('lembrete das 8h exibe tarefa antiga formatada', () => {
    const msg = montarMensagemLembrete(
      [{ desc: '.comprar cimento', obra: 'OB001', status: 'Pendente', prazo: '2026-12-14' }],
      [{ cod: 'OB001', nome: 'Timbumba' }],
      '2026-12-16'
    );
    expect(msg).toContain('1) Comprar cimento');
  });
});

describe('app web — mesma regra', () => {
  it('cópia em utils.module.js formata igual à canônica', () => {
    const web = window.formatarTextoTarefa;
    expect(typeof web).toBe('function');
    for (const entrada of ['.comprar cimento', '... ligar pro fornecedor', 'instalar PVC', 'Rebocar parede', '...', '']) {
      expect(web(entrada)).toBe(formatarTextoTarefa(entrada));
    }
  });

  it('saveTarefa grava a descrição formatada', () => {
    expect(appCoreSrc).toMatch(/desc:\s*formatarTextoTarefa\(document\.getElementById\('tf-desc'\)\.value\)/);
  });
});
