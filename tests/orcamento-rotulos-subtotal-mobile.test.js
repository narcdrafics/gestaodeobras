// Regressão: no celular, o card da linha de subtotal do Orçamento mostrava
// os valores com rótulos deslocados (ex.: "UNID. R$ 10.210,00" era o
// Previsto; "SERVIÇO 184" era a quantidade total).
//
// Causa: autoBindTableLabels colava o data-label pelo índice do td,
// ignorando colspan. A linha de subtotal começa com <td colspan="4"> e as
// células de valor não têm data-label próprio, então cada valor recebia o
// rótulo de 3 colunas antes. A linha "sem vínculo" (colspan="8") idem.
//
// Correção: o índice avança pelo colSpan de cada célula, casando o rótulo
// mobile com a coluna real (a mesma do desktop). Células com data-label
// explícito (linhas de serviço) continuam intocadas.
import { describe, it, expect, beforeEach } from 'vitest';
import { autoBindTableLabels } from './utils_wrapper.js';

const HEADERS = [
  'Etapa / Subetapa', 'Serviço', 'Empreiteiro', 'Unid.', 'Qtd. Prev.',
  'Vl. Unit.', 'Previsto', 'Medido', 'Pago', 'A pagar', '% exec.', 'Ações',
];

function montarTabelaOrcamento() {
  document.body.innerHTML = `
    <table>
      <thead><tr>${HEADERS.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody id="orc-tbody">
        <tr class="orc-group"><td colspan="12"><b>Revestimentos</b> <span>Casa 10</span></td></tr>
        <tr class="orc-service">
          <td data-label="Etapa / Subetapa">Casa 10</td>
          <td data-label="Serviço"><b>Revestimento cerâmico</b></td>
          <td data-label="Empreiteiro">Edmilson</td>
          <td data-label="Unid.">m²</td>
          <td data-label="Qtd. Prev." class="num">184</td>
          <td data-label="Vl. Unit." class="num">R$ 55,49</td>
          <td data-label="Previsto" class="num">R$ 10.210,00</td>
          <td data-label="Medido" class="num">R$ 4.020,00</td>
          <td data-label="Pago" class="num">R$ 5.520,00</td>
          <td data-label="A pagar" class="num">R$ 0,00</td>
          <td data-label="% exec.">42.9%</td>
          <td><button>Editar</button></td>
        </tr>
        <tr class="orc-avulso"><td colspan="8">Custos da etapa sem serviço vinculado</td><td class="num">R$ 1.000,00</td><td class="num">R$ 200,00</td><td colspan="2"></td></tr>
        <tr class="orc-subtotal">
          <td colspan="4">Subtotal Revestimentos · Casa 10</td>
          <td class="num">184</td><td></td><td class="num">R$ 10.210,00</td>
          <td class="num">R$ 4.020,00</td><td class="num">R$ 5.520,00</td><td class="num">R$ 0,00</td>
          <td colspan="2"></td>
        </tr>
      </tbody>
    </table>`;
  return document.getElementById('orc-tbody');
}

function rotuloDaCelula(tr, texto) {
  const td = Array.from(tr.children).find((c) => c.textContent.trim() === texto);
  expect(td, `célula "${texto}"`).toBeTruthy();
  return td.getAttribute('data-label');
}

describe('rótulos mobile do Orçamento (subtotal e sem vínculo)', () => {
  let tbody;
  beforeEach(() => {
    tbody = montarTabelaOrcamento();
    autoBindTableLabels(tbody);
  });

  it('subtotal: cada valor recebe o rótulo da sua coluna real', () => {
    const tr = tbody.querySelector('tr.orc-subtotal');
    expect(rotuloDaCelula(tr, '184')).toBe('Qtd. Prev.');
    expect(rotuloDaCelula(tr, 'R$ 10.210,00')).toBe('Previsto');
    expect(rotuloDaCelula(tr, 'R$ 4.020,00')).toBe('Medido');
    expect(rotuloDaCelula(tr, 'R$ 5.520,00')).toBe('Pago');
    expect(rotuloDaCelula(tr, 'R$ 0,00')).toBe('A pagar');
  });

  it('sem vínculo: Pago e A pagar nas colunas certas', () => {
    const tr = tbody.querySelector('tr.orc-avulso');
    expect(rotuloDaCelula(tr, 'R$ 1.000,00')).toBe('Pago');
    expect(rotuloDaCelula(tr, 'R$ 200,00')).toBe('A pagar');
  });

  it('linha de serviço: data-label explícito permanece intocado', () => {
    const tr = tbody.querySelector('tr.orc-service');
    expect(rotuloDaCelula(tr, 'm²')).toBe('Unid.');
    expect(rotuloDaCelula(tr, '184')).toBe('Qtd. Prev.');
    expect(rotuloDaCelula(tr, 'R$ 10.210,00')).toBe('Previsto');
    expect(rotuloDaCelula(tr, 'R$ 5.520,00')).toBe('Pago');
  });

  it('cabeçalho do grupo: célula única mantém o primeiro rótulo, sem poluir', () => {
    const td = tbody.querySelector('tr.orc-group td');
    expect(td.getAttribute('data-label')).toBe('Etapa / Subetapa');
  });
});

describe('autoBindTableLabels ciente de colspan (outras tabelas)', () => {
  it('linha sem colspan e sem rótulos: sequência normal de cabeçalhos', () => {
    document.body.innerHTML = `
      <table>
        <thead><tr><th>Nome</th><th>Valor</th><th>Status</th></tr></thead>
        <tbody><tr><td>A</td><td>R$ 10,00</td><td>Pago</td></tr></tbody>
      </table>`;
    const tbody = document.querySelector('tbody');
    autoBindTableLabels(tbody);
    const labels = Array.from(tbody.querySelectorAll('td')).map((td) => td.getAttribute('data-label'));
    expect(labels).toEqual(['Nome', 'Valor', 'Status']);
  });

  it('cabeçalho de grupo com total no fim (padrão presença): total cai na coluna real', () => {
    const headers = ['Data', 'Profissional', 'Horários', 'Horas', 'Status', 'Valor', 'Pgto', 'Saldo', 'Total', 'Ações'];
    document.body.innerHTML = `
      <table>
        <thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
        <tbody>
          <tr class="group-header"><td colspan="8">Semana 1</td><td colspan="2">Total: R$ 900,00</td></tr>
          <tr><td colspan="10">Nenhum registro.</td></tr>
        </tbody>
      </table>`;
    const tbody = document.querySelector('tbody');
    autoBindTableLabels(tbody);
    expect(rotuloDaCelula(tbody.querySelector('tr.group-header'), 'Total: R$ 900,00')).toBe('Total');
    // Linha vazia de célula única: mesmo comportamento de antes.
    expect(tbody.querySelectorAll('tr')[1].children[0].getAttribute('data-label')).toBe('Data');
  });
});
