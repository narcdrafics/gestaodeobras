// Identificação de obra em texto livre no webhook do WhatsApp.
//
// Regressão (log ao vivo 2026-12-10 15:31–15:32 -03, commit b836996 de
// 2026-05-08): a detecção local passou a pular o GPT para textos curtos e a
// deixar obra_nome: null. A mensagem "Colocação de pedras na escada casa 5
// obra timbumba" era entendida como criar_tarefa, mas buscarObra() não
// tinha nome para buscar e, com várias obras ativas, devolvia null —
// "Não identifiquei a obra." — mesmo com a obra "Timbumba" cadastrada.
//
// A correção (functions/index.js, buscarObra) tenta identificar uma obra
// ativa mencionada na própria mensagem antes de desistir, via
// identificarObraNoTexto (functions/whatsapp/obra-texto.js). Estes testes
// travam o comportamento do helper e a ligação dele no buscarObra.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { identificarObraNoTexto } from '../functions/whatsapp/obra-texto.js';

// Obras ativas do tenant de exemplo — inclui "Muro Timbumba" para provar
// que só o nome completo casa, e "Timbumba " com espaço no fim, como vem
// do banco.
const obrasAtivas = [
  { nome: 'Timbumba ', cod: 'OB001', status: 'Em andamento' },
  { nome: 'Muro Timbumba', cod: 'OB003', status: 'Em andamento' },
  { nome: 'Obra Pindaí ', cod: 'OB004', status: 'Em andamento' },
  { nome: 'Escola São Raimundo ', cod: 'OB005', status: 'Em andamento' },
  { nome: 'Escola Mojo', cod: 'OB006', status: 'Em andamento' },
];

describe('WhatsApp — identifica a obra mencionada no texto livre', () => {
  it('identifica "Timbumba" na mensagem do log ao vivo, sem confundir com "Muro Timbumba"', () => {
    const obra = identificarObraNoTexto(
      'Colocação de pedras na escada casa 5 obra timbumba',
      obrasAtivas
    );
    expect(obra && obra.cod).toBe('OB001');
  });

  it('prefere o nome mais longo quando o texto traz "muro timbumba" inteiro', () => {
    const obra = identificarObraNoTexto('Colocar pedras no muro timbumba', obrasAtivas);
    expect(obra && obra.cod).toBe('OB003');
  });

  it('não identifica obra quando a mensagem não menciona nenhuma (o bot pede a obra)', () => {
    expect(identificarObraNoTexto('Colocação de pedras na escada casa 5', obrasAtivas)).toBeNull();
    expect(identificarObraNoTexto('', obrasAtivas)).toBeNull();
  });

  it('ignora acentos e o espaço no fim do nome cadastrado', () => {
    const obra = identificarObraNoTexto('Reboco na escola sao raimundo', obrasAtivas);
    expect(obra && obra.cod).toBe('OB005');
  });

  it('empate sem vencedor único devolve null (o bot pede a obra)', () => {
    const duplicadas = [
      { nome: 'Timbumba', cod: 'OB001' },
      { nome: 'Timbumba', cod: 'OB099' },
    ];
    expect(identificarObraNoTexto('pedras na timbumba', duplicadas)).toBeNull();
  });
});

describe('WhatsApp — buscarObra usa o texto livre quando não há obra extraída', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const indexJs = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');

  it('chama o helper com o texto da mensagem quando nomeOuId está vazio', () => {
    expect(indexJs).toContain("identificarObraNoTexto(textoTarefa, listaAtivas)");
  });
});
