/**
 * utilitários de lógica pura (sem dependência de DOM)
 * para facilitar testes unitários e modularização.
 * Atribui diretamente ao window para evitar conflitos de declaração.
 */

const fmt = (v) => v != null && !isNaN(v)
  ? 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : '—';

window.fmt = fmt;

// Formatação do texto da tarefa (16/12/2026): sem pontos/pontuação no
// início, primeira letra maiúscula, resto como digitado. Mesma regra de
// functions/whatsapp/texto-tarefa.js — manter as duas em sincronia.
const formatarTextoTarefa = (texto) => {
  const limpo = String(texto == null ? '' : texto)
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:;,.!?…•·*]+/, '')
    .trim();
  if (!limpo) return '';
  return limpo.charAt(0).toUpperCase() + limpo.slice(1);
};

window.formatarTextoTarefa = formatarTextoTarefa;

const fmtPct = (v) => v != null ? (v * 100).toFixed(1) + '%' : '—';

window.fmtPct = fmtPct;

const fmtDate = (d) => {
  if (!d) return '—';
  let val = d;
  if (typeof d === 'string' && d.includes('[object Object]')) {
    val = parseInt(d.replace('[object Object]', '')) || d;
  }

  if (typeof val === 'number' || (!isNaN(Number(val)) && String(val).length > 8)) {
    const dt = new Date(Number(val));
    return isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('pt-BR');
  }

  if (typeof val === 'string') {
    // Datas ISO, com ou sem hora: "2026-05-07", "2026-05-07T00:00:00Z", "2026-05-07 10:30".
    // O horário é descartado para não quebrar a coluna de data.
    const iso = val.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
    if (iso) {
      const [, ano, mes, dia] = iso;
      return `${dia.padStart(2, '0')}/${mes.padStart(2, '0')}/${ano}`;
    }
    // Já está em pt-BR (ou é outro texto): devolve sem alterar.
    return val;
  }
  return val;
};

window.fmtDate = fmtDate;

const escapeHTML = (str) => {
  if (str == null) return '';
  const div = document.createElement('div');
  div.textContent = String(str);
  return div.innerHTML;
};

window.escapeHTML = escapeHTML;

// --- NOVAS FUNÇÕES DE LÓGICA DE NEGÓCIO ---

/**
 * Consolida totais de presença, faltas e valores por data.
 */
const summarizePresence = (presencaArray) => {
  const uniqueDates = [...new Set(presencaArray.map(p => p.data))].sort((a, b) => String(b).localeCompare(String(a)));
  return uniqueDates.map(d => {
    const rows = presencaArray.filter(p => p.data === d);
    return {
      data: d,
      total: rows.reduce((a, r) => a + getPresencaCusto(r), 0),
      presentes: rows.filter(r => r.presenca === 'Presente' || r.presenca === 'Meio período').length,
      faltas: rows.filter(r => r.presenca === 'Falta').length,
      registros: rows.length
    };
  });
};

window.summarizePresence = summarizePresence;

/**
 * Calcula pagamentos pendentes da semana atual por obra.
 */
const calcWeeklyPendingPayments = (presencaArray, obrasArray, todayStr) => {
  const todayObj = new Date(todayStr);
  const startOfWeek = new Date(todayObj);
  const dayOfWeek = todayObj.getDay();
  const diff = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  startOfWeek.setDate(todayObj.getDate() - diff);
  const strWeek = startOfWeek.getFullYear() + '-' + String(startOfWeek.getMonth() + 1).padStart(2, '0') + '-' + String(startOfWeek.getDate()).padStart(2, '0');

  // Soma TODOS os registros pendentes da semana, sem deduplicar por data:
  // dois lançamentos do mesmo trabalhador no mesmo dia são legítimos e o
  // fechamento por trabalhador (ver calcFechamentoPorTrabalhador) também
  // os soma — o dedup por data aqui divergia do fechamento.
  const filteredAll = presencaArray.filter(p => {
    if (!['Pendente', 'Parcial', 'Atrasado'].includes(p.pgtoStatus || 'Pendente')) return false;
    if (!(getPresencaCusto(p) > 0)) return false;
    if (p.data < strWeek || p.data > todayStr) return false;
    return true;
  });

  return obrasArray.map(o => {
    const pPendentes = filteredAll.filter(p => p.obra === o.cod);
    const totalPendente = pPendentes.reduce((a, r) => {
      const total = getPresencaCusto(r);
      const pago = r.pgtoStatus === 'Parcial' ? (Number(r.valpago) || 0) : 0;
      return a + Math.max(0, total - pago);
    }, 0);
    return {
      obraCod: o.cod,
      obraNome: o.nome,
      totalPendente,
      count: pPendentes.length
    };
  }).filter(res => res.count > 0);
};

window.calcWeeklyPendingPayments = calcWeeklyPendingPayments;

// Categorias finais do Financeiro (decisão do Tony, 14/12/2026):
// Diaristas, CLT, Empreiteiros, Adiantamentos, Almoços, Material.
// "Mão de obra" saiu: diária é custo direto da obra (Diaristas) e CLT é
// custo mensal fixo da empresa, sem rateio por obra. Tipo legado
// ("Mão de obra"/"Mão de obra própria") continua caindo em Diaristas via
// categorizeFinanceType — nenhum dado gravado é reescrito.
const FIN_CATEGORIES = [
  { key: 'diaristas', label: 'Diaristas', icon: 'engineering' },
  { key: 'clt', label: 'CLT', icon: 'badge' },
  { key: 'empreiteiro', label: 'Empreiteiros', icon: 'handyman' },
  // Adiantamento é antecipação de caixa, não custo: categoria própria para
  // não cair em "outros" nem dobrar com a medição que ele compensa.
  { key: 'adiantamento', label: 'Adiantamentos', icon: 'payments' },
  { key: 'almoco', label: 'Almoços', icon: 'restaurant' },
  { key: 'material', label: 'Material', icon: 'build' },
  { key: 'outros', label: 'Outros', icon: 'push_pin' }
];

const normalizeText = (v) => String(v == null ? '' : v)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const parseMoney = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v == null || v === '') return 0;
  let s = String(v).replace(/\s/g, '').replace(/^R\$/i, '');
  // Formato pt-BR ("1.234,56"): remove os pontos de milhar e troca a
  // vírgula decimal por ponto. Sem vírgula ("1234.56"), mantém como está.
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  // Arredonda para centavos: evita que 1.2345600128173828 vaze para a tela.
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

window.parseMoney = parseMoney;

const formatMoneyBR = (v) => {
  const n = parseMoney(v);
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
window.formatMoneyBR = formatMoneyBR;

const normalizePgtoStatus = (status) => {
  const s = normalizeText(status);
  if (s === 'pago' || s === 'quitado') return 'Pago';
  if (s === 'parcial') return 'Parcial';
  if (s === 'atrasado') return 'Atrasado';
  if (s === 'pago parcial') return 'Parcial';
  return 'Pendente';
};

const categorizeFinanceType = (tipo) => {
  const t = normalizeText(tipo);
  if (!t) return 'outros';
  // Antes de empreiteiro/medição: "Adiantamento" (mesmo citando o
  // empreiteiro) é caixa antecipado, nunca custo do grupo Empreiteiros.
  if (t.includes('adiantamento')) return 'adiantamento';
  if (t.includes('almo')) return 'almoco';
  if (t.includes('empreit') || t.includes('medi')) return 'empreiteiro';
  if (t.includes('material') || t.includes('insumo') || t.includes('equipamento')) return 'material';
  // CLT: salário/folha/encargos/benefícios do funcionário registrado.
  // Antes de diaristas: "salário" não é diária.
  if (t.includes('clt') || t.includes('salario') || t.includes('folha')
    || t.includes('encargo') || t.includes('fgts') || t.includes('inss')
    || t.includes('vale')) return 'clt';
  if (t.includes('mao de obra') || t.includes('diaria') || t.includes('diarista')) return 'diaristas';
  return 'outros';
};

/**
 * Categoria do ITEM DO ORÇAMENTO (o previsto).
 * O realizado de um serviço com empreiteiro entra pelas medições (categoria "empreiteiro"), então o previsto
 * precisa cair na mesma categoria mesmo que o Tipo tenha ficado no padrão antigo do formulário ("Mão de obra", hoje Diaristas).
 * Material e equipamento continuam no tipo escolhido.
 */
const categorizeBudgetItem = (o) => {
  const base = categorizeFinanceType(o && o.tipo);
  if (base === 'diaristas' && o && normalizeText(o.empreiteiro)) return 'empreiteiro';
  return base;
};

/**
 * Índice de edição vindo do campo oculto dos formulários (-1 = registro novo).
 * `parseInt(v) || -1` tratava o índice 0 como "novo" e duplicava o primeiro item ao editar.
 */
const parseEditIdx = (v) => {
  const n = parseInt(v, 10);
  return Number.isInteger(n) && n >= 0 ? n : -1;
};

const financeCategoryLabel = (key) => {
  const found = FIN_CATEGORIES.find(c => c.key === key);
  return found ? found.label : 'Outros';
};

// ==================== CLT MENSAL ====================
// Decisão do Tony (14/12/2026): CLT é custo mensal fixo da EMPRESA, sem
// rateio por obra (diferente do diarista, custo direto da obra). O
// fechamento mostra três números separados:
//   a) líquido do funcionário (salário - INSS dele - desconto VT
//      + extra - falta, pelo ponto existente);
//   b) custo da empresa no mês (remuneração + FGTS 8% + encargos
//      patronais por percentual configurável da empresa + VT/VA
//      líquidos do desconto) — é o custo/caixa que entra nos KPIs;
//   c) provisões do mês (férias+1/3 e 13º), só exibição acumulada:
//      NÃO somam no custo/KPI/caixa, senão contariam duas vezes quando
//      férias/13º forem pagos (o pagamento entra como lançamento CLT
//      no mês em que sair do caixa). O detalhe mostra também o
//      custo com provisões para quem quer a visão completa.
// Trabalhador legado sem vínculo (ou CLT sem salário base preenchido)
// continua diarista: o fechamento só existe com vínculo CLT + salário
// base no cadastro, sem migração destrutiva.

// Tabela progressiva do INSS do empregado — fonte única, com ano.
// Portaria Interministerial MPS/MF nº 13, de 09/01/2026 (tabela de
// contribuição mensal do INSS, gov.br): 7,5% até R$ 1.621,00; 9% até
// R$ 2.902,84; 12% até R$ 4.354,27; 14% até o teto de R$ 8.475,55.
const CLT_INSS_TABELA = {
  ano: 2026,
  fonte: 'Portaria Interministerial MPS/MF nº 13, de 09/01/2026',
  faixas: [
    { ate: 1621.00, aliquota: 0.075 },
    { ate: 2902.84, aliquota: 0.09 },
    { ate: 4354.27, aliquota: 0.12 },
    { ate: 8475.55, aliquota: 0.14 }
  ]
};
const CLT_FGTS_PCT = 8;
// Padrão sugerido de encargos patronais (sem FGTS, que é separado):
// 20% INSS patronal + 3% RAT (construção) + 5,8% terceiros
// (salário-educação, INCRA, SESI/SENAI, SEBRAE) = 28,8%. O regime
// varia — Simples com CPP dentro do DAS tende a percentual bem menor,
// anexo IV/desoneração têm regra própria — por isso é configurável
// por empresa (DB.config.encargosPatronaisPct, tela Administração).
const CLT_ENCARGOS_PATRONAIS_PADRAO_PCT = 28.8;

// Escala 5x2 (EC 141/2026): teto semanal, folgas e divisor do
// salário-hora por vigência. Sem redução de salário: o salário mensal
// não muda, a hora passa a valer mais (divisor menor). A etapa de
// 40h/divisor 200 já fica preparada por data — vira sozinha em
// 16/12/2027, sem precisar de novo deploy.
const CLT_REGIMES_JORNADA = [
  { desde: '0000-01-01', tetoSemanal: 44, folgasSemanais: 1, divisor: 220 },
  { desde: '2026-12-16', tetoSemanal: 42, folgasSemanais: 2, divisor: 210 },
  { desde: '2027-12-16', tetoSemanal: 40, folgasSemanais: 2, divisor: 200 }
];
/** Regime de jornada vigente numa data (YYYY-MM-DD). */
const cltRegimeJornada = (dataISO) => {
  const d = String(dataISO || '').slice(0, 10);
  let vigente = CLT_REGIMES_JORNADA[0];
  for (const r of CLT_REGIMES_JORNADA) if (d >= r.desde) vigente = r;
  return vigente;
};

// Arredonda para centavos (meio para cima). O epsilon evita que
// 155.685 gravado como 155.684999... vire 155.68.
const cltCentavos = (v) => Math.round(((Number(v) || 0) + 1e-9) * 100) / 100;

/** INSS do funcionário pela tabela progressiva vigente (só a parte de cada faixa). */
const calcInssFuncionario = (base) => {
  let restante = Math.max(0, Number(base) || 0);
  let anterior = 0;
  let total = 0;
  for (const faixa of CLT_INSS_TABELA.faixas) {
    if (restante <= 0) break;
    const largura = Math.min(restante, faixa.ate - anterior);
    if (largura > 0) total += largura * faixa.aliquota;
    restante -= largura;
    anterior = faixa.ate;
  }
  return cltCentavos(total);
};

/**
 * É CLT para o fechamento mensal? Vínculo CLT + salário base no
 * cadastro. Sem um dos dois, é diarista (legado incluso).
 */
const trabalhadorCLT = (t) => Boolean(t)
  && normalizeText(t.vinculo) === 'clt'
  && parseMoney(t.salarioBase) > 0;

/**
 * Fechamento mensal CLT de um trabalhador numa competência (YYYY-MM).
 * `presencas` é o ponto existente (todos os registros; filtra aqui):
 * Falta desconta salário/30, Meio período metade disso, hora extra
 * (hextra) paga 50% em dia comum e 100% no domingo, sobre
 * salário/(jornadaEfetiva×5), onde jornadaEfetiva é a cadastrada
 * limitada ao teto legal vigente NA DATA do ponto (EC 141/2026:
 * 44h/divisor 220 até 15/12/2026, 42h/210 de 16/12/2026, 40h/200 de
 * 16/12/2027). Dez/2026 é mês misto: extra até 15/12 vale pela regra
 * antiga, de 16/12 em diante pela nova. Jornada cadastrada menor que
 * o teto é respeitada; maior que o teto não reduz o salário nem
 * barateia a hora — o divisor usa o teto e o resultado sinaliza
 * jornadaAcimaDoTeto para a UI avisar. As 2 folgas semanais não
 * mudam o salário mensal (mensalista já recebe o DSR embutido; sem
 * redução salarial). Distribuição 5×8h24 na transição (liminar STF,
 * sem acordo coletivo): jornada de 42h é válida e os 24 min além da
 * 8ª hora não são extra — como hextra é lançado manualmente no
 * ponto, basta não lançar esses minutos como extra; premissa
 * documentada em docs/clt-escala-5x2.md. Feriado
 * não é conhecido pelo ponto (sem calendário), então extra em feriado
 * de dia útil entra a 50%: lacuna assumida, não inventa calendário.
 * Mês de admissão é proporcional (dias corridos/30, benefícios
 * idem). Antes da admissão retorna null. Cada parcela é arredondada
 * ao centavo e os totais somam as parcelas arredondadas.
 */
const calcFechamentoCLT = (trabalhador, competencia, presencas = [], config = {}) => {
  if (!trabalhadorCLT(trabalhador)) return null;
  const comp = String(competencia || '');
  if (!/^\d{4}-\d{2}$/.test(comp)) return null;
  const admissao = String(trabalhador.admissao || '');
  if (admissao && admissao.slice(0, 7) > comp) return null;

  const salarioBase = parseMoney(trabalhador.salarioBase);
  // Regime do fim da competência (dez/2026 já fecha na regra nova).
  const regime = cltRegimeJornada(comp + '-31');
  const jornadaCadastrada = parseFloat(trabalhador.jornadaSemanal) > 0
    ? parseFloat(trabalhador.jornadaSemanal) : null;
  const jornadaSemanal = jornadaCadastrada != null
    ? jornadaCadastrada : regime.tetoSemanal;
  const jornadaAcimaDoTeto = jornadaSemanal > regime.tetoSemanal;
  const divisor = Math.min(jornadaSemanal, regime.tetoSemanal) * 5;
  const valorHora = salarioBase / divisor;

  // Proporcional no mês da admissão: dias corridos trabalhados / 30.
  let fator = 1;
  let diasProRata = null;
  if (admissao && admissao.slice(0, 7) === comp) {
    const dia = parseInt(admissao.slice(8, 10), 10) || 1;
    if (dia > 1) {
      diasProRata = Math.min(30, 30 - dia + 1);
      fator = diasProRata / 30;
    }
  }
  const salarioMes = cltCentavos(salarioBase * fator);
  const vt = cltCentavos(parseMoney(trabalhador.valeTransporte) * fator);
  const va = cltCentavos(parseMoney(trabalhador.valeAlimentacao) * fator);

  // Ponto do mês deste trabalhador (código manda; nome é fallback
  // legado, e código reaproveitado com nome diferente não casa).
  const nomeNorm = normalizeText(trabalhador.nome);
  const ponto = (presencas || []).filter(p => {
    if (!p || String(p.data || '').slice(0, 7) !== comp) return false;
    if (admissao && String(p.data) < admissao) return false;
    if (p.trab) {
      return String(p.trab) === String(trabalhador.cod)
        && (!p.nome || normalizeText(p.nome) === nomeNorm);
    }
    return normalizeText(p.nome) === nomeNorm;
  });
  const faltas = ponto.filter(p => normalizeText(p.presenca) === 'falta').length;
  const meiosPeriodos = ponto.filter(p => normalizeText(p.presenca) === 'meio periodo').length;
  const descontoFalta = cltCentavos((salarioBase / 30) * faltas + (salarioBase / 60) * meiosPeriodos);

  let horasExtra50 = 0;
  let horasExtra100 = 0;
  let extraBruto = 0;
  ponto.forEach(p => {
    if (normalizeText(p.presenca) === 'falta') return;
    const he = Math.max(0, parseFloat(p.hextra) || 0);
    if (!(he > 0)) return;
    const [ano, mes, dia] = String(p.data).split('-').map(Number);
    const domingo = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay() === 0;
    // Divisor da data do ponto: mês de virada (dez/2026, dez/2027)
    // valoriza cada extra pela regra do dia em que ela aconteceu.
    const tetoDia = cltRegimeJornada(p.data).tetoSemanal;
    const valorHoraDia = salarioBase / (Math.min(jornadaSemanal, tetoDia) * 5);
    if (domingo) { horasExtra100 += he; extraBruto += he * valorHoraDia * 2; }
    else { horasExtra50 += he; extraBruto += he * valorHoraDia * 1.5; }
  });
  const extraValor = cltCentavos(extraBruto);

  const remuneracao = Math.max(0, cltCentavos(salarioMes - descontoFalta + extraValor));
  const inss = calcInssFuncionario(remuneracao);
  // Desconto do VT: até 6% do salário (do mês, já proporcional).
  const vtDesconto = cltCentavos(Math.min(vt, salarioMes * 0.06));
  const liquido = cltCentavos(remuneracao - inss - vtDesconto);

  const fgts = cltCentavos(remuneracao * CLT_FGTS_PCT / 100);
  const pctConfig = config && config.encargosPatronaisPct != null
    ? parseFloat(config.encargosPatronaisPct) : NaN;
  const patronalPct = Number.isFinite(pctConfig)
    ? Math.min(100, Math.max(0, pctConfig))
    : CLT_ENCARGOS_PATRONAIS_PADRAO_PCT;
  const patronal = cltCentavos(remuneracao * patronalPct / 100);

  // Custo do mês = caixa do mês: líquido + INSS do funcionário (guia)
  // + FGTS + patronal + VT + VA. A igualdade é a trava anti-dupla
  // contagem: o líquido NÃO soma por cima do custo.
  const custoMes = cltCentavos(remuneracao + fgts + patronal + (vt - vtDesconto) + va);

  // Provisões sobre o salário do mês (extra/falta não integram:
  // simplificação assumida). Férias+1/3 = salário/9 ao mês;
  // 13º = salário/12 ao mês. Só exibição — fora do custoMes.
  const provisoes = {
    ferias: cltCentavos(salarioMes / 9),
    decimoTerceiro: cltCentavos(salarioMes / 12)
  };
  provisoes.total = cltCentavos(provisoes.ferias + provisoes.decimoTerceiro);

  return {
    competencia: comp,
    cargo: trabalhador.cargo || trabalhador.funcao || '',
    jornadaSemanal,
    tetoSemanal: regime.tetoSemanal,
    folgasSemanais: regime.folgasSemanais,
    divisor,
    valorHora: cltCentavos(valorHora),
    jornadaAcimaDoTeto,
    salarioBase,
    salarioMes,
    diasProRata,
    faltas,
    meiosPeriodos,
    descontoFalta,
    horasExtra50,
    horasExtra100,
    extraValor,
    remuneracao,
    inss,
    inssTabelaAno: CLT_INSS_TABELA.ano,
    vt,
    va,
    vtDesconto,
    liquido,
    fgts,
    patronalPct,
    patronal,
    custoMes,
    provisoes,
    custoComProvisoes: cltCentavos(custoMes + provisoes.total)
  };
};

// ==================== MEDIÇÃO / PRODUÇÃO ====================
const normalizeAprovacao = (v) => {
  const s = normalizeText(v);
  if (s === 'aprovada' || s === 'aprovado') return 'Aprovada';
  if (s === 'rejeitada' || s === 'rejeitado') return 'Rejeitada';
  return 'Pendente';
};

// Registros antigos não tinham aprovação: continuam valendo como aprovados.
const medicaoAprovacao = (m) => (m && (m.aprovacao || m.aprovado))
  ? normalizeAprovacao(m.aprovacao || m.aprovado)
  : 'Aprovada';

/**
 * Rótulo de aprovação para exibição (fix/medicao-aprovada-parcial, pedido do
 * Tony em 24/12/2026): aprovar uma fração do serviço não é aprovar o
 * serviço. "Aprovada" sozinha só quando o acumulado APROVADO fecha o
 * previsto; abaixo disso é "Aprovada parcial" com fração, percentual e
 * saldo a executar. Tolerância de arredondamento: saldo de até 0,1% do
 * previsto (mínimo 0,01) conta como fechado. Sem quantidade prevista
 * (qprev <= 0) não há percentual inventado: fica "Aprovada", sem detalhe.
 * É só clareza de status — nenhum cálculo lê este rótulo; quem decide
 * continua sendo medicaoAprovacao() e a aprovação segue admin-only.
 */
const fmtQtdMedicao = (v) => {
  const n = Math.round((Number(v) || 0) * 100) / 100;
  return n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
};
const medicaoAprovacaoExibicao = (info = {}) => {
  const status = normalizeAprovacao(info.aprovacao || info.status || 'Aprovada');
  const qprev = parseMoney(info.qprev);
  const qacum = parseMoney(info.qacum);
  const unid = String(info.unid || '').trim();
  const base = { rotulo: status, detalhe: '', parcial: false, pct: null, saldo: null };
  if (status !== 'Aprovada' || !(qprev > 0)) return base;
  const saldo = qprev - qacum;
  const pct = (qacum / qprev) * 100;
  const pctTxt = `${(Math.round(pct * 10) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  const fracao = `${fmtQtdMedicao(qacum)} de ${fmtQtdMedicao(qprev)}${unid ? ` ${unid}` : ''}`;
  if (saldo > Math.max(0.01, qprev * 0.001)) {
    return {
      rotulo: 'Aprovada parcial', parcial: true, pct, saldo,
      detalhe: `${fracao} · ${pctTxt} · faltam ${fmtQtdMedicao(saldo)}${unid ? ` ${unid}` : ''}`
    };
  }
  if (saldo < -Math.max(0.01, qprev * 0.001)) {
    return { rotulo: 'Aprovada', parcial: false, pct, saldo, detalhe: `${fracao} · acima do previsto` };
  }
  return { rotulo: 'Aprovada', parcial: false, pct, saldo, detalhe: `${fracao} · 100%` };
};

/** Chave textual legada (obra + etapa + descrição), usada só como fallback/migração. */
const normalizeServiceKey = (o) => {
  if (!o) return '';
  const desc = o.desc != null ? o.desc : o.servico;
  return [o.obra, o.etapa, desc].map(normalizeText).join('|');
};

/** ID estável para novos serviços do orçamento. */
const newServiceId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'svc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
};

const sameServiceHint = (a, b) => {
  const x = normalizeText(a);
  const y = normalizeText(b);
  return Boolean(x) && x === y;
};

/**
 * Migração idempotente para vínculo por ID.
 * - garante um ID único em cada linha do orçamento;
 * - liga cada medição antiga ao serviço correspondente;
 * - em chaves ambíguas, usa frente/equipe/sub-etapa para escolher;
 * - sem correspondência, mantém a medição avulsa e marca para revisão.
 * A chave textual antiga é preservada em `orcKey` para rastreabilidade.
 */
function migrateServiceIds(db) {
  if (!db || !Array.isArray(db.orcamento) || !Array.isArray(db.medicao)) return db;

  const used = new Set();
  const byLegacy = new Map();
  const budget = db.orcamento.filter(Boolean);

  budget.forEach(o => {
    if (!o.id || used.has(String(o.id))) o.id = newServiceId();
    o.id = String(o.id);
    used.add(o.id);
    const legacy = normalizeServiceKey(o);
    if (legacy) {
      if (!byLegacy.has(legacy)) byLegacy.set(legacy, []);
      if (!byLegacy.get(legacy).includes(o.id)) byLegacy.get(legacy).push(o.id);
    }
  });

  const validIds = new Set(budget.map(o => o.id));

  db.medicao.forEach(m => {
    if (!m) return;
    const atual = m.serviceId ? String(m.serviceId) : '';
    if (atual && validIds.has(atual)) {
      if (!m.orcKey) m.orcKey = atual;
      return;
    }

    const legado = m.orcKey
      ? normalizeText(m.orcKey)
      : normalizeServiceKey({ obra: m.obra, etapa: m.etapa, desc: m.servico });
    const candidatos = (byLegacy.get(legado) || [])
      .map(id => budget.find(o => o.id === id))
      .filter(Boolean);

    let escolhido = null;
    let revisar = false;

    if (candidatos.length === 1) {
      escolhido = candidatos[0];
    } else if (candidatos.length > 1) {
      const score = (o) =>
        ((sameServiceHint(m.subEtapa, o.subEtapa) || sameServiceHint(m.subEtapa, o.subetapa)) ? 4 : 0) +
        (sameServiceHint(m.frente, o.frente) ? 3 : 0) +
        ((sameServiceHint(m.equipe, o.equipe) || sameServiceHint(m.equipe, o.empreiteiro)) ? 2 : 0);
      const ranked = candidatos.map(o => ({ o, s: score(o) })).sort((a, b) => b.s - a.s);
      escolhido = ranked[0].o;
      revisar = ranked[0].s === 0 || Boolean(ranked[1] && ranked[1].s === ranked[0].s);
    }

    if (escolhido) {
      m.serviceId = escolhido.id;
      if (!m.orcKey) m.orcKey = legado;
      if (revisar) m.serviceIdReview = true;
    } else {
      if (m.serviceId) delete m.serviceId;
      if (revisar) m.serviceIdReview = true;
    }
  });

  return db;
}

/** Chave canônica do serviço do orçamento: ID estável primeiro, texto só no legado. */
const budgetServiceKey = (o) => {
  if (!o) return '';
  if (o.id) return String(o.id);
  return normalizeServiceKey(o);
};

const medicaoServiceKey = (m) => {
  if (!m) return '';
  if (m.serviceId) return String(m.serviceId);
  if (m.orcKey) return String(m.orcKey);
  return normalizeServiceKey({ obra: m.obra, etapa: m.etapa, desc: m.servico });
};

/**
 * Linha atual do orçamento ligada a um registro automático.
 *
 * A medição grava snapshot (`servico`, `etapa`, `equipe`) ao nascer, mas o
 * vínculo é o `serviceId` estável: renomear descrição/etapa/empreiteiro no
 * Orçamento tem de refletir na leitura (Financeiro, relatório, busca), sem
 * reescrever o histórico. Vínculo explícito para linha apagada retorna null
 * de propósito — quem chama mantém o último texto conhecido (snapshot),
 * nunca vazio e nunca casa com outra linha de mesmo texto. Sem vínculo
 * explícito, a chave legada (obra|etapa|descrição) só resolve quando é
 * inequívoca; empate continua no snapshot.
 */
const linhaOrcamentoVinculada = (orcamento, vinculo = {}) => {
  const linhas = (orcamento || []).filter(Boolean);
  if (!linhas.length || !vinculo) return null;
  const serviceId = String(vinculo.serviceId || '').trim();
  if (serviceId) {
    return linhas.find(o => budgetServiceKey(o) === serviceId) || null;
  }
  const orcKey = String(vinculo.orcKey || '').trim();
  if (orcKey && !orcKey.includes('|')) {
    return linhas.find(o => budgetServiceKey(o) === orcKey) || null;
  }
  const legado = orcKey
    ? normalizeText(orcKey)
    : normalizeServiceKey({
      obra: vinculo.obra, etapa: vinculo.etapa,
      desc: vinculo.desc != null ? vinculo.desc : vinculo.servico
    });
  if (!legado || legado === '||') return null;
  const candidatos = linhas.filter(o => normalizeServiceKey(o) === legado);
  if (candidatos.length === 1) return candidatos[0];
  if (candidatos.length < 2) return null;
  const score = (o) => (
    ((sameServiceHint(vinculo.subEtapa, o.subEtapa)
      || sameServiceHint(vinculo.subEtapa, o.subetapa)) ? 4 : 0)
    + (sameServiceHint(vinculo.frente, o.frente) ? 3 : 0)
    + ((sameServiceHint(vinculo.equipe, o.equipe)
      || sameServiceHint(vinculo.equipe, o.empreiteiro)
      || sameServiceHint(vinculo.empreiteiro, o.empreiteiro)) ? 2 : 0)
  );
  const ranked = candidatos.map(o => ({ o, s: score(o) }))
    .sort((a, b) => b.s - a.s);
  return ranked[0].s > 0 && ranked[0].s > ranked[1].s ? ranked[0].o : null;
};

/** Trabalhador atual por código estável; por nome só quando inequívoco. */
const trabalhadorVinculado = (trabalhadores, cod, nome) => {
  const lista = (trabalhadores || []).filter(Boolean);
  const codigo = String(cod || '').trim();
  if (codigo) {
    return lista.find(t => String(t.cod || '') === codigo) || null;
  }
  const alvo = normalizeText(nome);
  if (!alvo) return null;
  const candidatos = lista.filter(t => normalizeText(t.nome) === alvo);
  return candidatos.length === 1 ? candidatos[0] : null;
};

/** Texto atual da origem; origem apagada/em branco mantém o snapshot. */
const textoAoVivo = (atual, snapshot) => String(atual || '').trim()
  || String(snapshot || '').trim();

/**
 * Descrição gerada de adiantamento ("Adiantamento — <nome>") acompanha o
 * nome atual do beneficiário. Descrição editada à mão não casa com o padrão
 * gerado (nome antigo/atual) e continua mandando, sem sobrescrita.
 */
const descricaoAdiantamentoAoVivo = (desc, nomeAtual, nomesConhecidos = []) => {
  const texto = String(desc || '').trim();
  const atual = String(nomeAtual || '').trim();
  if (!texto || !atual) return texto;
  const m = texto.match(/^(Adiantamento\s*[—–-]\s*)(.+?)\s*$/i);
  if (!m) return texto;
  const geradoPara = normalizeText(m[2]);
  const conhecidos = [atual, ...nomesConhecidos]
    .map(normalizeText).filter(Boolean);
  return conhecidos.includes(geradoPara) ? `${m[1]}${atual}` : texto;
};

/**
 * Consolida a produção de uma obra por serviço do orçamento.
 * - `qacum` é o histórico completo do serviço (não só o período filtrado);
 * - medições rejeitadas não contam como produção nem como custo;
 * - `fisico` é o avanço acumulado ponderado pelo valor de cada serviço.
 */
const buildMedicaoResumo = (db, obraCod, options = {}) => {
  const dataInicio = options.dataInicio || '';
  const dataFim = options.dataFim || '';
  const etapaFilter = normalizeText(options.etapa || '');
  const aprovFilter = options.aprovacao ? normalizeAprovacao(options.aprovacao) : '';
  // Filtro por nome do empreiteiro (pedido do Tony, 22/12/2026): parcial,
  // sem diferenciar maiusculas/acentos (normalizeText, padrao do app).
  const empreiteiroFilter = normalizeText(options.empreiteiro || '');
  const inPeriod = (d) => {
    if (!dataInicio && !dataFim) return true;
    if (!d) return false;
    if (dataInicio && d < dataInicio) return false;
    if (dataFim && d > dataFim) return false;
    return true;
  };

  const servicos = new Map();
  const ensureServico = (key, base) => {
    if (!servicos.has(key)) {
      servicos.set(key, {
        key, etapa: '', subEtapa: '', empreiteiro: '', frente: '',
        desc: '', unid: '', qprev: 0, vunit: 0, vtotal: 0,
        qacum: 0, qacumAprovado: 0, valorAcum: 0, count: 0, aprovPend: 0, temOrcamento: false
      });
    }
    const s = servicos.get(key);
    if (base) {
      if (!s.etapa && base.etapa) s.etapa = base.etapa;
      if (!s.subEtapa && (base.subEtapa || base.subetapa)) s.subEtapa = base.subEtapa || base.subetapa;
      if (!s.empreiteiro && base.empreiteiro) s.empreiteiro = base.empreiteiro;
      if (!s.frente && base.frente) s.frente = base.frente;
      if (!s.desc && base.desc) s.desc = base.desc;
      if (!s.unid && base.unid) s.unid = base.unid;
    }
    return s;
  };

  // Nomes de empreiteiro por servico: o do orcamento e a equipe gravada
  // em cada medicao (servico pode ter medicoes de equipes diferentes).
  const empreiteirosPorChave = new Map();
  const registrarEmpreiteiro = (key, nome) => {
    const n = normalizeText(nome);
    if (!n) return;
    if (!empreiteirosPorChave.has(key)) empreiteirosPorChave.set(key, new Set());
    empreiteirosPorChave.get(key).add(n);
  };
  const servicoDoEmpreiteiro = (key) => !empreiteiroFilter
    || [...(empreiteirosPorChave.get(key) || [])].some(n => n.includes(empreiteiroFilter));

  (db.orcamento || []).filter(o => o && o.obra === obraCod).forEach(o => {
    const key = budgetServiceKey(o);
    registrarEmpreiteiro(key, o.empreiteiro);
    const s = ensureServico(key, o);
    s.temOrcamento = true;
    s.qprev += parseMoney(o.qtd);
    s.vtotal += parseMoney(o.vtotal);
    if (!(s.vunit > 0)) s.vunit = parseMoney(o.vunit);
  });

  const todas = (db.medicao || [])
    .map((m, i) => ({ ...m, _idx: i }))
    .filter(m => m && m.obra === obraCod);

  // Acumulado = histórico completo (medições rejeitadas ficam de fora).
  todas.filter(m => medicaoAprovacao(m) !== 'Rejeitada').forEach(m => {
    const key = medicaoServiceKey(m);
    const s = ensureServico(key, {
      etapa: m.etapa, subEtapa: m.subEtapa, desc: m.servico, unid: m.unid,
      empreiteiro: m.equipe, frente: m.frente
    });
    s.qacum += parseMoney(m.qreal);
    if (medicaoAprovacao(m) === 'Aprovada') s.qacumAprovado += parseMoney(m.qreal);
    s.valorAcum += parseMoney(m.vtotal);
    s.count++;
    if (!(s.vunit > 0)) s.vunit = parseMoney(m.vunit);
    // Compatibilidade: medições antigas/avulsas trazem a própria quantidade prevista.
    if (!s.temOrcamento) s.qprev = Math.max(s.qprev, parseMoney(m.qprev));
  });

  todas.forEach(m => {
    registrarEmpreiteiro(medicaoServiceKey(m), m.equipe);
    registrarEmpreiteiro(medicaoServiceKey(m), m.empreiteiro);
  });

  const lista = todas.filter(m =>
    inPeriod(m.semana || m.data) &&
    (!etapaFilter || normalizeText(m.etapa) === etapaFilter) &&
    (!aprovFilter || medicaoAprovacao(m) === aprovFilter) &&
    servicoDoEmpreiteiro(medicaoServiceKey(m))
  );

  lista.filter(m => medicaoAprovacao(m) === 'Pendente').forEach(m => {
    const s = ensureServico(medicaoServiceKey(m));
    s.aprovPend += parseMoney(m.vtotal);
  });

  const servicosArr = [...servicos.values()]
    .filter(s => (!etapaFilter || normalizeText(s.etapa) === etapaFilter))
    .filter(s => servicoDoEmpreiteiro(s.key))
    .map(s => ({
      ...s,
      saldo: s.qprev - s.qacum,
      pct: s.qprev > 0 ? (s.qacum / s.qprev) * 100 : null,
      aprovacaoExibicao: medicaoAprovacaoExibicao({
        aprovacao: 'Aprovada', qprev: s.qprev, qacum: s.qacumAprovado, unid: s.unid
      })
    }))
    .filter(s => s.temOrcamento || s.count > 0)
    .sort((a, b) => (a.etapa || '').localeCompare(b.etapa || '') || (a.desc || '').localeCompare(b.desc || ''));

  // "Valor medido" exclui rejeitadas, como o acumulado por servico e o financeiro.
  const valorMedido = lista.filter(m => medicaoAprovacao(m) !== 'Rejeitada').reduce((a, m) => a + parseMoney(m.vtotal), 0);
  const aAprovar = lista.filter(m => medicaoAprovacao(m) === 'Pendente').reduce((a, m) => a + parseMoney(m.vtotal), 0);
  const aprovado = lista.filter(m => medicaoAprovacao(m) === 'Aprovada').reduce((a, m) => a + parseMoney(m.vtotal), 0);
  const rejeitado = lista.filter(m => medicaoAprovacao(m) === 'Rejeitada').reduce((a, m) => a + parseMoney(m.vtotal), 0);

  // Peso: valor do orçamento quando existe; senão, o valor já medido (legado).
  const comPeso = servicosArr
    .map(s => ({ s, peso: (s.temOrcamento && s.vtotal > 0) ? s.vtotal : s.valorAcum }))
    .filter(x => x.s.qprev > 0 && x.peso > 0);
  const pesoTotal = comPeso.reduce((a, x) => a + x.peso, 0);
  const fisico = pesoTotal > 0
    ? comPeso.reduce((a, x) => a + Math.min(100, Math.max(0, x.s.pct == null ? 0 : x.s.pct)) * x.peso, 0) / pesoTotal
    : null;

  return {
    servicos: servicosArr,
    medicoes: lista.slice().sort((a, b) => (b.semana || '').localeCompare(a.semana || '')),
    totais: {
      valorMedido, aAprovar, aprovado, rejeitado,
      fisico,
      retrabalho: lista.reduce((a, m) => a + parseMoney(m.retrQtd), 0),
      count: lista.length
    }
  };
};

/**
 * Percentual de medição para exibição (fix/medicao-percentual-teto-100).
 * O número exibido trava em 100% e `over` sinaliza que o acumulado real
 * passou do previsto (ex.: 200% medido mostra 100% + aviso "acima do
 * previsto"). O cálculo subjacente (qacum, valores em R$) não muda e a
 * aprovação continua liberada.
 */
function medicaoPctExibicao(pct) {
  if (pct == null || !Number.isFinite(Number(pct))) return { texto: null, over: false };
  const v = Number(pct);
  return { texto: `${Math.min(100, Math.max(0, v)).toFixed(1)}%`, over: v > 100 };
}

/** Quantidade já medida de um serviço, excluindo o registro em edição. */
const medicaoQuantidadeAnterior = (db, info = {}) => {
  const key = info.serviceId || info.orcKey
    || [info.obra, info.etapa, info.servico].map(normalizeText).join('|');
  const excludeIdx = Number.isInteger(info.excludeIdx) ? info.excludeIdx : -1;
  return (db.medicao || []).reduce((acc, m, i) => {
    if (!m || i === excludeIdx || m.obra !== info.obra) return acc;
    if (medicaoAprovacao(m) === 'Rejeitada') return acc;
    return medicaoServiceKey(m) === key ? acc + parseMoney(m.qreal) : acc;
  }, 0);
};

/**
 * Valor realmente gravado no lançamento de presença.
 * Regra do app: usa o valor histórico da diária (não o valor atual do cadastro),
 * para que reajustes futuros não alterem o passado.
 */
/**
 * Regra única de custo de presença (fix/hora-extra-meio-periodo-regra-unica,
 * aprovada 2026-12-08). Usada pelo formulário (calcPresenca/calcTotalManual),
 * pela normalização em renderPresenca e pelo financeiro (getPresencaCusto):
 * - Falta → 0.
 * - Base: Presente → diária cheia; Meio período → diária / 2.
 * - Extra: hextra × (diária / 8) × 1,5, somada à base. Informal não tem extra.
 * - hnorm = 0: sem base — só as extras (ou, sem extra, diária/2 se Meio período,
 *   senão 0). O status continua sendo escolha livre de quem lança.
 */
function calcCustoPresenca({ diaria = 0, presenca = '', hnorm = 0, hextra = 0, isInformal = false } = {}) {
  const d = Number(diaria) || 0;
  if (!(d > 0)) return 0;
  const status = normalizeText(presenca);
  if (status === 'falta') return 0;
  const hn = Math.max(0, Number(hnorm) || 0);
  const he = isInformal ? 0 : Math.max(0, Number(hextra) || 0);
  const extra = he * (d / 8) * 1.5;
  if (hn <= 0) {
    if (he > 0) return extra;
    return (status === 'meio periodo' || status === 'meio-periodo') ? d / 2 : 0;
  }
  const base = (status === 'meio periodo' || status === 'meio-periodo') ? d / 2 : d;
  return base + extra;
}

// Dias trabalhados de um registro: meio período vale 0,5 dia em toda
// contagem (quadro semanal, folha, fechamento, saldo). Falta e status
// desconhecido valem 0.
const presencaDiasTrabalhados = (p) => {
  const status = normalizeText(p && p.presenca);
  if (status === 'presente') return 1;
  if (status === 'meio periodo' || status === 'meio-periodo') return 0.5;
  return 0;
};

// 2.5 -> "2,5"; 3 -> "3" (pt-BR, sem zero à direita).
const formatarDiasPresenca = (dias) => {
  const v = Math.round((Number(dias) || 0) * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ',');
};

const getPresencaCusto = (p) => {
  if (!p) return 0;
  const presenca = normalizeText(p.presenca);
  if (presenca === 'falta') return 0;

  let diariaGravada = parseMoney(p.diaria);
  let vinculo = p.vinculo;
  let worker = null;
  // Registros antigos podem não ter a diária gravada. Nesse caso, usa a diária
  // atual do cadastro apenas como fallback; o valor histórico continua tendo prioridade.
  // Código reaproveitado com outro nome não casa (mesma trava do CLT).
  if (typeof DB !== 'undefined' && Array.isArray(DB.trabalhadores)) {
    worker = DB.trabalhadores.find(t => t && (p.trab
      ? String(t.cod) === String(p.trab) && (!p.nome || normalizeText(t.nome) === normalizeText(p.nome))
      : t.nome === p.nome)) || null;
    if (worker) {
      if (!(diariaGravada > 0)) diariaGravada = parseMoney(worker.diaria);
      if (!vinculo) vinculo = worker.vinculo;
    }
  }
  // CLT (vínculo + salário base): ponto alimenta o fechamento mensal,
  // nunca gera diária — mesmo com total gravado divergente.
  if (worker && trabalhadorCLT(worker)) return 0;

  const totalGravado = parseMoney(p.total);
  const calculado = diariaGravada > 0
    ? calcCustoPresenca({ diaria: diariaGravada, presenca: p.presenca, hnorm: p.hnorm, hextra: p.hextra, isInformal: vinculo === 'Informal' })
    : null;
  // Meio período e informal têm teto pela regra (metade + extra; informal
  // sem extra): total gravado acima disso é resíduo de formulário que não
  // recalculou ao trocar o status (print 24/12/2026: Raimundo meio período
  // com total cheio de R$ 70) e não pode entrar em folha/financeiro/saldo.
  // Total manual MENOR que o calculado continua valendo (desconto acerto).
  // Sem diária conhecida não há como conferir: o total gravado manda.
  const temTeto = presenca === 'meio periodo' || presenca === 'meio-periodo'
    || normalizeText(vinculo) === 'informal';
  if (temTeto && calculado != null) {
    return totalGravado > 0 ? Math.min(totalGravado, calculado) : calculado;
  }
  // Presente: total gravado é override manual preservado.
  if (totalGravado > 0) return totalGravado;
  return calculado || 0;
};

// ==================== SALDO DO DIARISTA ====================
// O custo do diarista nasce uma única vez, na presença. Pagamento manual
// vinculado a ele (adiantamento ou baixa da folha pelo Financeiro) é caixa
// que abate esse saldo; nunca um segundo custo. O marcador
// `pagamentoDiarista` distingue esse lançamento do adiantamento de
// empreiteiro, que compensa medição. Destino legado `trab:` sozinho não
// basta: empreiteiro também pode estar cadastrado como trabalhador e o
// adiantamento antigo dele usava esse destino.
const centavosSaldoDiarista = (v) => Math.round(((Number(v) || 0) + 1e-9) * 100) / 100;

const codigoTrabalhadorLancamento = (f) => {
  const destino = String((f && f.destino) || '');
  if (destino.startsWith('trab:')) return destino.slice(5);
  return f && f.trab ? String(f.trab) : '';
};

const trabalhadorDoLancamentoDiarista = (db, f) => {
  const trabalhadores = (db && db.trabalhadores) || [];
  const cod = codigoTrabalhadorLancamento(f);
  if (cod) return trabalhadores.find(t => t && String(t.cod) === cod) || null;
  if (f && f.pagamentoDiarista && f.forn) {
    return trabalhadores.find(t => t && normalizeText(t.nome) === normalizeText(f.forn)) || null;
  }
  return null;
};

const ehPagamentoDiarista = (db, f) => Boolean(f) && f.pagamentoDiarista === true;

const presencaDoTrabalhador = (p, t) => {
  if (!p || !t) return false;
  if (p.trab) return String(p.trab) === String(t.cod);
  return normalizeText(p.nome) === normalizeText(t.nome);
};

const lancamentoVinculadoSaldoDiarista = (f, t) => {
  if (!f || !t) return false;
  // Destino explicito de empreiteiro nao abate saldo de diarista, mesmo
  // com o mesmo nome cadastrado como trabalhador: sao pools separados.
  if (String(f.destino || '').startsWith('emp:')) return false;
  if (t.admissao && f.data && String(f.data) < String(t.admissao)) return false;
  const cod = codigoTrabalhadorLancamento(f);
  if (cod) return cod === String(t.cod);
  if (f.source === 'pre') return normalizeText(f.forn) === normalizeText(t.nome);
  return ['adiantamento', 'empreiteiro'].includes(normalizeText(f.tipo))
    && normalizeText(f.forn) === normalizeText(t.nome);
};

const valorFaceLancamentoSaldo = (f) => {
  const real = parseMoney(f && f.real);
  return real > 0 ? real : parseMoney(f && f.prev);
};

const valorPagoLancamentoSaldo = (f) => {
  const status = normalizePgtoStatus(f && (f.status || f.pgtoStatus));
  const face = valorFaceLancamentoSaldo(f);
  if (status === 'Pago') return centavosSaldoDiarista(face);
  if (status === 'Parcial') {
    const pago = parseMoney(f && f.valpago);
    return centavosSaldoDiarista(face > 0 ? Math.min(pago, face) : pago);
  }
  return 0;
};

/**
 * Saldo a receber do diarista, com a composição que o modal exibe.
 * `options.obra` recorta as presenças da obra (pagamento antigo sem obra
 * continua abatendo: o trabalhador recebeu, esteja em qual obra estiver);
 * `options.data` acumula só até a data do lançamento. Almoço não entra:
 * é custo da obra com terceiro, não ganho do trabalhador. CLT não tem
 * saldo de diária (fecha mensal). `excludeFinanceiroIdx` tira o próprio
 * lançamento ao editar, para ele não abater contra si mesmo.
 */
const saldoDiarista = (db, trabalhador, options = {}) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  const t = trabalhador || {};
  const ehCLT = trabalhadorCLT(t);
  const obra = options.obra ? String(options.obra) : '';
  const data = options.data ? String(options.data).slice(0, 10) : '';
  const aposAdmissao = (d) => !t.admissao || !d || String(d) >= String(t.admissao);

  let gerado = 0;
  let pagoPresenca = 0;
  let presencas = 0;
  if (!ehCLT) {
    (safeDb.presenca || []).forEach(p => {
      if (!presencaDoTrabalhador(p, t) || !aposAdmissao(p.data)) return;
      if (obra && String(p.obra || '') !== obra) return;
      if (data && (!p.data || String(p.data) > data)) return;
      const total = getPresencaCusto(p);
      if (!(total > 0)) return;
      presencas++;
      gerado += total;
      const status = normalizePgtoStatus(p.pgtoStatus);
      if (status === 'Pago') pagoPresenca += total;
      else if (status === 'Parcial') pagoPresenca += Math.min(parseMoney(p.valpago), total);
    });
  }

  let pagoManual = 0;
  // Reservado: parte ainda nao paga de lancamento pagamentoDiarista ja
  // lancado (face - pago). Ela ja abate a presenca no Financeiro e na
  // folha em lote (alocacaoPagamentosDiarista), entao o saldo que o
  // modal sugere tambem desconta — senao um novo adiantamento sugere
  // pagar o mesmo valor duas vezes (print 24/12/2026: quatro
  // adiantamentos Pendentes abatendo presenca como se pagos). So o
  // marcador pagamentoDiarista reserva: legado sem marcador nao abate
  // presenca e nao entra aqui.
  let reservadoManual = 0;
  (safeDb.financeiro || []).forEach((f, idx) => {
    if (idx === options.excludeFinanceiroIdx) return;
    if (!lancamentoVinculadoSaldoDiarista(f, t)) return;
    if (obra && f.obra && String(f.obra) !== obra) return;
    if (data && f.data && String(f.data) > data) return;
    const pago = valorPagoLancamentoSaldo(f);
    pagoManual += pago;
    if (ehPagamentoDiarista(safeDb, f)) {
      reservadoManual += Math.max(0, valorFaceLancamentoSaldo(f) - pago);
    }
  });

  gerado = centavosSaldoDiarista(gerado);
  pagoPresenca = centavosSaldoDiarista(pagoPresenca);
  pagoManual = centavosSaldoDiarista(pagoManual);
  reservadoManual = centavosSaldoDiarista(reservadoManual);
  const jaPago = centavosSaldoDiarista(pagoPresenca + pagoManual);
  const saldo = centavosSaldoDiarista(gerado - jaPago);

  // Folha aberta: mesmo recorte do Fechamento de Folha em "Todas as
  // Pendências" (obra + código + nome do registro, presença não paga,
  // devido = total gravado − parcial já pago), sem corte de admissão nem
  // de data. É o número que o Tony usa para pagar; o saldo histórico
  // integral acima continua existindo, rotulado, e a diferença entre os
  // dois sai decomposta por motivo — nunca divergência silenciosa.
  // Print 24/12/2026 (Valdenir): folha 23 dias/R$ 1.610,00 × histórico
  // R$ 14.455,00 − R$ 13.055,00 = R$ 1.400,00; os R$ 210,00 são 3 diárias
  // pendentes que a folha conta e o histórico não (ex.: antes da
  // admissão cadastrada).
  let folhaAbertaBruta = 0;
  let folhaAbertaDias = 0;
  const divergenciasMap = new Map();
  const addDivergencia = (motivo, valor, dias = 1) => {
    const v = centavosSaldoDiarista(valor);
    if (Math.abs(v) < 0.005) return;
    const atual = divergenciasMap.get(motivo) || { motivo, valor: 0, dias: 0 };
    atual.valor = centavosSaldoDiarista(atual.valor + v);
    atual.dias += dias;
    divergenciasMap.set(motivo, atual);
  };
  if (!ehCLT) {
    (safeDb.presenca || []).forEach(p => {
      if (!p) return;
      if (obra && String(p.obra || "") !== obra) return;
      const nomeMatch = normalizeText(p.nome) === normalizeText(t.nome);
      const codMatch = Boolean(p.trab) && String(p.trab) === String(t.cod);
      const status = normalizePgtoStatus(p.pgtoStatus);
      const custo = getPresencaCusto(p);
      const pagoPres = custo > 0
        ? (status === "Pago" ? custo
          : (status === "Parcial" ? Math.min(parseMoney(p.valpago), custo) : 0))
        : 0;
      const incluidoHistorico = aposAdmissao(p.data)
        && (!data || (p.data && String(p.data) <= data));
      const contribHistorico = incluidoHistorico && custo > 0
        ? centavosSaldoDiarista(custo - pagoPres) : 0;
      if (!nomeMatch || !codMatch) {
        // Histórico conta por código mesmo com outro nome (código
        // reaproveitado); a folha agrupa por nome e não mostra aqui.
        if (codMatch && presencaDoTrabalhador(p, t)) {
          addDivergencia("codigo_reaproveitado_outro_nome", -contribHistorico, presencaDiasTrabalhados(p));
        } else if (nomeMatch && !p.trab) {
          addDivergencia("sem_codigo_fora_da_folha", -contribHistorico, presencaDiasTrabalhados(p));
        }
        return;
      }
      const devidoFolha = status === "Pago" ? 0
        : centavosSaldoDiarista(custo
          - (status === "Parcial" ? parseMoney(p.valpago) : 0));
      if (devidoFolha > 0) {
        folhaAbertaBruta += devidoFolha;
        folhaAbertaDias += presencaDiasTrabalhados(p);
      }
      const diff = centavosSaldoDiarista(
        Math.max(0, devidoFolha) - contribHistorico);
      if (diff !== 0) {
        let motivo = "valor_divergente";
        if (!aposAdmissao(p.data)) motivo = "antes_da_admissao";
        else if (data && p.data && String(p.data) > data) motivo = "apos_a_data";
        else if (normalizeText(p.presenca) === "falta") motivo = "falta_com_total";
        else if (status === "Pago") motivo = "status_pago_nao_exato";
        addDivergencia(motivo, diff, presencaDiasTrabalhados(p));
      }
    });
  }
  folhaAbertaBruta = centavosSaldoDiarista(folhaAbertaBruta);
  if (reservadoManual > 0) {
    addDivergencia('reservado_lancamento_pendente', -reservadoManual, 0);
  }
  const folhaAbertaLiquida = centavosSaldoDiarista(
    folhaAbertaBruta - pagoManual - reservadoManual);
  const diferencaFolhaHistorico = centavosSaldoDiarista(folhaAbertaLiquida - saldo);
  return {
    ehCLT, gerado, pagoPresenca, pagoManual, reservadoManual, jaPago, saldo,
    saldoPositivo: Math.max(0, saldo), presencas,
    folhaAbertaBruta, folhaAbertaDias, folhaAbertaLiquida,
    folhaAbertaPositiva: Math.max(0, folhaAbertaLiquida),
    diferencaFolhaHistorico,
    divergenciasFolhaHistorico: [...divergenciasMap.values()]
  };
};
window.saldoDiarista = saldoDiarista;
window.ehPagamentoDiarista = ehPagamentoDiarista;

/**
 * Aloca cada pagamento de diarista contra as presenças em aberto do mesmo
 * trabalhador/obra, FIFO. A parte já paga e a parte ainda pendente do
 * lançamento abatem o aPagar da presença: sem isso, adiantamento parcial
 * de R$ 1.000 com R$ 400 pagos sobre saldo de R$ 1.500 mostraria
 * R$ 1.100 (presença) + R$ 600 (lançamento) = R$ 1.700 a pagar, quando o
 * caixa futuro é R$ 1.100. Calculado sobre os arrays inteiros, antes dos
 * filtros de período, como a compensação de medição.
 */
const alocacaoPagamentosDiarista = (fin, pres, trabalhadores) => {
  const db = { financeiro: fin || [], presenca: pres || [], trabalhadores: trabalhadores || [] };
  const porFinanceiro = new Map();
  const porPresenca = new Map();
  const ordem = (item) => `${String(item.data || '')}|${String(item.idx).padStart(12, '0')}`;

  const pagamentos = [];
  (fin || []).forEach((f, idx) => {
    if (!ehPagamentoDiarista(db, f)) return;
    if (normalizeText(f.tipo).includes('desconto')) return;
    const trabalhador = trabalhadorDoLancamentoDiarista(db, f);
    if (trabalhador && trabalhadorCLT(trabalhador)) return;
    const face = valorFaceLancamentoSaldo(f);
    if (!(face > 0)) return;
    const pago = valorPagoLancamentoSaldo(f);
    pagamentos.push({
      idx, f, data: f.data || '', trabalhador,
      cod: codigoTrabalhadorLancamento(f),
      nome: (trabalhador && trabalhador.nome) || f.forn || '',
      restantePago: pago,
      restantePendente: centavosSaldoDiarista(Math.max(0, face - pago)),
      abatido: 0, abatidoPago: 0, abatidoPendente: 0
    });
  });
  pagamentos.sort((a, b) => ordem(a).localeCompare(ordem(b)));

  const abertas = [];
  (pres || []).forEach((p, idx) => {
    const total = getPresencaCusto(p);
    if (!(total > 0)) return;
    const status = normalizePgtoStatus(p.pgtoStatus);
    const pagoProprio = status === 'Pago'
      ? total
      : (status === 'Parcial' ? Math.min(parseMoney(p.valpago), total) : 0);
    const aberto = centavosSaldoDiarista(total - pagoProprio);
    if (!(aberto > 0)) return;
    abertas.push({
      idx, p, data: p.data || '', restante: aberto,
      abatido: 0, abatidoPago: 0, abatidoPendente: 0
    });
  });
  abertas.sort((a, b) => ordem(a).localeCompare(ordem(b)));

  const mesmoTrabalhador = (pagamento, aberta) => {
    const p = aberta.p;
    if (pagamento.cod && p.trab) return String(p.trab) === pagamento.cod;
    if (pagamento.trabalhador) return presencaDoTrabalhador(p, pagamento.trabalhador);
    return !p.trab && normalizeText(p.nome) === normalizeText(pagamento.nome);
  };

  pagamentos.forEach(pagamento => {
    abertas.forEach(aberta => {
      if (!(aberta.restante > 0)) return;
      if (!(pagamento.restantePago > 0) && !(pagamento.restantePendente > 0)) return;
      if (!mesmoTrabalhador(pagamento, aberta)) return;
      if (pagamento.f.obra && String(aberta.p.obra || '') !== String(pagamento.f.obra)) return;
      if (pagamento.trabalhador && pagamento.trabalhador.admissao
        && aberta.p.data && String(aberta.p.data) < String(pagamento.trabalhador.admissao)
        && normalizeText(aberta.p.nome) !== normalizeText(pagamento.nome)) return;

      const usoPago = centavosSaldoDiarista(Math.min(aberta.restante, pagamento.restantePago));
      aberta.restante = centavosSaldoDiarista(aberta.restante - usoPago);
      pagamento.restantePago = centavosSaldoDiarista(pagamento.restantePago - usoPago);
      const usoPendente = centavosSaldoDiarista(Math.min(aberta.restante, pagamento.restantePendente));
      aberta.restante = centavosSaldoDiarista(aberta.restante - usoPendente);
      pagamento.restantePendente = centavosSaldoDiarista(pagamento.restantePendente - usoPendente);

      const uso = centavosSaldoDiarista(usoPago + usoPendente);
      if (!(uso > 0)) return;
      pagamento.abatido = centavosSaldoDiarista(pagamento.abatido + uso);
      pagamento.abatidoPago = centavosSaldoDiarista(pagamento.abatidoPago + usoPago);
      pagamento.abatidoPendente = centavosSaldoDiarista(pagamento.abatidoPendente + usoPendente);
      aberta.abatido = centavosSaldoDiarista(aberta.abatido + uso);
      aberta.abatidoPago = centavosSaldoDiarista(aberta.abatidoPago + usoPago);
      aberta.abatidoPendente = centavosSaldoDiarista(aberta.abatidoPendente + usoPendente);
    });
    porFinanceiro.set(pagamento.idx, {
      abatido: pagamento.abatido,
      abatidoPago: pagamento.abatidoPago,
      abatidoPendente: pagamento.abatidoPendente,
      excedente: centavosSaldoDiarista(pagamento.restantePago + pagamento.restantePendente)
    });
  });
  abertas.forEach(aberta => {
    if (aberta.abatido > 0) {
      porPresenca.set(aberta.idx, {
        abatido: aberta.abatido,
        abatidoPago: aberta.abatidoPago,
        abatidoPendente: aberta.abatidoPendente
      });
    }
  });
  return { porFinanceiro, porPresenca };
};

window.alocacaoPagamentosDiarista = alocacaoPagamentosDiarista;

function buildFinancePeriodBounds(options = {}) {
  let dataInicio = options.dataInicio || '';
  let dataFim = options.dataFim || '';
  const year = options.ano != null ? options.ano : options.year;
  const month = options.mes != null ? options.mes : options.month;

  if (!dataInicio && !dataFim && year != null && month != null) {
    const y = parseInt(year);
    const m = parseInt(month);
    dataInicio = `${y}-${String(m).padStart(2, '0')}-01`;
    const lastDay = new Date(y, m, 0).getDate();
    dataFim = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  } else if (!dataInicio && !dataFim && options.tipo) {
    const periodo = getPeriodoOptions(options);
    dataInicio = periodo.dataInicio;
    dataFim = periodo.dataFim;
  }
  return { dataInicio, dataFim };
}

function buildFinanceDateFilter(options = {}) {
  const { dataInicio, dataFim } = buildFinancePeriodBounds(options);

  return (date) => {
    if (!dataInicio && !dataFim) return true;
    if (!date) return false;
    if (dataInicio && date < dataInicio) return false;
    if (dataFim && date > dataFim) return false;
    return true;
  };
}

/**
 * Fonte única de lançamentos financeiros do app.
 * Manuais + presença + medições + almoços, todos normalizados e com o valor
 * histórico efetivamente gravado em cada origem.
 *
 * Custo x caixa (branch 3 do plano de adiantamentos): o custo conta uma vez,
 * na medição (bruto executado); adiantamento é só caixa. Cada entrada carrega
 * `custo`/`custoRealizado` (o que soma nos KPIs de custo) separados do valor
 * de face (`valor`/`valorRealizado`, exibido na linha) e do caixa
 * (`jaPago`/`pendente`). Para adiantamento, custo é 0 e o caixa conta; para
 * medição, custo é o bruto e o caixa é o líquido. KPI `total` é custo,
 * `pago` é caixa pago e `aPagar` é caixa futuro (líquido esperado).
 *
 * `options.orcamento`/`options.trabalhadores` (opcionais) dão o contexto do
 * contrato (empreiteiro da linha do orçamento, nome do trabalhador do
 * adiantamento) para o aPagar pré-baixa; sem eles, o casamento usa
 * equipe/forn/destino dos próprios lançamentos.
 *
 * CLT: com `options.trabalhadores`, a presença de quem é CLT (vínculo +
 * salário base) NÃO vira diária — o ponto alimenta o fechamento mensal.
 * O fechamento em si só entra com `options.incluirCLT` (Financeiro) e
 * período definido: uma linha calculada por funcionário/competência
 * tocada pelo período, obra "Geral" (custo da empresa, sem rateio —
 * filtro de obra exclui), custo = custo do mês, aPagar = idem, líquido
 * e provisões só no detalhe (provisão fora do KPI). Sem incluirCLT
 * (Hoje/Dashboard/relatório de obra), nenhum mês CLT é inventado.
 * `options.config` é a config da empresa (percentual de encargos).
 */
function buildFinanceEntries(fin, pres, med, alm, options = {}) {
  const entries = [];
  const filterDate = buildFinanceDateFilter(options);
  const filterObra = options.obra
    ? (value) => (value || 'Geral') === options.obra
    : () => true;

  // Compensável esperado de cada medição aprovada ainda em aberto, sem
  // gravar nada: o pendente do contrato (adiantamentos pagos -
  // compensações já registradas) é alocado FIFO entre as medições em
  // aberto do mesmo contrato (data, depois índice), como a gravação faz —
  // sem alocação, duas medições de 1.500 com pendente de 2.000 mostrariam
  // aPagar 0 + 0 em vez de 0 + 1.000. Calculado sobre os arrays inteiros
  // (antes dos filtros de período/obra): adiantamento de outro mês compensa
  // a medição deste mês. Parcial já compensada pode receber alocação
  // adicional sobre a falta restante; o mapa guarda só o adicional
  // esperado, separado do `compensado` já gravado. Só adiantamento JÁ PAGO
  // compensa, e só medição APROVADA entra na fila: aprovação pendente não
  // reserva nem compensa antes de aprovada.
  const compensavelPorMedicao = new Map();
  const contexto = {
    financeiro: fin || [], medicao: med || [],
    orcamento: options.orcamento || [], trabalhadores: options.trabalhadores || [],
    obras: options.obras || []
  };
  {

    const porContrato = new Map();
    (med || []).forEach((m, i) => {
      if (!m || medicaoAprovacao(m) !== 'Aprovada') return;
      if (normalizePgtoStatus(m.pgtoStatus) === 'Pago') return;
      if (!(parseMoney(m.vtotal) > 0)) return;
      const empreiteiro = empreiteiroDaMedicao(contexto, m);
      if (!empreiteiro) return;
      const chave = `${m.obra || ''}|${normalizeText(empreiteiro)}`;
      if (!porContrato.has(chave)) {
        porContrato.set(chave, { obra: m.obra || '', empreiteiro, itens: [] });
      }
      porContrato.get(chave).itens.push({ m, i });
    });
    porContrato.forEach(({ obra, empreiteiro, itens }) => {
      let restante = adiantamentoPendente(contexto, obra, empreiteiro);
      itens
        .sort((a, b) => String(a.m.semana || a.m.data || '')
          .localeCompare(String(b.m.semana || b.m.data || '')) || a.i - b.i)
        .forEach(({ m, i }) => {
          const bruto = parseMoney(m.vtotal);
          const caixaAntes = (normalizePgtoStatus(m.pgtoStatus) === 'Parcial'
            || m.compensado != null)
            ? Math.min(Math.max(0, parseMoney(m.valpago)), bruto) : 0;
          const compensadoGravado = Math.min(
            bruto, Math.max(0, parseMoney(m.compensado)));
          const compensavel = Math.round(
            Math.min(restante,
              Math.max(0, bruto - caixaAntes - compensadoGravado)) * 100) / 100;
          compensavelPorMedicao.set(i, compensavel);
          restante = Math.round((restante - compensavel) * 100) / 100;
        });
    });
  }

  // Estado de compensação de cada adiantamento (branch 4, só exibição):
  // quanto já foi compensado, quanto resta a compensar e o selo do
  // Financeiro. Calculado sobre os arrays inteiros, como o compensável
  // acima: filtro de período não muda o estado do lançamento.
  const compensacaoAdiantamentos = compensacaoPorAdiantamento(contexto);
  // Pagamento de diarista abate as presenças em aberto (ver
  // alocacaoPagamentosDiarista): custo uma vez, na presença; o lançamento
  // manual é só caixa e o aPagar cai pelo valor abatido.
  const alocacaoDiarista = alocacaoPagamentosDiarista(fin, pres, contexto.trabalhadores);

  // Fechamento do contrato (branch 6): quando o contrato do adiantamento
  // está executado por completo (ou a obra concluída), a parte ainda não
  // compensada dele não é mais "a compensar" — é saldo a receber do
  // empreiteiro. Só exibição: custo/caixa das entradas não mudam, e sem
  // options.orcamento não há contrato a declarar completo (selo antigo).
  const saldoReceberPorContrato = new Map();
  const contratoComSaldoReceber = (f) => {
    const empreiteiro = empreiteiroDoLancamento(contexto, f);
    if (!empreiteiro) return false;
    const chave = `${f.obra || ''}|${normalizeText(empreiteiro)}`;
    if (!saldoReceberPorContrato.has(chave)) {
      saldoReceberPorContrato.set(chave,
        saldoReceberEmpreiteiro(contexto, f.obra || '', empreiteiro) > 0);
    }
    return saldoReceberPorContrato.get(chave);
  };

  (fin || []).forEach((f, i) => {
    if (!f || !filterDate(f.data) || !filterObra(f.obra)) return;
    const isDesconto = normalizeText(f.tipo).includes('desconto');
    const realRaw = parseMoney(f.real);
    const prevRaw = parseMoney(f.prev);
    // Usa o realizado quando informado; senão, o previsto é o valor efetivo do lançamento.
    const realEfetivo = realRaw > 0 ? realRaw : prevRaw;
    const valor = isDesconto ? -Math.abs(realEfetivo) : realEfetivo;
    const prev = isDesconto ? -Math.abs(prevRaw) : prevRaw;
    // `valorRealizado` é o que efetivamente aconteceu. Diferente de `valor`, ele
    // NÃO usa o previsto como fallback: lançamento só previsto não é custo realizado.
    const valorRealizado = isDesconto ? -Math.abs(realRaw) : realRaw;
    const valorPrevisto = isDesconto ? -Math.abs(prevRaw) : prevRaw;
    const status = normalizePgtoStatus(f.status || f.pgtoStatus);
    const valpagoRaw = parseMoney(f.valpago);
    const jaPago = status === 'Pago' ? valor : (status === 'Parcial' ? Math.min(valpagoRaw, valor) : 0);
    const pendente = isDesconto ? 0 : (status === 'Pago' ? 0 : Math.max(0, valor - jaPago));
    const categoria = categorizeFinanceType(f.tipo);
    // Adiantamento fora do custo: soma só no caixa (jaPago/pendente). O
    // valor de face continua na linha; quem soma custo usa custo*.
    // Pagamento de diarista idem, mesmo com tipo "Diarista": o custo já
    // está nas presenças que ele abate.
    const isAdiantamento = categoria === 'adiantamento';
    const isPagamentoDiarista = ehPagamentoDiarista(contexto, f);
    const abatimentoDiarista = isPagamentoDiarista
      ? alocacaoDiarista.porFinanceiro.get(i) : null;
    const compAdiant = isAdiantamento && !isPagamentoDiarista
      ? compensacaoAdiantamentos.get(i) : null;
    const saldoReceberAdiant = compAdiant && compAdiant.aCompensar > 0
      && contratoComSaldoReceber(f) ? compAdiant.aCompensar : 0;

    // Beneficiário exibido/buscável: adiantamento casa pelo destino
    // explícito ou trabalhador vinculado mesmo com `forn` vazio ou
    // divergente (é o mesmo casamento da compensação); nos demais
    // manuais, `forn` manda e o destino só preenche o vazio. Sem isso a
    // busca por beneficiário não encontrava o adiantamento.
    const benefSnapshot = (isAdiantamento ? empreiteiroDoLancamento(contexto, f) : '')
      || f.forn || empreiteiroDoLancamento(contexto, f) || '';
    // Nome ao vivo quando há vínculo estável: código do trabalhador
    // (diarista/CLT/adiantamento) ou linha do orçamento (serviceId).
    // Sem vínculo, o nome gravado é o último conhecido e fica.
    const destinoCod = String(f.destino || '').startsWith('trab:')
      ? String(f.destino).slice(5) : '';
    const trabalhadorFin = trabalhadorVinculado(
      contexto.trabalhadores, f.trab || destinoCod, '');
    const linhaFin = f.serviceId
      ? linhaOrcamentoVinculada(contexto.orcamento, f) : null;
    // Adiantamento/pagamento de empreiteiro sem serviceId: se o nome
    // gravado é alias (nome antigo) do contrato de uma medição da obra,
    // agrupa sob o nome atual do orçamento, junto das medições.
    let benefContrato = '';
    if (!trabalhadorFin && !linhaFin
      && (isAdiantamento || categoria === 'empreiteiro') && benefSnapshot) {
      const medicaoContrato = (contexto.medicao || []).find(m => m
        && String(m.obra || '') === String(f.obra || '')
        && aliasesEmpreiteiroMedicao(contexto, m)
          .some(n => normalizeText(n) === normalizeText(benefSnapshot)));
      if (medicaoContrato) {
        benefContrato = empreiteiroDaMedicao(contexto, medicaoContrato);
      }
    }
    const benef = textoAoVivo(
      (trabalhadorFin && trabalhadorFin.nome)
        || (linhaFin && (linhaFin.empreiteiro || linhaFin.equipe))
        || benefContrato,
      benefSnapshot);
    // Descrição manual editada manda. Só a gerada de adiantamento
    // ("Adiantamento — <nome>") acompanha a renomeação do beneficiário.
    const descFin = (isAdiantamento || isPagamentoDiarista)
      ? descricaoAdiantamentoAoVivo(f.desc || 'Lançamento manual', benef, [
        f.forn, benefSnapshot,
        String(f.destino || '').startsWith('emp:')
          ? String(f.destino).slice(4) : ''
      ])
      : (f.desc || 'Lançamento manual');

    entries.push({
      source: 'fin', idx: i, manual: true, auto: false,
      data: f.data || '', obra: f.obra || 'Geral',
      tipo: f.tipo || 'Geral',
      categoria,
      desc: descFin,
      forn: benef || f.forn || '', benef,
      destino: f.destino || '', trab: f.trab || '',
      etapa: textoAoVivo(linhaFin && linhaFin.etapa, f.etapa),
      nf: f.nf || '', pgto: f.pgto || '',
      serviceId: f.serviceId ? String(f.serviceId) : '',
      obs: f.obs || '',
      real: valor, prev, valor, hasPrev: prevRaw !== 0,
      valorRealizado, valorPrevisto,
      custo: isAdiantamento || isPagamentoDiarista ? 0 : valor,
      custoRealizado: isAdiantamento || isPagamentoDiarista ? 0 : valorRealizado,
      ...(isPagamentoDiarista ? {
        pagamentoDiarista: true,
        abatidoDiarista: abatimentoDiarista ? abatimentoDiarista.abatido : 0,
        abatidoDiaristaPago: abatimentoDiarista ? abatimentoDiarista.abatidoPago : 0,
        abatidoDiaristaPendente: abatimentoDiarista ? abatimentoDiarista.abatidoPendente : 0,
        excedenteDiarista: abatimentoDiarista ? abatimentoDiarista.excedente : valor
      } : {}),
      ...(compAdiant ? {
        adiantamentoCompensado: compAdiant.compensado,
        adiantamentoACompensar: compAdiant.aCompensar,
        adiantamentoSaldoReceber: saldoReceberAdiant,
        adiantamentoEstado: compAdiant.estado
      } : {}),
      status, jaPago, pendente,
      valpago: valpagoRaw,
      totalBruto: valor,
      // Baixa do fechamento CLT: o detalhe calculado fica gravado no
      // lançamento para o Financeiro continuar mostrando líquido/
      // encargos/provisões depois de pago (e suprimir o calculado).
      ...(f.cltDetalhe ? { clt: f.cltDetalhe, cltCompetencia: f.cltCompetencia || '' } : {}),
      origem: 'Lançamento manual'
    });
  });

  // Quem é CLT (vínculo + salário base) não gera diária: o ponto dele
  // alimenta extra/falta do fechamento mensal. Sem options.trabalhadores
  // não há como saber — aí a presença segue a regra antiga.
  const trabalhadoresCLT = (options.trabalhadores || []).filter(trabalhadorCLT);
  const presencaDeCLT = (p) => trabalhadoresCLT.some(t => {
    if (p.trab) {
      return String(p.trab) === String(t.cod)
        && (!p.nome || normalizeText(p.nome) === normalizeText(t.nome));
    }
    return normalizeText(p.nome) === normalizeText(t.nome);
  });

  (pres || []).forEach((p, i) => {
    if (!p || !filterDate(p.data) || !filterObra(p.obra)) return;
    if (presencaDeCLT(p)) return;
    const total = getPresencaCusto(p);
    if (!(total > 0)) return;
    const status = normalizePgtoStatus(p.pgtoStatus);
    const valpagoRaw = parseMoney(p.valpago);
    const jaPago = status === 'Pago' ? total : (status === 'Parcial' ? Math.min(valpagoRaw, total) : 0);
    // Pagamento manual de diarista já abateu parte (ou tudo) desta
    // presença: o aPagar cai pelo abatido, mas jaPago não sobe aqui —
    // o caixa já contou na linha do lançamento manual.
    const abatimento = alocacaoDiarista.porPresenca.get(i);
    const abatidoDiarista = abatimento ? abatimento.abatido : 0;
    const pendente = status === 'Pago'
      ? 0
      : Math.max(0, centavosSaldoDiarista(total - jaPago - abatidoDiarista));
    const trabalhadorPresenca = trabalhadorVinculado(
      contexto.trabalhadores, p.trab, '');
    const nome = textoAoVivo(
      trabalhadorPresenca && trabalhadorPresenca.nome,
      p.nome || p.trab || 'Trabalhador');
    const funcaoPresenca = textoAoVivo(
      trabalhadorPresenca && (trabalhadorPresenca.funcao || trabalhadorPresenca.cargo),
      p.funcao);

    entries.push({
      source: 'pre', idx: i, manual: false, auto: true,
      data: p.data || '', obra: p.obra || 'Geral',
      tipo: 'Diária', tipoOrigem: 'Diaristas',
      categoria: 'diaristas',
      desc: nome, forn: nome, benef: nome,
      etapa: '', nf: '', pgto: p.pgto || '',
      serviceId: p.serviceId ? String(p.serviceId) : '',
      obs: p.justif || p.obs || '',
      real: total, prev: 0, valor: total, hasPrev: false,
      valorRealizado: total, valorPrevisto: 0,
      custo: total, custoRealizado: total,
      status, jaPago, pendente,
      abatidoDiarista,
      abatidoDiaristaPago: abatimento ? abatimento.abatidoPago : 0,
      abatidoDiaristaPendente: abatimento ? abatimento.abatidoPendente : 0,
      valpago: valpagoRaw,
      totalBruto: total,
      trab: p.trab || '', funcao: funcaoPresenca,
      diasPresenca: presencaDiasTrabalhados(p),
      origem: 'Presença'
    });
  });

  (med || []).forEach((m, i) => {
    if (!m || !filterObra(m.obra)) return;
    if (medicaoAprovacao(m) === 'Rejeitada') return; // rejeitada não é custo
    const data = m.semana || m.data || '';
    if (!filterDate(data)) return;
    const total = parseMoney(m.vtotal);
    if (!(total > 0)) return;
    const status = normalizePgtoStatus(m.pgtoStatus);
    const valpagoRaw = parseMoney(m.valpago);
    // Compensação de adiantamento (branches 2-3): `compensado` é a parte do
    // valor da medição quitada com adiantamento já pago, gravada na baixa, e
    // `valpago` é o caixa (líquido). jaPago é caixa, nunca o bruto, senão o
    // board soma o adiantamento e a medição inteira (9.000 no canônico).
    // Pré-baixa, `compensavel` é o esperado (alocado acima, sem gravar) e o
    // aPagar já reflete o líquido esperado. Medição antiga sem o campo
    // mantém a regra histórica (Pago = total), mesmo com valpago
    // zerado/ausente: migração suave, sem reescrever dado.
    const temCompensacao = m.compensado != null;
    const compensado = Math.min(total, Math.max(0, parseMoney(m.compensado)));
    const compensacaoEsperada = Math.min(
      Math.max(0, total - compensado), compensavelPorMedicao.get(i) || 0);
    const compensavel = Math.round((compensado + compensacaoEsperada) * 100) / 100;
    const liquido = Math.round((total - compensavel) * 100) / 100;
    const jaPago = status === 'Pago'
      ? (temCompensacao ? Math.min(Math.max(0, valpagoRaw), liquido) : total)
      : ((status === 'Parcial' || temCompensacao)
        ? Math.min(Math.max(0, valpagoRaw), liquido) : 0);
    const pendente = status === 'Pago' ? 0 : Math.max(0, Math.round((liquido - jaPago) * 100) / 100);
    // Parcial também compensa: compensação gravada com falta restante é
    // pagamento parcial mesmo sem caixa novo; falta zerada é exibida como
    // Quitado pelo Financeiro/Medições a partir de jaPago + compensavel.
    const statusExibido = status !== 'Pago' && pendente > 0
      && (jaPago > 0 || compensado > 0) ? 'Parcial' : status;
    const linhaMedicao = linhaOrcamentoVinculada(contexto.orcamento, m);
    const equipe = textoAoVivo(
      linhaMedicao && (linhaMedicao.empreiteiro || linhaMedicao.equipe),
      m.equipe || m.empreiteiro || 'Equipe');
    const descMedicao = textoAoVivo(
      linhaMedicao && linhaMedicao.desc, m.servico || 'Medição');
    const etapaMedicao = textoAoVivo(linhaMedicao && linhaMedicao.etapa, m.etapa);

    entries.push({
      source: 'med', idx: i, manual: false, auto: true,
      data, obra: m.obra || 'Geral',
      tipo: 'Empreiteiro', tipoOrigem: 'Medição',
      categoria: 'empreiteiro',
      desc: descMedicao, forn: equipe, benef: equipe,
      etapa: etapaMedicao, nf: m.nf || '', pgto: m.pgto || '',
      serviceId: medicaoServiceKey(m),
      obs: m.obs || '',
      real: total, prev: 0, valor: total, hasPrev: false,
      valorRealizado: total, valorPrevisto: 0,
      custo: total, custoRealizado: total,
      status: statusExibido, jaPago, pendente,
      aprovacao: medicaoAprovacao(m),
      aprovacaoExibicao: medicaoAprovacaoExibicao({
        aprovacao: medicaoAprovacao(m), qprev: m.qprev,
        qacum: parseMoney(m.qacum) || (parseMoney(m.qant) + parseMoney(m.qreal)), unid: m.unid
      }),
      compensado, compensavel, compensacaoEsperada, liquido,
      compensacaoGravada: temCompensacao,
      valpago: valpagoRaw,
      totalBruto: total,
      origem: 'Medição'
    });
  });

  (alm || []).forEach((a, i) => {
    if (!a || !filterDate(a.data) || !filterObra(a.obra)) return;
    const total = parseMoney(a.vtotal);
    if (!(total > 0)) return;
    const status = normalizePgtoStatus(a.pgtoStatus || a.status);
    const valpagoRaw = parseMoney(a.valpago);
    const jaPago = status === 'Pago' ? total : (status === 'Parcial' ? Math.min(valpagoRaw, total) : 0);
    const pendente = status === 'Pago' ? 0 : Math.max(0, total - jaPago);
    const trabalhadorAlmoco = trabalhadorVinculado(
      contexto.trabalhadores, a.trab || a.cod || a.trabalhador, '');
    const nome = textoAoVivo(
      trabalhadorAlmoco && trabalhadorAlmoco.nome,
      a.empreiteiro || 'Equipe');

    entries.push({
      source: 'alm', idx: i, manual: false, auto: true,
      data: a.data || '', obra: a.obra || 'Geral',
      tipo: 'Almoço', tipoOrigem: 'Almoço',
      categoria: 'almoco',
      desc: nome, forn: nome, benef: nome,
      etapa: '', nf: '', pgto: '',
      serviceId: a.serviceId ? String(a.serviceId) : '',
      obs: a.obs || '',
      real: total, prev: 0, valor: total, hasPrev: false,
      valorRealizado: total, valorPrevisto: 0,
      custo: total, custoRealizado: total,
      status, jaPago, pendente,
      valpago: valpagoRaw,
      totalBruto: total,
      qtd: parseMoney(a.qtd),
      trab: a.trab || a.cod || a.trabalhador || '',
      origem: 'Almoço'
    });
  });

  // Fechamento mensal CLT calculado (só Financeiro, via incluirCLT).
  // Competência que toca o período entra inteira (custo mensal fixo,
  // sem rateio por dia nem por obra). Baixa já gravada (lançamento
  // manual com cltCompetencia do mesmo trabalhador) suprime o
  // calculado: o manual pago é a mesma obrigação, contar os dois
  // dobraria o mês. Lançamento manual CLT avulso (sem cltCompetencia)
  // não suprime nada — pode ser adiantamento salarial ou guia avulsa.
  if (options.incluirCLT && !options.obra) {
    const bounds = buildFinancePeriodBounds(options);
    if (bounds.dataInicio && bounds.dataFim) {
      const baixasCLT = new Set((fin || [])
        .filter(f => f && f.cltCompetencia && f.trab)
        .map(f => `${f.trab}|${f.cltCompetencia}`));
      const competencias = [];
      let cursor = bounds.dataInicio.slice(0, 7);
      const ultima = bounds.dataFim.slice(0, 7);
      while (cursor <= ultima && competencias.length < 60) {
        competencias.push(cursor);
        const [ano, mes] = cursor.split('-').map(Number);
        const prox = new Date(Date.UTC(ano, mes, 1));
        cursor = `${prox.getUTCFullYear()}-${String(prox.getUTCMonth() + 1).padStart(2, '0')}`;
      }
      (options.trabalhadores || []).forEach((t, trabIdx) => {
        if (!trabalhadorCLT(t)) return;
        const status = normalizeText(t.status);
        if (status && status !== 'ativo') return;
        competencias.forEach(comp => {
          if (baixasCLT.has(`${t.cod}|${comp}`)) return;
          const fechamento = calcFechamentoCLT(t, comp, pres || [], options.config || {});
          if (!fechamento) return;
          const [ano, mes] = comp.split('-').map(Number);
          const ultimoDia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
          entries.push({
            source: 'clt',
            // Único por trabalhador/competência (chave de seleção).
            idx: trabIdx * 100000 + ano * 12 + mes,
            manual: false, auto: true,
            data: `${comp}-${String(ultimoDia).padStart(2, '0')}`,
            obra: 'Geral',
            tipo: 'CLT', tipoOrigem: 'Fechamento mensal CLT',
            categoria: 'clt',
            desc: `Fechamento CLT ${String(mes).padStart(2, '0')}/${ano}`,
            forn: t.nome || '', benef: t.nome || '',
            etapa: '', nf: '', pgto: '', serviceId: '', obs: '',
            real: fechamento.custoMes, prev: 0, valor: fechamento.custoMes, hasPrev: false,
            valorRealizado: fechamento.custoMes, valorPrevisto: 0,
            custo: fechamento.custoMes, custoRealizado: fechamento.custoMes,
            status: 'Pendente', jaPago: 0, pendente: fechamento.custoMes,
            valpago: 0, totalBruto: fechamento.custoMes,
            trab: t.cod || '', funcao: fechamento.cargo,
            clt: fechamento, cltCompetencia: comp,
            origem: 'Fechamento CLT calculado'
          });
        });
      });
    }
  }

  const totalsByObra = {};
  const totalsByPeriod = {};
  const byCategory = {};
  FIN_CATEGORIES.forEach(c => {
    byCategory[c.key] = {
      key: c.key, label: c.label, icon: c.icon,
      total: 0, custo: 0, pago: 0, caixa: 0, aPagar: 0, count: 0
    };
  });
  let total = 0;
  let pago = 0;
  let aPagar = 0;

  entries.forEach(f => {
    // Totais de custo somam `custo`, nunca o valor de face: adiantamento
    // (custo 0) entra só em pago/aPagar (caixa). O previsto dele também não
    // é previsto de custo.
    const custo = f.custo != null ? f.custo : f.valor;
    const cod = f.obra || 'Geral';
    if (!totalsByObra[cod]) totalsByObra[cod] = { prev: 0, real: 0, diff: 0 };
    totalsByObra[cod].prev += f.categoria === 'adiantamento' || f.pagamentoDiarista ? 0 : f.prev;
    totalsByObra[cod].real += custo;
    totalsByObra[cod].diff = totalsByObra[cod].real - totalsByObra[cod].prev;

    const cat = byCategory[f.categoria] || byCategory.outros;
    cat.total += custo;
    cat.custo += custo;
    cat.pago += f.jaPago;
    cat.caixa += f.jaPago;
    cat.aPagar += f.pendente;
    cat.count++;

    total += custo;
    pago += f.jaPago;
    aPagar += f.pendente;

    if (f.data) {
      const pId = getPeriodLabel(f.data, options.viewType || 'semanal');
      if (!totalsByPeriod[pId]) totalsByPeriod[pId] = { real: 0, items: 0 };
      totalsByPeriod[pId].real += custo;
      totalsByPeriod[pId].items++;
    }
  });

  // total = custo (sem dobrar adiantamento); pago = caixa pago.
  const kpis = { total, custo: total, pago, caixa: pago, aPagar, count: entries.length };
  return { all: entries, entries, totalsByObra, totalsByPeriod, byCategory, kpis };
}

function summarizeFinanceCosts(fin, pres, med, alm, options = {}) {
  const summary = buildFinanceEntries(fin, pres, med, alm, options);
  return {
    ...summary,
    total: summary.kpis.total,
    custo: summary.kpis.custo,
    pago: summary.kpis.pago,
    caixa: summary.kpis.caixa,
    aPagar: summary.kpis.aPagar
  };
}

/**
 * Consolida todo o financeiro (Manuais, Presença, Medições, Almoços).
 * Aceita a assinatura antiga (..., year, month, viewType) e a nova
 * (..., { ano, mes, viewType }) ou (..., { dataInicio, dataFim }).
 */
const summarizeFinance = (fin, pres, med, alm, yearOrOptions, month, viewType) => {
  const options = (yearOrOptions && typeof yearOrOptions === 'object')
    ? { ...yearOrOptions }
    : { ano: yearOrOptions, mes: month, viewType };
  return buildFinanceEntries(fin, pres, med, alm, options);
};

/**
 * Adiantamento pendente de compensação de um contrato (obra + empreiteiro):
 * adiantamentos já pagos menos as compensações já registradas nas medições
 * (campo `compensado`, gravado na baixa da medição; medição antiga sem o
 * campo vale 0). Nunca negativo. Função pura, só leitura: não baixa
 * medição nem altera lançamento algum.
 *
 * Identificação do contrato — mesmo casamento atual do orçamento, sem
 * serviceId novo: nome normalizado (sem acento/caixa) do beneficiário
 * (`forn`), do trabalhador vinculado (`trab` -> nome) ou do destino
 * explícito (`emp:<nome>` / `trab:<código>`) do lançamento; na medição,
 * `equipe`/`empreiteiro` ou o empreiteiro da linha do orçamento ligada
 * pela chave do serviço. Adiantamento com serviceId também entra (é
 * adiantamento pago do contrato; no board ele já soma via pago direto).
 * Adiantamento sem obra conta (legado: o board também o soma na obra
 * exibida); com obra diferente, não entra. `obra` vazia soma todas as
 * obras do empreiteiro. Compensação em medição rejeitada não desconta.
 *
 * NÃO é o `aCompensar` do board (pago - medido): aquele desconta produção
 * medida ainda não paga/compensada e inclui pagamento direto acima do
 * medido, então os dois divergem até a compensação ser registrada na
 * medição (ex.: adiantamento 1.200 com 800 medidos e não pagos ->
 * aCompensar 400, pendente 1.200). Desde a branch 4 o número exibido é
 * este pendente real (é o que a baixa da próxima medição aprovada
 * compensa por inteiro, até o valor dela, com o resto pendente); o
 * aCompensar fica no board só por compatibilidade.
 */
const centavosCompensacao = (v) => Math.round((Number(v) || 0) * 100) / 100;

const nomeTrabalhadorCompensacao = (db, cod) => {
  const t = ((db && db.trabalhadores) || [])
    .find(x => x && String(x.cod) === String(cod));
  return t ? t.nome : '';
};

// Contrato de empreiteiro não tem ID: o nome é a chave. Renomear no
// Orçamento não pode partir o contrato em dois (adiantamento lançado com o
// nome antigo deixaria de compensar a medição com o nome novo e o aPagar
// mudaria sem dinheiro mover). Nome atual do orçamento e snapshot da
// medição são aliases do mesmo contrato; cada lançamento/medição conta
// uma vez só, casando com qualquer alias.
const alvosContrato = (empreiteiro) => new Set(
  (Array.isArray(empreiteiro) ? empreiteiro : [empreiteiro])
    .map(normalizeText).filter(Boolean));

const lancamentoDoContrato = (db, f, alvo) => {
  const alvos = alvo instanceof Set ? alvo : alvosContrato(alvo);
  const destino = String(f.destino || '');
  const candidatos = [f.forn];
  if (f.trab) candidatos.push(nomeTrabalhadorCompensacao(db, f.trab));
  if (destino.startsWith('emp:')) candidatos.push(destino.slice(4));
  if (destino.startsWith('trab:')) candidatos.push(nomeTrabalhadorCompensacao(db, destino.slice(5)));
  // Adiantamento vinculado a serviço: o empreiteiro atual da linha também
  // identifica o contrato, mesmo com forn/destino no nome antigo.
  if (f.serviceId) {
    const linha = linhaOrcamentoVinculada((db && db.orcamento) || [], f);
    if (linha) candidatos.push(linha.empreiteiro, linha.equipe);
  }
  return candidatos.some(n => alvos.has(normalizeText(n)));
};

/** Valor de um adiantamento que o financeiro/board reconhecem como já pago. */
const adiantamentoValorPago = (f) => {
  const status = normalizePgtoStatus(f.status || f.pgtoStatus);
  if (status !== 'Pago' && status !== 'Parcial') return 0;
  const realEfetivo = parseMoney(f.real) > 0 ? parseMoney(f.real) : parseMoney(f.prev);
  const valor = status === 'Parcial'
    ? Math.min(parseMoney(f.valpago), realEfetivo)
    : realEfetivo;
  return valor > 0 ? centavosCompensacao(valor) : 0;
};

const empreiteiroDaLinhaCompensacao = (db, m) => {
  const linha = linhaOrcamentoVinculada((db && db.orcamento) || [], m);
  return linha ? (linha.empreiteiro || linha.equipe || '') : '';
};

const aliasesEmpreiteiroMedicao = (db, m) => [
  empreiteiroDaLinhaCompensacao(db, m), m && m.empreiteiro, m && m.equipe
].filter((n, i, arr) => n && arr.findIndex(x => normalizeText(x) === normalizeText(n)) === i);

const medicaoDoContrato = (db, m, alvo) => {
  const alvos = alvo instanceof Set ? alvo : alvosContrato(alvo);
  return aliasesEmpreiteiroMedicao(db, m)
    .some(n => alvos.has(normalizeText(n)));
};

/**
 * Expande um nome de empreiteiro para os aliases do contrato na obra:
 * quem chama com o nome atual encontra adiantamento do nome antigo (e
 * vice-versa) pelas medições vinculadas e por adiantamento com serviceId.
 */
const aliasesContratoEmpreiteiro = (db, obra, empreiteiro) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  const alvos = alvosContrato(empreiteiro);
  if (!alvos.size) return alvos;
  const obraCod = obra ? String(obra) : '';
  (safeDb.medicao || []).forEach(m => {
    if (!m || (obraCod && String(m.obra || '') !== obraCod)) return;
    const aliases = aliasesEmpreiteiroMedicao(safeDb, m);
    if (aliases.some(n => alvos.has(normalizeText(n)))) {
      aliases.forEach(n => alvos.add(normalizeText(n)));
    }
  });
  (safeDb.financeiro || []).forEach(f => {
    if (!f || !f.serviceId) return;
    if (obraCod && f.obra && String(f.obra) !== obraCod) return;
    const linha = linhaOrcamentoVinculada(safeDb.orcamento || [], f);
    const nomes = [f.forn, linha && linha.empreiteiro, linha && linha.equipe]
      .filter(Boolean);
    if (nomes.some(n => alvos.has(normalizeText(n)))) {
      nomes.forEach(n => alvos.add(normalizeText(n)));
    }
  });
  return alvos;
};

/**
 * Empreiteiro do contrato de uma medição: a linha do orçamento manda
 * (é o nome que o board usa), depois o campo da própria medição.
 * Medição avulsa sem equipe não tem contrato identificável: sem compensação.
 */
const empreiteiroDaMedicao = (db, m) => {
  if (!m) return '';
  return empreiteiroDaLinhaCompensacao(db, m) || m.empreiteiro || m.equipe || '';
};

const adiantamentoPendente = (db, obra, empreiteiro) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  const alvo = aliasesContratoEmpreiteiro(safeDb, obra, empreiteiro);
  if (!alvo.size) return 0;
  const obraCod = obra ? String(obra) : '';

  let adiantado = 0;
  (safeDb.financeiro || []).forEach(f => {
    if (!f || normalizeText(f.tipo) !== 'adiantamento' || ehPagamentoDiarista(safeDb, f)) return;
    if (obraCod && f.obra && String(f.obra) !== obraCod) return;
    if (!lancamentoDoContrato(safeDb, f, alvo)) return;
    adiantado += adiantamentoValorPago(f);
  });

  let compensado = 0;
  (safeDb.medicao || []).forEach(m => {
    if (!m) return;
    const valor = Math.max(0, parseMoney(m.compensado));
    if (!(valor > 0)) return;
    if (obraCod && String(m.obra || '') !== obraCod) return;
    if (medicaoAprovacao(m) === 'Rejeitada') return;
    if (medicaoDoContrato(safeDb, m, alvo)) compensado += valor;
  });

  return Math.max(0, centavosCompensacao(adiantado - compensado));
};

window.adiantamentoPendente = adiantamentoPendente;

/**
 * Saldo a receber do empreiteiro no fechamento do contrato (branch 6):
 * o adiantamento pendente quando não resta saldo a executar contra o
 * qual compensar. Não há fechamento explícito de contrato no app (a
 * linha do orçamento não tem status nem fluxo de encerramento); o que
 * existe é o status da obra e o medido x contratado do bloco do
 * contrato. Então o contrato está encerrado quando o medido acumulado
 * alcança o contratado (saldo a executar <= 0) ou quando a(s) obra(s)
 * das linhas dele estão 'Concluída'. Sem linha de orçamento do
 * empreiteiro não há contrato a declarar completo: retorna 0 e o valor
 * segue como adiantamento pendente.
 *
 * Derivado, sem gravar estado: medição nova depois do saldo a receber
 * compensa o pendente normalmente na baixa (e o saldo cai pelo
 * compensado); aditivo que reabre o saldo a executar volta a exibir
 * adiantamento pendente. Não é custo nem receita — é caixa antecipado a
 * recuperar; quem soma custo/caixa continua usando custo/jaPago/
 * pendente das entradas, sem este valor. Sem teto continua valendo:
 * adiantar acima do saldo a executar é permitido e o excedente é
 * exatamente o que vira saldo a receber se nada mais for medido.
 */
const saldoReceberEmpreiteiro = (db, obra, empreiteiro) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  const alvo = aliasesContratoEmpreiteiro(safeDb, obra, empreiteiro);
  if (!alvo.size) return 0;
  const pendente = adiantamentoPendente(safeDb, obra, [...alvo]);
  if (!(pendente > 0)) return 0;

  const obraCod = obra ? String(obra) : '';
  const linhas = (safeDb.orcamento || []).filter(o => o
    && alvo.has(normalizeText(o.empreiteiro))
    && (!obraCod || String(o.obra || '') === obraCod));
  if (!linhas.length) return 0;

  const contratado = centavosCompensacao(
    linhas.reduce((a, o) => a + parseMoney(o.vtotal), 0));

  // Medido acumulado das linhas do contrato (mesma fonte do bloco do
  // orçamento: buildMedicaoResumo, rejeitadas fora), chave única por
  // obra para linha duplicada não dobrar a produção.
  const chavesPorObra = new Map();
  linhas.forEach(o => {
    const cod = String(o.obra || '');
    if (!chavesPorObra.has(cod)) chavesPorObra.set(cod, new Set());
    chavesPorObra.get(cod).add(budgetServiceKey(o));
  });
  let medido = 0;
  chavesPorObra.forEach((chaves, cod) => {
    buildMedicaoResumo(safeDb, cod).servicos.forEach(servico => {
      if (chaves.has(servico.key)) medido += parseMoney(servico.valorAcum);
    });
  });
  medido = centavosCompensacao(medido);

  const executadoPorCompleto = contratado > 0 && medido >= contratado;
  const obraConcluida = [...chavesPorObra.keys()].every(cod => {
    const ob = (safeDb.obras || []).find(o => o && String(o.cod) === cod);
    return !!ob && normalizeText(ob.status) === 'concluida';
  });
  return (executadoPorCompleto || obraConcluida) ? pendente : 0;
};

window.saldoReceberEmpreiteiro = saldoReceberEmpreiteiro;

/**
 * Empreiteiro do contrato de um lançamento de adiantamento: prefere o
 * candidato (destino explícito, trabalhador vinculado, beneficiário)
 * que existe como empreiteiro no orçamento; sem nenhum, o beneficiário.
 */
const empreiteiroDoLancamento = (db, f) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  const destino = String((f && f.destino) || '');
  const candidatos = [];
  if (destino.startsWith('emp:')) candidatos.push(destino.slice(4));
  if (f && f.trab) candidatos.push(nomeTrabalhadorCompensacao(safeDb, f.trab));
  if (destino.startsWith('trab:')) {
    candidatos.push(nomeTrabalhadorCompensacao(safeDb, destino.slice(5)));
  }
  candidatos.push((f && f.forn) || '');
  const noOrcamento = new Set((safeDb.orcamento || [])
    .map(o => normalizeText(o && o.empreiteiro)).filter(Boolean));
  return candidatos.find(n => n && noOrcamento.has(normalizeText(n)))
    || candidatos.find(Boolean) || '';
};

/** Chave de ordenação FIFO: data ISO (ou dd/mm/aaaa legado); sem data, o mais antigo. */
const dataOrdemAdiantamento = (f) => {
  const s = String((f && f.data) || '').trim();
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = s.match(/^\d{4}-\d{2}-\d{2}/);
  return iso ? iso[0] : '';
};

/**
 * Pool de adiantamentos pagos do contrato com o restante de cada um,
 * em ordem FIFO (data, depois índice de lançamento). As compensações já
 * registradas em OUTRAS medições consomem o pool: primeiro pelas
 * referências gravadas (`compensadoDe`), o que sobrar sem referência
 * (dado antigo/manual) consome FIFO. `excludeIdx` tira a própria medição
 * da conta (re-baixa/edição não compensa contra si mesma).
 */
const poolAdiantamentosContrato = (db, obra, empreiteiro, excludeIdx) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  const alvo = aliasesContratoEmpreiteiro(safeDb, obra, empreiteiro);
  const obraCod = obra ? String(obra) : '';
  if (!alvo.size) return { lista: [], pendente: 0 };

  const lista = [];
  (safeDb.financeiro || []).forEach((f, idx) => {
    if (!f || normalizeText(f.tipo) !== 'adiantamento' || ehPagamentoDiarista(safeDb, f)) return;
    if (obraCod && f.obra && String(f.obra) !== obraCod) return;
    if (!lancamentoDoContrato(safeDb, f, alvo)) return;
    const valor = adiantamentoValorPago(f);
    if (!(valor > 0)) return;
    lista.push({ idx, id: f.id ? String(f.id) : '', f, valor, restante: valor });
  });
  lista.sort((a, b) => dataOrdemAdiantamento(a.f).localeCompare(dataOrdemAdiantamento(b.f)) || a.idx - b.idx);

  let compensadoTotal = 0;
  let compensadoSemRef = 0;
  (safeDb.medicao || []).forEach((m, i) => {
    if (!m || i === excludeIdx) return;
    const valor = Math.max(0, parseMoney(m.compensado));
    if (!(valor > 0)) return;
    if (obraCod && String(m.obra || '') !== obraCod) return;
    if (medicaoAprovacao(m) === 'Rejeitada') return;
    if (!medicaoDoContrato(safeDb, m, alvo)) return;
    compensadoTotal += valor;
    let coberto = 0;
    (Array.isArray(m.compensadoDe) ? m.compensadoDe : []).forEach(ref => {
      if (!ref) return;
      const item = ref.id
        ? lista.find(x => x.id && x.id === String(ref.id))
        : lista.find(x => x.idx === ref.idx);
      if (!item) return;
      // Referência órfã (lançamento trocado/excluído e índice reaproveitado)
      // não consome o lançamento errado: vira compensação sem referência.
      if (ref.forn && normalizeText(ref.forn) !== normalizeText(item.f.forn)) return;
      if (ref.data && String(ref.data) !== String(item.f.data || '')) return;
      const uso = Math.min(item.restante, Math.max(0, parseMoney(ref.valor)));
      item.restante = centavosCompensacao(item.restante - uso);
      coberto = centavosCompensacao(coberto + uso);
    });
    compensadoSemRef = centavosCompensacao(compensadoSemRef + Math.max(0, valor - coberto));
  });

  let falta = compensadoSemRef;
  lista.forEach(item => {
    if (!(falta > 0)) return;
    const uso = Math.min(item.restante, falta);
    item.restante = centavosCompensacao(item.restante - uso);
    falta = centavosCompensacao(falta - uso);
  });

  const adiantado = lista.reduce((a, x) => a + x.valor, 0);
  const restante = lista.reduce((a, x) => a + x.restante, 0);
  // Teto agregado igual ao adiantamentoPendente (sem a própria medição):
  // referência inválida nunca cria pendente maior que o real.
  const pendente = Math.max(0, Math.min(restante, centavosCompensacao(adiantado - compensadoTotal)));
  return { lista, pendente: centavosCompensacao(pendente) };
};

/**
 * Estado de compensação de CADA adiantamento, para exibição (branch 4):
 * selo "a compensar" / "parcialmente compensado" / "compensado" do
 * Financeiro. Só leitura, sem mudar cálculo algum.
 *
 * A atribuição segue as referências gravadas (`compensadoDe`, com as
 * mesmas guardas de obra/forn/data do pool); compensação sem referência
 * válida (dado antigo/manual) consome FIFO os adiantamentos pagos do
 * contrato da medição, como no pool. O teto de cada lançamento é o valor
 * já pago dele: adiantamento ainda não pago não compensa nada (continua
 * obrigação própria) e fica com estado null, sem selo.
 *
 * Retorna Map índice do lançamento -> { valorPago, compensado,
 * aCompensar, estado }, com estado 'a-compensar' | 'parcial' |
 * 'compensado' | null.
 */
const compensacaoPorAdiantamento = (db) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  const lista = [];
  (safeDb.financeiro || []).forEach((f, idx) => {
    if (!f || normalizeText(f.tipo) !== 'adiantamento' || ehPagamentoDiarista(safeDb, f)) return;
    lista.push({
      idx, id: f.id ? String(f.id) : '', f,
      valorPago: adiantamentoValorPago(f), compensado: 0, medicoes: []
    });
  });
  const porIdx = new Map(lista.map(x => [x.idx, x]));
  const porId = new Map();
  lista.forEach(x => { if (x.id && !porId.has(x.id)) porId.set(x.id, x); });
  const obraCompativel = (item, m) =>
    !item.f.obra || !m.obra || String(item.f.obra) === String(m.obra);
  const consumir = (item, valor, m, medIdx) => {
    const uso = centavosCompensacao(
      Math.min(Math.max(0, item.valorPago - item.compensado), Math.max(0, valor)));
    item.compensado = centavosCompensacao(item.compensado + uso);
    if (uso > 0 && m) {
      // Detalhe por medição (branch 5): a guarda de exclusão precisa dizer
      // em qual(is) medição(ões) o adiantamento já foi compensado.
      const existente = item.medicoes.find(x => x.idx === medIdx);
      if (existente) existente.valor = centavosCompensacao(existente.valor + uso);
      else item.medicoes.push({
        idx: medIdx,
        servico: textoAoVivo(
          (linhaOrcamentoVinculada(safeDb.orcamento, m) || {}).desc,
          m.servico || 'Medição'),
        semana: m.semana || m.data || '', obra: m.obra || '', valor: uso
      });
    }
    return uso;
  };

  const semReferencia = [];
  (safeDb.medicao || []).forEach((m, medIdx) => {
    if (!m) return;
    const valor = Math.max(0, parseMoney(m.compensado));
    if (!(valor > 0)) return;
    if (medicaoAprovacao(m) === 'Rejeitada') return;
    let coberto = 0;
    (Array.isArray(m.compensadoDe) ? m.compensadoDe : []).forEach(ref => {
      if (!ref) return;
      const item = ref.id ? porId.get(String(ref.id)) : porIdx.get(ref.idx);
      if (!item || !obraCompativel(item, m)) return;
      if (ref.forn && normalizeText(ref.forn) !== normalizeText(item.f.forn)) return;
      if (ref.data && String(ref.data) !== String(item.f.data || '')) return;
      coberto = centavosCompensacao(coberto + consumir(item, parseMoney(ref.valor), m, medIdx));
    });
    const falta = centavosCompensacao(valor - coberto);
    if (falta > 0) semReferencia.push({ m, falta, medIdx });
  });

  const fifo = [...lista].sort((a, b) =>
    dataOrdemAdiantamento(a.f).localeCompare(dataOrdemAdiantamento(b.f)) || a.idx - b.idx);
  semReferencia.forEach(({ m, falta, medIdx }) => {
    const alvo = alvosContrato(aliasesEmpreiteiroMedicao(safeDb, m));
    if (!alvo.size) return;
    let restante = falta;
    fifo.forEach(item => {
      if (!(restante > 0)) return;
      if (!obraCompativel(item, m)) return;
      if (!lancamentoDoContrato(safeDb, item.f, alvo)) return;
      restante = centavosCompensacao(restante - consumir(item, restante, m, medIdx));
    });
  });

  return new Map(lista.map(item => {
    const aCompensar = Math.max(0, centavosCompensacao(item.valorPago - item.compensado));
    const estado = !(item.valorPago > 0) ? null
      : item.compensado <= 0 ? 'a-compensar'
        : aCompensar > 0 ? 'parcial' : 'compensado';
    return [item.idx, {
      valorPago: item.valorPago, compensado: item.compensado, aCompensar, estado,
      medicoes: item.medicoes
    }];
  }));
};

window.compensacaoPorAdiantamento = compensacaoPorAdiantamento;

/**
 * Reserva da fila de compensação: medições aprovadas em aberto mais
 * antigas do mesmo contrato têm prioridade sobre o pool. A exibição já
 * alocava o compensável FIFO por data/índice; a gravação agora respeita
 * a mesma fila — baixa ou parcial de medição nova só consome o excedente
 * depois de reservar a falta das antigas. Medição com aprovação pendente
 * não entra na fila nem reserva. `poolPendente` já desconta as
 * compensações gravadas; aqui reserva-se só a falta ainda não coberta
 * por caixa + compensado de cada medição antiga.
 */
const reservaFilaCompensacao = (db, medicao, excludeIdx, poolPendente, alvo) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  const obraCod = medicao && medicao.obra ? String(medicao.obra) : '';
  const dataAlvo = String((medicao && (medicao.semana || medicao.data)) || '');
  const idxAlvo = Number.isInteger(excludeIdx) && excludeIdx >= 0
    ? excludeIdx : Number.POSITIVE_INFINITY;
  const antigas = [];
  (safeDb.medicao || []).forEach((m, i) => {
    if (!m || i === excludeIdx) return;
    if (medicaoAprovacao(m) !== 'Aprovada') return;
    if (normalizePgtoStatus(m.pgtoStatus) === 'Pago') return;
    if (obraCod && String(m.obra || '') !== obraCod) return;
    if (!medicaoDoContrato(safeDb, m, alvo)) return;
    const total = centavosCompensacao(parseMoney(m.vtotal));
    if (!(total > 0)) return;
    const caixa = (normalizePgtoStatus(m.pgtoStatus) === 'Parcial'
      || m.compensado != null)
      ? Math.min(Math.max(0, parseMoney(m.valpago)), total) : 0;
    const compensado = Math.min(total, Math.max(0, parseMoney(m.compensado)));
    const falta = Math.max(0, centavosCompensacao(total - caixa - compensado));
    if (!(falta > 0)) return;
    const data = String(m.semana || m.data || '');
    if (data > dataAlvo || (data === dataAlvo && i > idxAlvo)) return;
    antigas.push({ data, i, falta });
  });
  antigas.sort((a, b) => a.data.localeCompare(b.data) || a.i - b.i);
  let restante = Math.max(0, centavosCompensacao(poolPendente));
  let reservado = 0;
  antigas.forEach(item => {
    if (!(restante > 0)) return;
    const uso = centavosCompensacao(Math.min(restante, item.falta));
    reservado = centavosCompensacao(reservado + uso);
    restante = centavosCompensacao(restante - uso);
  });
  return reservado;
};

/**
 * Prévia da compensação de uma medição, sem mutar nada.
 * Regra (decisão do Tony, 25/12/2026): parcial também compensa. Sem teto
 * percentual; o caixa explícito entra primeiro e a compensação preenche
 * a falta restante, limitada ao pool pendente do contrato depois da
 * reserva da fila das medições aprovadas mais antigas. Falta nunca
 * negativa; pool que sobra continua pendente; FIFO entre adiantamentos.
 * Caixa acima do bruto é limitado ao bruto na gravação (excedente não
 * vira compensação nem adiantamento automático).
 *
 * Modos:
 * - baixa final (padrão): sem `caixaAgora`, paga em caixa toda a falta
 *   depois da compensação; com `caixaAgora` (Pix confirmado), só esse
 *   caixa entra e falta restante mantém Parcial.
 * - parcial (`opcoes.parcial`): `caixaTotal` é o caixa total gravado
 *   (edição do Vl. Pago), ou `caixaAntes + caixaAgora`; a compensação
 *   preenche a falta e o status vira Pago só se falta zerar.
 * `opcoes.caixaAntes` é o caixa já pago antes desta gravação.
 * `opcoes.excludeIdx` exclui a própria medição das compensações
 * anteriores (detectado por identidade quando ela já está em db.medicao).
 * Aprovação pendente/rejeitada não compensa: retorna null, salvo
 * `opcoes.aprovadoNaAplicacao` (a própria decisão de aprovação aplicando).
 */
const previewCompensacaoMedicao = (db, medicao, opcoes = {}) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  if (!medicao) return null;
  if (!opcoes.aprovadoNaAplicacao && medicaoAprovacao(medicao) !== 'Aprovada') return null;
  const total = centavosCompensacao(parseMoney(medicao.vtotal));
  if (!(total > 0)) return null;

  const excludeIdx = Number.isInteger(opcoes.excludeIdx)
    ? opcoes.excludeIdx
    : (safeDb.medicao || []).indexOf(medicao);
  const empreiteiro = empreiteiroDaMedicao(safeDb, medicao);
  const caixaAntes = centavosCompensacao(
    Math.min(total, Math.max(0, parseMoney(opcoes.caixaAntes))));
  const caixaAgoraInformado = opcoes.caixaAgora == null
    ? null
    : centavosCompensacao(Math.max(0, parseMoney(opcoes.caixaAgora)));
  const parcial = opcoes.parcial === true;
  const caixaTotalInformado = opcoes.caixaTotal == null
    ? null
    : centavosCompensacao(Math.max(0, parseMoney(opcoes.caixaTotal)));

  const alvo = aliasesEmpreiteiroMedicao(safeDb, medicao);
  const pool = empreiteiro
    ? poolAdiantamentosContrato(safeDb, medicao.obra || '', alvo, excludeIdx)
    : { lista: [], pendente: 0 };
  const reservadoFila = empreiteiro
    ? reservaFilaCompensacao(safeDb, medicao, excludeIdx, pool.pendente, alvo)
    : 0;
  const disponivelFila = Math.max(
    0, centavosCompensacao(pool.pendente - reservadoFila));

  // Caixa primeiro: na baixa final sem caixa informado, o caixa fecha a
  // falta depois da compensação; nos demais modos o caixa total é o
  // informado e a compensação só preenche o que faltar.
  let caixaTotal;
  let aPagarAgora;
  if (parcial) {
    caixaTotal = caixaTotalInformado != null
      ? Math.min(total, caixaTotalInformado)
      : Math.min(total, centavosCompensacao(caixaAntes + (caixaAgoraInformado || 0)));
    aPagarAgora = Math.max(0, centavosCompensacao(caixaTotal - caixaAntes));
  } else if (caixaAgoraInformado != null) {
    caixaTotal = Math.min(
      total, centavosCompensacao(caixaAntes + caixaAgoraInformado));
    aPagarAgora = Math.max(0, centavosCompensacao(caixaTotal - caixaAntes));
  } else {
    caixaTotal = null; // definido depois da compensação
    aPagarAgora = null;
  }
  const teto = caixaTotal == null
    ? Math.max(0, centavosCompensacao(total - caixaAntes))
    : Math.max(0, centavosCompensacao(total - caixaTotal));
  const compensado = centavosCompensacao(Math.min(disponivelFila, teto));
  if (caixaTotal == null) {
    caixaTotal = centavosCompensacao(total - compensado);
    aPagarAgora = Math.max(0, centavosCompensacao(caixaTotal - caixaAntes));
  }
  const falta = Math.max(
    0, centavosCompensacao(total - caixaTotal - compensado));
  const pgtoStatus = falta <= 0.005
    ? 'Pago'
    : (caixaTotal > 0 || compensado > 0 ? 'Parcial' : 'Pendente');

  const compensadoDe = [];
  let faltaRefs = compensado;
  pool.lista.forEach(item => {
    if (!(faltaRefs > 0) || !(item.restante > 0)) return;
    const uso = centavosCompensacao(Math.min(item.restante, faltaRefs));
    if (!(uso > 0)) return;
    compensadoDe.push({
      idx: item.idx,
      ...(item.id ? { id: item.id } : {}),
      data: item.f.data || '',
      forn: item.f.forn || '',
      desc: item.f.desc || '',
      valor: uso
    });
    faltaRefs = centavosCompensacao(faltaRefs - uso);
  });

  const liquido = centavosCompensacao(total - compensado);
  return {
    empreiteiro,
    total,
    compensado,
    compensadoDe,
    liquido,
    caixaAntes,
    caixaTotal,
    valpago: caixaTotal,
    aPagarAgora,
    falta,
    pgtoStatus,
    parcial,
    reservadoFila,
    disponivelFila,
    pendenteAntes: pool.pendente,
    pendenteDepois: centavosCompensacao(pool.pendente - compensado)
  };
};

/**
 * Registra a compensação na medição: grava `compensado`, `compensadoDe`
 * (FIFO, ids/índices e valores), `liquido` (= valor - compensado),
 * `valpago` = caixa total pago e o status coerente com a falta (Pago só
 * com falta zero; Parcial com caixa/compensado e falta; Pendente sem
 * nenhum dos dois). Vale para baixa final e pagamento parcial.
 * Líquido zero é válido: medição quitada só com compensação, sem caixa.
 */
const aplicarCompensacaoMedicao = (db, medicao, opcoes = {}) => {
  const resultado = previewCompensacaoMedicao(db, medicao, opcoes);
  if (!resultado) return null;
  medicao.compensado = resultado.compensado;
  medicao.compensadoDe = resultado.compensadoDe;
  medicao.liquido = resultado.liquido;
  medicao.valpago = resultado.caixaTotal;
  medicao.pgtoStatus = resultado.pgtoStatus;
  return resultado;
};

window.previewCompensacaoMedicao = previewCompensacaoMedicao;
window.aplicarCompensacaoMedicao = aplicarCompensacaoMedicao;

/**
 * Guardas de exclusão/rejeição (branch 5 do plano de adiantamentos).
 *
 * Excluir adiantamento já compensado (total ou parcial) apagaria o rastro
 * e deixaria a medição com desconto sem adiantamento correspondente:
 * bloqueia, dizendo quanto já foi compensado e em qual(is) medição(ões).
 * A atribuição é a mesma do selo (referências `compensadoDe`; o que não
 * tem referência válida consome FIFO, como no pool). Compensação em
 * medição rejeitada já foi revertida e não bloqueia. Retorna null quando
 * a exclusão é livre (não é adiantamento ou nada foi compensado ainda).
 */
const bloqueioExclusaoAdiantamento = (db, idx) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  const f = (safeDb.financeiro || [])[idx];
  if (!f || normalizeText(f.tipo) !== 'adiantamento' || ehPagamentoDiarista(safeDb, f)) return null;
  const info = compensacaoPorAdiantamento(safeDb).get(idx);
  if (!info || !(info.compensado > 0)) return null;
  return info;
};

window.bloqueioExclusaoAdiantamento = bloqueioExclusaoAdiantamento;

/** Nomes que identificam o beneficiário de um lançamento (contrato). */
const nomesBeneficiarioCompensacao = (db, f) => {
  const nomes = [f && f.forn];
  if (f && f.trab) nomes.push(nomeTrabalhadorCompensacao(db, f.trab));
  const destino = String((f && f.destino) || '');
  if (destino.startsWith('emp:')) nomes.push(destino.slice(4));
  if (destino.startsWith('trab:')) nomes.push(nomeTrabalhadorCompensacao(db, destino.slice(5)));
  return new Set(nomes.map(normalizeText).filter(Boolean));
};

/**
 * Editar adiantamento já compensado só pode seguir se o desconto das
 * medições continuar tendo adiantamento correspondente: mudar o tipo,
 * a obra ou o beneficiário, ou reduzir o valor já pago para baixo do
 * compensado (inclusive sair de Pago/Parcial), deixaria desconto órfão —
 * bloqueia com os motivos. Aumentar o valor, corrigir descrição/data/obs
 * etc. segue livre. Retorna null quando a edição é livre.
 */
const bloqueioEdicaoAdiantamento = (db, idx, novo) => {
  const bloqueio = bloqueioExclusaoAdiantamento(db, idx);
  if (!bloqueio || !novo) return null;
  const safeDb = db && typeof db === 'object' ? db : {};
  const atual = safeDb.financeiro[idx];
  const motivos = [];
  if (normalizeText(novo.tipo) !== 'adiantamento') motivos.push('tipo');
  if (adiantamentoValorPago(novo) < bloqueio.compensado - 0.005) motivos.push('valor-pago');
  if (String(novo.obra || '') !== String(atual.obra || '')) motivos.push('obra');
  const antes = nomesBeneficiarioCompensacao(safeDb, atual);
  const depois = nomesBeneficiarioCompensacao(safeDb, novo);
  if (antes.size && ![...antes].some(n => depois.has(n))) motivos.push('beneficiario');
  return motivos.length ? { ...bloqueio, motivos } : null;
};

window.bloqueioEdicaoAdiantamento = bloqueioEdicaoAdiantamento;

/**
 * Reverte a compensação registrada numa medição (excluir/rejeitar/sair da
 * baixa): apaga `compensado`/`compensadoDe`/`liquido` — o pendente do
 * contrato volta ao valor anterior por derivação — e estorna o líquido em
 * caixa (Pago volta a Pendente com valpago 0), para reaprovar/rebaixar
 * compensar de novo contra o pendente atual, sem ressuscitar desconto
 * velho nem consumir o adiantamento duas vezes. Medição sem compensação
 * registrada (inclusive antiga já paga sem o campo) fica intacta.
 * Retorna { compensado, caixaEstornado } ou null se nada havia a reverter.
 */
const reverterCompensacaoMedicao = (medicao) => {
  if (!medicao) return null;
  const compensado = Math.max(0, parseMoney(medicao.compensado));
  const temRegistro = medicao.compensado != null
    || medicao.compensadoDe != null || medicao.liquido != null;
  if (!temRegistro) return null;
  const caixaEstornado = normalizePgtoStatus(medicao.pgtoStatus) === 'Pago'
    ? centavosCompensacao(Math.max(0, parseMoney(medicao.valpago)))
    : 0;
  delete medicao.compensado;
  delete medicao.compensadoDe;
  delete medicao.liquido;
  if (normalizePgtoStatus(medicao.pgtoStatus) === 'Pago') {
    medicao.pgtoStatus = 'Pendente';
    medicao.valpago = 0;
  }
  return { compensado, caixaEstornado };
};

window.reverterCompensacaoMedicao = reverterCompensacaoMedicao;

/**
 * Board do Orçamento: uma linha por serviço, agrupada por etapa/sub-etapa.
 * - previsto vem do orçamento;
 * - medido vem de buildMedicaoResumo (histórico acumulado, sem duplicar medições);
 * - pago/a pagar vem das entradas do Financeiro vinculadas por serviceId.
 * Despesas sem serviço vinculado aparecem só no subtotal da etapa, nunca
 * repetidas em cada serviço.
 */
const buildOrcamentoBoard = (db, options = {}) => {
  const safeDb = db && typeof db === 'object' ? db : {};
  const obra = options.obra || '';
  const budget = (Array.isArray(safeDb.orcamento) ? safeDb.orcamento : [])
    .map((o, i) => ({ ...o, _idx: i }))
    .filter(o => o && (!obra || o.obra === obra));

  const obras = obra
    ? [obra]
    : [...new Set(budget.map(o => o.obra).filter(Boolean))];

  const medidoPorChave = new Map();
  obras.forEach(cod => {
    const resumo = buildMedicaoResumo(safeDb, cod);
    (resumo.servicos || []).forEach(s => medidoPorChave.set(s.key, s));
  });

  // Adiantamentos a empreiteiros (lançamentos manuais sem serviço vinculado):
  // aparecem na linha do orçamento do empreiteiro e somam ao valor pago.
  // Se o pago total passar do previsto da linha, o excedente é sinalizado.
  // Calculado antes de `outrosPorEtapa` para o mesmo lançamento não contar
  // duas vezes no subtotal (linha + custo sem vínculo da etapa).
  const adiantamentoPorBenef = new Map();
  const adiantamentoFinIdx = new Set();
  const benefsNoOrcamento = new Set(budget.map(o => normalizeText(o.empreiteiro)).filter(Boolean));
  (safeDb.financeiro || []).forEach((f, finIdx) => {
    if (!f || String(f.serviceId || '') !== '') return;
    if (normalizeText(f.tipo) !== 'adiantamento' || ehPagamentoDiarista(safeDb, f)) return;
    const status = normalizePgtoStatus(f.status || f.pgtoStatus);
    if (status !== 'Pago' && status !== 'Parcial') return;
    if (obra && f.obra && f.obra !== obra) return;
    // Mesmo valor que o financeiro reconhece como já pago (jaPago).
    const realEfetivo = parseMoney(f.real) > 0 ? parseMoney(f.real) : parseMoney(f.prev);
    const valor = status === 'Parcial'
      ? Math.min(parseMoney(f.valpago), realEfetivo)
      : realEfetivo;
    if (!(valor > 0)) return;
    const nomeBenef = f.forn || '';
    let nomeTrab = '';
    if (f.trab) {
      const t = (safeDb.trabalhadores || []).find(x => x && String(x.cod) === String(f.trab));
      if (t && t.nome) nomeTrab = t.nome;
    }
    // Prefere o nome que realmente existe no orçamento (trabalhador ou beneficiário).
    // Sem empreiteiro correspondente no orçamento, o lançamento continua como
    // custo sem vínculo da etapa (comportamento atual), sem somar em linha alguma.
    const chave = [nomeTrab, nomeBenef].map(normalizeText)
      .find(k => k && benefsNoOrcamento.has(k));
    if (!chave) return;
    adiantamentoPorBenef.set(chave, (adiantamentoPorBenef.get(chave) || 0) + valor);
    adiantamentoFinIdx.add(finIdx);
  });
  const restanteAdiant = new Map(adiantamentoPorBenef);
  // Última linha de cada empreiteiro recebe a sobra para o excesso aparecer.
  const ultimaLinhaDoBenef = new Map();
  budget.forEach(o => {
    const k = normalizeText(o.empreiteiro);
    if (k) ultimaLinhaDoBenef.set(k, o._idx);
  });

  const financeiro = buildFinanceEntries(
    safeDb.financeiro || [], safeDb.presenca || [],
    safeDb.medicao || [], safeDb.almocos || [],
    { orcamento: safeDb.orcamento || [], trabalhadores: safeDb.trabalhadores || [] }
  );
  const pagoPorServico = new Map();
  const aPagarPorServico = new Map();
  const outrosPorEtapa = new Map();
  (financeiro.all || []).forEach(e => {
    if (obra && (e.obra || 'Geral') !== obra) return;
    const sid = e.serviceId ? String(e.serviceId) : '';
    if (sid) {
      pagoPorServico.set(sid, (pagoPorServico.get(sid) || 0) + e.jaPago);
      aPagarPorServico.set(sid, (aPagarPorServico.get(sid) || 0) + e.pendente);
      return;
    }
    if (!e.etapa) return;
    const outro = outrosPorEtapa.get(e.etapa) || { pago: 0, aPagar: 0 };
    // Adiantamento já somado na linha do empreiteiro: só o pendente fica aqui.
    if (!(e.source === 'fin' && adiantamentoFinIdx.has(e.idx))) outro.pago += e.jaPago;
    outro.aPagar += e.pendente;
    outrosPorEtapa.set(e.etapa, outro);
  });

  const linhas = budget.map(o => {
    const key = budgetServiceKey(o);
    const medido = medidoPorChave.get(key);
    const medidoQtd = medido ? medido.qacum : 0;
    const medidoValor = medido ? medido.valorAcum : 0;
    const qtd = parseMoney(o.qtd);
    const vtotal = parseMoney(o.vtotal);
    const sid = String(o.id || key);
    const pagoDireto = pagoPorServico.get(sid) || 0;

    // Consome o adiantamento desta linha antes de passar à próxima do mesmo
    // empreiteiro; na última, a sobra inteira vira excesso.
    const benefKey = normalizeText(o.empreiteiro);
    let adiantamento = 0;
    const restante = benefKey ? (restanteAdiant.get(benefKey) || 0) : 0;
    if (restante > 0) {
      if (ultimaLinhaDoBenef.get(benefKey) === o._idx) {
        adiantamento = restante;
      } else {
        adiantamento = Math.min(restante, Math.max(0, vtotal - pagoDireto));
      }
      restanteAdiant.set(benefKey, restante - adiantamento);
    }
    const pago = pagoDireto + adiantamento;

    return {
      ...o,
      id: sid,
      key,
      subEtapa: o.subEtapa || o.subetapa || '',
      medidoQtd,
      medidoValor,
      qacumAprovado: medido ? (medido.qacumAprovado || 0) : 0,
      aprovacaoExibicao: medido && medido.qacumAprovado > 0
        ? medido.aprovacaoExibicao : null,
      saldo: qtd - medidoQtd,
      pct: qtd > 0 ? (medidoQtd / qtd) * 100 : null,
      pago,
      pagoDireto,
      adiantamento,
      excesso: Math.max(0, pago - vtotal),
      aPagar: aPagarPorServico.get(sid) || 0,
      diferenca: vtotal - medidoValor
    };
  });

  // Resumo por empreiteiro: pago (inclui adiantamento) x produção medida x
  // orçado. Quando pago > medido, o excedente é adiantamento a compensar nas
  // próximas medições (ou erro de lançamento a corrigir).
  const porBenefResumo = new Map();
  linhas.forEach(l => {
    const k = normalizeText(l.empreiteiro);
    if (!k) return;
    const agg = porBenefResumo.get(k) || { empreiteiro: l.empreiteiro, pago: 0, medido: 0, orcado: 0 };
    agg.pago += parseMoney(l.pago);
    agg.medido += parseMoney(l.medidoValor);
    agg.orcado += parseMoney(l.vtotal);
    porBenefResumo.set(k, agg);
  });
  porBenefResumo.forEach(agg => {
    agg.aCompensar = Math.max(0, agg.pago - agg.medido);
    agg.excessoOrcamento = Math.max(0, agg.pago - agg.orcado);
    // Contrato do empreiteiro para exibição (branch 4): contratado,
    // medido acumulado e saldo a executar (contratado - medido, com sinal:
    // negativo é produção acima do contratado). O pendente exibido é o
    // real de compensação, não o aCompensar (pago - medido), que diverge
    // dele enquanto há produção medida e não baixada — ver
    // adiantamentoPendente. O aCompensar fica só por compatibilidade.
    agg.contratado = centavosCompensacao(agg.orcado);
    agg.medidoAcumulado = centavosCompensacao(agg.medido);
    agg.saldoExecutar = centavosCompensacao(agg.orcado - agg.medido);
    agg.adiantamentoPendente = adiantamentoPendente(safeDb, obra, agg.empreiteiro);
    // Fechamento (branch 6): contrato executado por completo (saldo a
    // executar <= 0) ou obra concluída -> o pendente é saldo a receber
    // do empreiteiro, exibido no lugar do adiantamento pendente.
    agg.saldoReceber = saldoReceberEmpreiteiro(safeDb, obra, agg.empreiteiro);
  });
  const primeiraLinhaDoBenef = new Map();
  linhas.forEach(l => {
    const k = normalizeText(l.empreiteiro);
    if (k && !primeiraLinhaDoBenef.has(k)) primeiraLinhaDoBenef.set(k, l._idx);
  });
  linhas.forEach(l => {
    const k = normalizeText(l.empreiteiro);
    if (k && primeiraLinhaDoBenef.get(k) === l._idx) l.resumoEmpreiteiro = porBenefResumo.get(k);
  });

  const gruposMap = new Map();
  linhas.forEach(o => {
    const gk = `${o.etapa || ''}|${o.subEtapa || ''}`;
    if (!gruposMap.has(gk)) {
      gruposMap.set(gk, {
        key: gk,
        etapa: o.etapa || '',
        subEtapa: o.subEtapa || '',
        servicos: [],
        semVinculo: null,
        subtotais: { qtd: 0, medidoQtd: 0, prev: 0, medido: 0, pago: 0, aPagar: 0, adiantamento: 0, excesso: 0 }
      });
    }
    const g = gruposMap.get(gk);
    g.servicos.push(o);
    g.subtotais.qtd += parseMoney(o.qtd);
    g.subtotais.medidoQtd += parseMoney(o.medidoQtd);
    g.subtotais.prev += parseMoney(o.vtotal);
    g.subtotais.medido += parseMoney(o.medidoValor);
    g.subtotais.pago += parseMoney(o.pago);
    g.subtotais.aPagar += parseMoney(o.aPagar);
    g.subtotais.adiantamento += parseMoney(o.adiantamento);
    g.subtotais.excesso += parseMoney(o.excesso);
  });

  const grupos = [...gruposMap.values()].sort((a, b) =>
    (a.etapa || '').localeCompare(b.etapa || '') ||
    (a.subEtapa || '').localeCompare(b.subEtapa || '')
  );

  // Um custo sem serviço vinculado pertence à etapa uma única vez.
  // Prefere o grupo raiz (sem subetapa) para não repetir o valor em cada
  // subetapa — o mesmo erro do antigo "Vl. Total Real.".
  const etapasJaContabilizadas = new Set();
  grupos.forEach(g => {
    const outro = outrosPorEtapa.get(g.etapa);
    if (!outro || (!outro.pago && !outro.aPagar) || etapasJaContabilizadas.has(g.etapa)) return;
    if (g.subEtapa && grupos.some(x => x.etapa === g.etapa && !x.subEtapa)) return;
    g.semVinculo = { ...outro };
    g.subtotais.pago += outro.pago;
    g.subtotais.aPagar += outro.aPagar;
    etapasJaContabilizadas.add(g.etapa);
  });

  const totais = grupos.reduce((acc, g) => {
    Object.keys(acc).forEach(k => { acc[k] += parseMoney(g.subtotais[k]); });
    return acc;
  }, { qtd: 0, medidoQtd: 0, prev: 0, medido: 0, pago: 0, aPagar: 0, adiantamento: 0, excesso: 0 });

  return { obra, grupos, linhas, totais, resumoEmpreiteiros: [...porBenefResumo.values()] };
};

window.buildOrcamentoBoard = buildOrcamentoBoard;
window.summarizeFinance = summarizeFinance;
window.summarizeFinanceCosts = summarizeFinanceCosts;
window.buildFinanceEntries = buildFinanceEntries;
window.getPresencaCusto = getPresencaCusto;
window.presencaDiasTrabalhados = presencaDiasTrabalhados;
window.formatarDiasPresenca = formatarDiasPresenca;
window.calcCustoPresenca = calcCustoPresenca;
window.categorizeFinanceType = categorizeFinanceType;
window.categorizeBudgetItem = categorizeBudgetItem;
window.parseEditIdx = parseEditIdx;
window.financeCategoryLabel = financeCategoryLabel;
window.FIN_CATEGORIES = FIN_CATEGORIES;
window.CLT_INSS_TABELA = CLT_INSS_TABELA;
window.CLT_ENCARGOS_PATRONAIS_PADRAO_PCT = CLT_ENCARGOS_PATRONAIS_PADRAO_PCT;
window.calcInssFuncionario = calcInssFuncionario;
window.trabalhadorCLT = trabalhadorCLT;
window.calcFechamentoCLT = calcFechamentoCLT;
window.CLT_REGIMES_JORNADA = CLT_REGIMES_JORNADA;
window.cltRegimeJornada = cltRegimeJornada;
window.normalizeAprovacao = normalizeAprovacao;
window.medicaoAprovacao = medicaoAprovacao;
window.medicaoAprovacaoExibicao = medicaoAprovacaoExibicao;
window.budgetServiceKey = budgetServiceKey;
window.medicaoServiceKey = medicaoServiceKey;
window.normalizeServiceKey = normalizeServiceKey;
window.newServiceId = newServiceId;
window.migrateServiceIds = migrateServiceIds;
window.buildMedicaoResumo = buildMedicaoResumo;
window.medicaoPctExibicao = medicaoPctExibicao;
window.medicaoQuantidadeAnterior = medicaoQuantidadeAnterior;

/**
 * Calcula custos de diárias por período.
 * Usa SEMPRE o valor gravado na presença (nunca a diária atual do cadastro).
 * options pode ter: tipo ('semana', 'mes', 'hoje'), dataInicio/dataFim ou ano/mes.
 */
const calcCustosDiarias = (presenca, options = {}) => {
  const { all } = buildFinanceEntries([], presenca, [], [], options);
  const pendente = all.filter(p => p.status !== 'Pago' && p.pendente > 0);
  return {
    registros: all.length,
    custoTotal: all.reduce((a, p) => a + p.custo, 0),
    pendente,
    pendenteTotal: all.reduce((a, p) => a + p.pendente, 0),
    porObra: groupedByObra(all)
  };
};

/**
 * Calcula custos de medições (empreitas) por período.
 * Custo é o bruto; o pendente é o líquido esperado quando o chamador passa
 * `options.financeiro` (adiantamentos) e o contexto do contrato
 * (`options.orcamento`/`options.trabalhadores`). Sem financeiro, não há
 * adiantamento conhecido e o pendente segue o bruto menos o já pago.
 */
const calcCustosMedicoes = (medicao, options = {}) => {
  const { all } = buildFinanceEntries(options.financeiro || [], [], medicao, [], options);
  const medicoes = all.filter(e => e.source === 'med');
  const pendente = medicoes.filter(m => m.status !== 'Pago' && m.pendente > 0);
  return {
    registros: medicoes.length,
    custoTotal: medicoes.reduce((a, m) => a + m.custo, 0),
    pendente,
    pendenteTotal: medicoes.reduce((a, m) => a + m.pendente, 0),
    porObra: groupedByObra(medicoes)
  };
};

/**
 * Calcula custos financeiros (lançamentos manuais) por período.
 * Adiantamento manual não entra no custo (só no caixa/pendente).
 */
const calcCustosFinanceiro = (financeiro, options = {}) => {
  const { all } = buildFinanceEntries(financeiro, [], [], [], options);
  const pendente = all.filter(f => f.status !== 'Pago' && f.pendente > 0);
  return {
    registros: all.length,
    custoTotal: all.reduce((a, f) => a + f.custo, 0),
    pendente,
    pendenteTotal: all.reduce((a, f) => a + f.pendente, 0),
    porObra: groupedByObra(all)
  };
};

/**
 * Retorna opções de período (semana atual, mês atual, etc)
 * Se baseDate for fornecida (YYYY-MM-DD), calcula o período em relação a ela.
 */
function getPeriodoOptions(options = {}) {
  const { tipo = 'semana', baseDate } = options;
  let reference;
  
  if (baseDate) {
    const parts = baseDate.split('-');
    reference = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
  } else {
    const now = new Date();
    reference = new Date(now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  }
  
  if (tipo === 'hoje') {
    const dStr = reference.getFullYear() + '-' + String(reference.getMonth() + 1).padStart(2, '0') + '-' + String(reference.getDate()).padStart(2, '0');
    return { dataInicio: dStr, dataFim: dStr };
  }
  
  if (tipo === 'semana') {
    const startOfWeek = new Date(reference);
    const day = startOfWeek.getDay();
    const diff = day === 0 ? 6 : day - 1; // Segunda-feira como início
    startOfWeek.setDate(reference.getDate() - diff);
    const dataInicio = startOfWeek.getFullYear() + '-' + String(startOfWeek.getMonth() + 1).padStart(2, '0') + '-' + String(startOfWeek.getDate()).padStart(2, '0');
    const dataFim = reference.getFullYear() + '-' + String(reference.getMonth() + 1).padStart(2, '0') + '-' + String(reference.getDate()).padStart(2, '0');
    return { dataInicio, dataFim };
  }
  
  if (tipo === 'mes') {
    const dataInicio = reference.getFullYear() + '-' + String(reference.getMonth() + 1).padStart(2, '0') + '-01';
    const dataFim = reference.getFullYear() + '-' + String(reference.getMonth() + 1).padStart(2, '0') + '-' + String(reference.getDate()).padStart(2, '0');
    return { dataInicio, dataFim };
  }
  
  // Default: semana
  const startOfWeek = new Date(reference);
  const day = startOfWeek.getDay();
  const diff = day === 0 ? 6 : day - 1;
  startOfWeek.setDate(reference.getDate() - diff);
  return {
    dataInicio: startOfWeek.toISOString().split('T')[0],
    dataFim: reference.toISOString().split('T')[0]
  };
}

/**
 * Agrupa array por obra
 */
function groupedByObra(arr) {
  const grouped = {};
  arr.forEach(item => {
    const obra = item.obra || 'Geral';
    if (!grouped[obra]) grouped[obra] = [];
    grouped[obra].push(item);
  });
  return grouped;
}

window.calcCustosDiarias = calcCustosDiarias;
window.calcCustosMedicoes = calcCustosMedicoes;
window.calcCustosFinanceiro = calcCustosFinanceiro;
window.getPeriodoOptions = getPeriodoOptions;
window.getPeriodLabel = getPeriodLabel;

// ==================== DASHBOARD: CUSTO POR OBRA, RESUMO E ALERTAS ====================

/**
 * Hoje no fuso de São Paulo (YYYY-MM-DD).
 * `new Date().toISOString()` usa UTC: depois das 21h no Brasil já devolve o dia seguinte
 * e o dashboard zerava "presentes hoje".
 */
const hojeLocal = () => getPeriodoOptions({ tipo: 'hoje' }).dataInicio;

/**
 * Custo realizado de UMA obra = diárias (Diaristas) + empreitadas (medições) + lançamentos financeiros (real).
 * CLT não entra: é custo mensal da empresa, sem rateio por obra.
 *
 * Sem período, soma tudo desde o início: é o "Total real" do dashboard. Com { tipo, baseDate } ou
 * { dataInicio, dataFim } soma só o período. Como as três parcelas e a regra de cálculo são as mesmas
 * nos dois casos, o total desde o início nunca é menor que o custo de qualquer período.
 *
 * As diárias usam calcCustosDiarias (mesma regra da página Hoje); medições e financeiro são somas simples
 * (financeiro conta só o valor `real`; lançamento sem data entra no total, mas não em período).
 */
const calcCustoObra = (db, obraCod, options = {}) => {
  const periodOptions = (options.tipo && !options.dataInicio && !options.dataFim)
    ? getPeriodoOptions(options)
    : { dataInicio: options.dataInicio || '', dataFim: options.dataFim || '' };
  // Mesma fonte única usada pelo Financeiro, Hoje e pelo relatório de vistoria.
  // Custo realizado: medição pelo bruto, adiantamento fora (só caixa) —
  // somar valorRealizado dobrava adiantamento + medição no Dashboard.
  const summary = buildFinanceEntries(
    db.financeiro, db.presenca, db.medicao, db.almocos,
    {
      ...periodOptions, obra: obraCod,
      orcamento: db.orcamento || [], trabalhadores: db.trabalhadores || []
    }
  );
  const entries = summary.all || [];
  const sumBy = (source) => entries
    .filter(e => e.source === source)
    .reduce((a, e) => a + e.custoRealizado, 0);
  const maoDeObra = sumBy('pre'); // diárias (categoria Diaristas)
  const medicoes = sumBy('med');
  const financeiro = sumBy('fin');
  const almocos = sumBy('alm');

  return {
    total: entries.reduce((a, e) => a + e.custoRealizado, 0),
    maoDeObra,
    diaristas: maoDeObra,
    medicoes,
    financeiro,
    almocos,
    diarias: entries.filter(e => e.source === 'pre' && e.custoRealizado > 0)
      .reduce((a, e) => a + (Number(e.diasPresenca) || 0), 0)
  };
};

/**
 * Tarefas que o dashboard precisa destacar: atrasadas e as que vencem hoje.
 * `atrasada` é calculada em tempo de leitura — não depende de ninguém ter
 * gravado manualmente o status "Atrasada".
 */
const calcTarefasResumo = (db, hoje) => {
  const hojeRef = hoje || hojeLocal();
  const tarefas = db.tarefas || [];
  const obras = db.obras || [];
  const nomeObra = (cod) => (obras.find(o => o.cod === cod) || {}).nome || cod || 'Geral';

  const itens = tarefas.map((t, idx) => ({ ...t, _idx: idx }))
    .filter(t => t && t.status !== 'Concluída' && t.prazo)
    .map(t => ({
      ...t,
      obraNome: nomeObra(t.obra),
      atrasada: t.prazo < hojeRef,
      venceHoje: t.prazo === hojeRef
    }))
    .filter(t => t.atrasada || t.venceHoje)
    .sort((a, b) => a.prazo.localeCompare(b.prazo) || Number(b.atrasada) - Number(a.atrasada));

  return {
    hoje: hojeRef,
    abertas: tarefas.filter(t => t && t.status !== 'Concluída').length,
    atrasadas: itens.filter(t => t.atrasada).length,
    vencemHoje: itens.filter(t => t.venceHoje).length,
    itens
  };
};
window.calcTarefasResumo = calcTarefasResumo;

const PRIORIDADE_ALERTA = { alto: 0, medio: 1, baixo: 2 };

/**
 * Alertas do dia, do mais grave para o menos grave.
 * `linhas` = saída de calcDashboardResumo (precisa de pctCusto por obra).
 * `role` (opcional): mestre não acessa compras/financeiro, então não recebe esses alertas.
 */
const calcAlertas = (db, hoje, linhas, role, modulos) => {
  const crudos = [];
  const obras = db.obras || [];
  const nomeObra = (cod) => (obras.find(o => o.cod === cod) || {}).nome || cod || 'Geral';
  const ativas = obras.filter(o => o.status === 'Em andamento');
  const add = (tipo, obra, desc, prior) => crudos.push({ tipo, obra, desc, prior });

  // Atrasadas são agrupadas num único alerta de prioridade alta: com muitas
  // tarefas, uma entrada por tarefa empurrava o alerta para fora do topo.
  const tarefasResumo = calcTarefasResumo(db, hoje);
  if (tarefasResumo.atrasadas) {
    const atrasadas = tarefasResumo.itens.filter(t => t.atrasada);
    const exemplos = atrasadas.slice(0, 2).map(t => t.desc).join(', ');
    add('TAREFA ATRASADA', 'Geral',
      `${atrasadas.length} tarefa(s) atrasada(s)${exemplos ? ': ' + exemplos : ''}`, 'alto');
  }
  tarefasResumo.itens.filter(t => t.venceHoje)
    .forEach(t => add('TAREFA HOJE', t.obraNome, t.desc, 'medio'));

  // Encarregado (e o alias legado `mestre`) não acessa custos/compras neste alerta.
  // RH segue os módulos liberados pelo admin.
  const rhSemCustos = role === 'rh' && !(modulos && (modulos.financeiro === true || modulos.orcamento === true));
  const rhSemCompras = role === 'rh' && !(modulos && modulos.compras === true);
  if (role !== 'mestre' && role !== 'encarregado' && !rhSemCustos) {
    (linhas || []).forEach(l => {
      if (l.obra.status !== 'Em andamento' || l.pctCusto === null) return;
      if (l.pctCusto > 100) add('CUSTO ACIMA DO ORÇAMENTO', l.obra.nome, `${l.pctCusto.toFixed(0)}% do orçamento já foi gasto`, 'alto');
      else if (l.pctCusto >= 80) add('CUSTO PERTO DO LIMITE', l.obra.nome, `${l.pctCusto.toFixed(0)}% do orçamento já foi gasto`, 'medio');
    });
    if (!rhSemCompras) {
      (db.compras || []).filter(c => c && c.status === 'Aguardando')
        .forEach(c => add('COMPRA PENDENTE', nomeObra(c.obra), c.mat, 'medio'));
    }
  }

  // Obra em andamento sem nenhuma presença lançada hoje (domingo não conta)
  const [y, m, d] = hoje.split('-').map(Number);
  if (new Date(y, m - 1, d).getDay() !== 0) {
    ativas.forEach(o => {
      const temPresenca = (db.presenca || []).some(p => p && p.obra === o.cod && p.data === hoje);
      if (!temPresenca) add('SEM PRESENÇA HOJE', o.nome, 'Nenhuma presença lançada hoje.', 'medio');
    });
  }

  ativas.filter(o => !o.mestre).forEach(o => add('OBRA SEM MESTRE', o.nome, 'Atribua um mestre responsável.', 'baixo'));

  // Alertas repetidos do mesmo tipo viram uma única entrada com contagem
  // (ex.: N obras sem presença hoje vira um card "4 obra(s) sem presença hoje").
  // Alertas de custo são por obra: cada uma fica como está.
  const grupos = new Map();
  crudos.forEach(a => {
    const chave = `${a.tipo}|${a.prior}`;
    if (!grupos.has(chave)) grupos.set(chave, { tipo: a.tipo, prior: a.prior, itens: [a] });
    else grupos.get(chave).itens.push(a);
  });
  const alertas = [...grupos.values()].map(g => {
    const itens = g.itens;
    const primeiro = itens[0];
    const count = itens.length;
    if (count === 1 || g.tipo.startsWith('CUSTO')) {
      return { tipo: g.tipo, prior: g.prior, obra: primeiro.obra, desc: primeiro.desc };
    }
    const nomes = [...new Set(itens.map(i => i.obra).filter(o => o && o !== 'Geral'))];
    const exemplos = nomes.slice(0, 3).join(', ');
    const resto = nomes.length > 3 ? ` e ${nomes.length - 3} outros` : '';
    const descPorTipo = {
      'SEM PRESENÇA HOJE': `${count} obra(s) sem presença hoje${nomes.length ? `: ${exemplos}${resto}.` : '.'}`,
      'OBRA SEM MESTRE': `${count} obra(s) sem mestre responsável${nomes.length ? `: ${exemplos}${resto}.` : '.'}`,
      'COMPRA PENDENTE': `${count} compra(s) pendente(s)${itens.some(i => i.desc) ? `: ${[...new Set(itens.map(i => i.desc).filter(Boolean))].slice(0, 3).join(', ')}${itens.length > 3 ? '…' : ''}` : '.'}`,
      'TAREFA HOJE': `${count} tarefa(s) com prazo hoje: ${itens.map(i => i.desc).join(', ')}.`
    };
    const rotulo = g.tipo === 'TAREFA HOJE' ? 'tarefa(s)' : 'obra(s)';
    return { tipo: g.tipo, prior: g.prior, obra: `${count} ${rotulo}`, desc: descPorTipo[g.tipo] || `${count} ocorrência(s) de ${g.tipo}: ${itens.map(i => i.desc).join(', ')}.` };
  }).sort((a, b) => PRIORIDADE_ALERTA[a.prior] - PRIORIDADE_ALERTA[b.prior]);

  return alertas;
};

/**
 * Tudo que o Dashboard Executivo mostra, já calculado (a tela só desenha).
 * Semana = segunda-feira até hoje; mês = dia 1 até hoje (mesmos períodos da página Hoje).
 */
const calcDashboardResumo = (db, hoje, role, modulos) => {
  hoje = hoje || hojeLocal();
  const obras = db.obras || [];
  const presHoje = (db.presenca || []).filter(p => p && p.data === hoje);

  const kpis = {
    presentes: presHoje.filter(p => p.presenca === 'Presente' || p.presenca === 'Meio período').length,
    faltas: presHoje.filter(p => p.presenca === 'Falta').length,
    obrasAtivas: obras.filter(o => o.status === 'Em andamento').length,
    diariasHoje: calcCustosDiarias(db.presenca, { dataInicio: hoje, dataFim: hoje, trabalhadores: db.trabalhadores || [] }).custoTotal
  };

  const linhas = obras.map(o => {
    const sem = calcCustoObra(db, o.cod, { tipo: 'semana', baseDate: hoje });
    const mes = calcCustoObra(db, o.cod, { tipo: 'mes', baseDate: hoje });
    const total = calcCustoObra(db, o.cod);
    const orc = Number(o.orc) || 0;
    const tarefas = (db.tarefas || []).filter(t => t && t.obra === o.cod);
    return {
      obra: o,
      diariasSem: sem.diarias,
      custoSem: sem.total,
      custoMes: mes.total,
      totalReal: total.total,
      pctCusto: orc > 0 ? (total.total / orc) * 100 : null, // null = sem orçamento definido
      tarefasFeitas: tarefas.filter(t => t.status === 'Concluída').length,
      tarefasTotal: tarefas.length
    };
  });

  return {
    hoje,
    kpis,
    linhas,
    tarefas: calcTarefasResumo(db, hoje),
    alertas: calcAlertas(db, hoje, linhas, role, modulos)
  };
};

/**
 * Uma entrada manual de Empreiteiro duplica a medição quando paga o MESMO
 * serviço que já foi medido. A manual não carrega vínculo de serviço (o
 * formulário de lançamento não tem campo de serviço), então o "mesmo serviço"
 * é aproximado, nesta ordem:
 *  1. serviceId (quando existe) casa com a chave do serviço da medição;
 *  2. mesma etapa + mesmo empreiteiro (forn = equipe da medição);
 *  3. mesma etapa + descrição que cita o serviço medido.
 * Limitação conhecida: mesmo empreiteiro, mesma etapa e serviço diferente
 * continua contando como duplicado — sem campo de serviço no lançamento não
 * há como distinguir os dois serviços.
 */
const manualDuplicaMedicao = (e, medicoes, orcamento = []) => {
  if (!e || e.source !== 'fin' || e.categoria !== 'empreiteiro') return false;
  if (e.serviceId) {
    return medicoes.some(m => medicaoServiceKey(m) === String(e.serviceId));
  }
  const etapa = normalizeText(e.etapa || '');
  if (!etapa) return false;
  const forn = normalizeText(e.forn || '');
  const desc = normalizeText(e.desc || '');
  return medicoes.some(m => {
    if (normalizeText(m.etapa || '') !== etapa) return false;
    if (forn && normalizeText(m.equipe || '') === forn) return true;
    const linha = linhaOrcamentoVinculada(orcamento, m);
    const servicos = [m.servico, linha && linha.desc]
      .map(normalizeText).filter((v, i, arr) => v && arr.indexOf(v) === i);
    return servicos.some(servico => servico.length >= 3 && desc.includes(servico));
  });
};

/**
 * Relatório de vistoria de uma obra, calculado a partir da MESMA fonte de custos
 * do Financeiro/Hoje/Dashboard (buildFinanceEntries).
 *
 * Importante:
 * - o previsto vem do orçamento e é comparado por categoria sem diferenciar
 *   maiúsculas/acentos (ex.: "Diaristas" = "diaristas", e o legado
 *   "Mão de obra" cai em Diaristas); item com empreiteiro preenchido conta
 *   como "Empreiteiros", mesmo se o tipo estiver errado (ex.: serviço
 *   terceirizado salvo como "Mão de obra");
 * - "outros" também entra no total, então previsto e realizado fecham;
 * - compras NÃO são somadas ao realizado (evita duplicar com lançamentos de Material);
 * - lançamento apenas previsto (real = 0) não vira custo realizado.
 */
const buildObraReport = (db, obraCod, options = {}) => {
  const obra = (db.obras || []).find(o => o && o.cod === obraCod) || null;
  const dataInicio = options.dataInicio || '';
  const dataFim = options.dataFim || '';
  const temPeriodo = !!(dataInicio || dataFim);
  const inPeriod = (d) => {
    if (!temPeriodo) return true;
    if (!d) return false;
    if (dataInicio && d < dataInicio) return false;
    if (dataFim && d > dataFim) return false;
    return true;
  };

  const finance = buildFinanceEntries(
    db.financeiro, db.presenca, db.medicao, db.almocos,
    {
      dataInicio, dataFim, obra: obraCod,
      orcamento: db.orcamento || [], trabalhadores: db.trabalhadores || []
    }
  );

  const categorias = FIN_CATEGORIES.map(c => ({
    ...c, previsto: 0, realizado: 0, pago: 0, aPagar: 0, count: 0
  }));
  const catMap = Object.fromEntries(categorias.map(c => [c.key, c]));

  (db.orcamento || []).filter(o => o && o.obra === obraCod).forEach(o => {
    const key = categorizeBudgetItem(o);
    const cat = catMap[key] || catMap.outros;
    cat.previsto += parseMoney(o.vtotal);
  });

  const entradas = [];
  const duplicados = [];
  // Medições que representam custo: rejeitada não é custo e não duplica nada.
  const medicoesCusto = (db.medicao || [])
    .filter(m => m && m.obra === obraCod && inPeriod(m.semana || m.data)
      && medicaoAprovacao(m) !== 'Rejeitada');
  // Entra quem tem custo realizado; adiantamento (custo 0) entra pelo caixa
  // para aparecer no extrato/categoria sem somar custo. Lançamento só
  // previsto continua fora, como antes.
  (finance.all || []).filter(e => e.custoRealizado !== 0
    || (e.categoria === 'adiantamento' && (e.jaPago > 0 || e.valorRealizado !== 0))).forEach(e => {
    // Medição já representa o custo do empreiteiro daquele serviço. Se o usuário
    // também lançou "Empreiteiro" manualmente para o MESMO serviço, somar os dois
    // duplicaria o custo. O manual fica listado à parte, mas não entra no total.
    if (manualDuplicaMedicao(e, medicoesCusto, db.orcamento || [])) {
      duplicados.push(e);
      return;
    }
    entradas.push(e);
  });
  entradas.forEach(e => {
    const cat = catMap[e.categoria] || catMap.outros;
    // realizado = custo (medição bruta, adiantamento 0); pago/aPagar = caixa
    // (adiantamento pago + líquido da medição). Por isso pago + aPagar pode
    // diferir do realizado quando há adiantamento ainda não compensado:
    // é caixa antecipado, não custo. O teto do parcial preserva a regra
    // antiga de não pagar acima do realizado (desconto segue negativo).
    const pago = (e.categoria === 'adiantamento' || e.custoRealizado < 0)
      ? e.jaPago
      : Math.min(e.jaPago, e.custoRealizado);
    const aPagar = e.pendente;
    cat.realizado += e.custoRealizado;
    cat.pago += pago;
    cat.aPagar += aPagar;
    cat.count++;
    e.reportPago = pago;
    e.reportAPagar = aPagar;
  });

  const totalPrevisto = categorias.reduce((a, c) => a + c.previsto, 0);
  const totalRealizado = categorias.reduce((a, c) => a + c.realizado, 0);
  const totalPago = categorias.reduce((a, c) => a + c.pago, 0);
  const totalAPagar = categorias.reduce((a, c) => a + c.aPagar, 0);
  const saldo = totalPrevisto - totalRealizado;
  const pct = totalPrevisto > 0 ? (totalRealizado / totalPrevisto) * 100 : null;

  // Gasto realizado em categorias que não têm nenhuma linha no orçamento.
  // Quando isso existe e o previsto cobre menos da metade do realizado, a razão
  // realizado/previsto mede o que falta cadastrar — não um estouro de verdade.
  // Ex.: obra com 4 serviços de revestimento no orçamento e R$ 145 mil de
  // diárias sem previsão não está "793% acima": o orçamento está incompleto.
  const COBERTURA_MINIMA_CONFIAVEL = 50;
  const realizadoSemPrevisto = categorias.reduce((a, c) => a + (c.previsto <= 0 ? c.realizado : 0), 0);
  const coberturaOrcamento = totalRealizado > 0 ? (totalPrevisto / totalRealizado) * 100 : null;
  const orcamentoParcial = totalPrevisto > 0 && realizadoSemPrevisto > 0
    && coberturaOrcamento !== null && coberturaOrcamento < COBERTURA_MINIMA_CONFIAVEL;

  let status = 'Sem orçamento definido';
  if (orcamentoParcial) {
    status = `Orçamento incompleto: ${fmt(realizadoSemPrevisto)} sem previsão`;
  } else if (pct !== null) {
    if (pct > 100.0001) status = `Acima do orçamento em ${(pct - 100).toFixed(1)}%`;
    else if (pct < 99.9999) status = `Abaixo do orçamento em ${(100 - pct).toFixed(1)}%`;
    else status = 'Dentro do orçamento';
  }

  const medicoes = (db.medicao || [])
    .filter(m => m && m.obra === obraCod && inPeriod(m.semana || m.data))
    .map(m => {
      const qprev = parseMoney(m.qprev);
      const qreal = parseMoney(m.qreal);
      const qant = parseMoney(m.qant);
      const qacum = parseMoney(m.qacum) || (qant + qreal);
      const linhaRelatorio = linhaOrcamentoVinculada(db.orcamento || [], m);
      return {
        ...m,
        servico: textoAoVivo(linhaRelatorio && linhaRelatorio.desc, m.servico),
        etapa: textoAoVivo(linhaRelatorio && linhaRelatorio.etapa, m.etapa),
        subEtapa: textoAoVivo(
          linhaRelatorio && (linhaRelatorio.subEtapa || linhaRelatorio.subetapa),
          m.subEtapa),
        frente: textoAoVivo(linhaRelatorio && linhaRelatorio.frente, m.frente),
        equipe: textoAoVivo(
          linhaRelatorio && (linhaRelatorio.empreiteiro || linhaRelatorio.equipe),
          m.equipe),
        semana: m.semana || m.data || '',
        qprev,
        qreal,
        qant,
        qacum,
        valor: parseMoney(m.vtotal),
        aprovacao: medicaoAprovacao(m),
        aprovacaoExibicao: medicaoAprovacaoExibicao({
          aprovacao: medicaoAprovacao(m), qprev, qacum, unid: m.unid
        }),
        photos: Array.isArray(m.photos) ? m.photos.filter(Boolean) : (m.photoUrl ? [m.photoUrl] : []),
        avanco: qprev > 0 ? Math.min(100, (qreal / qprev) * 100) : null,
        pctAcum: qprev > 0 ? Math.min(100, (qacum / qprev) * 100) : null
      };
    });

  // Avanço físico acumulado por serviço (ponderado pelo valor do orçamento).
  const medicaoResumo = buildMedicaoResumo(db, obraCod, { dataInicio, dataFim });
  const fisico = medicaoResumo.totais.fisico;
  const valorMedido = medicaoResumo.totais.valorMedido;

  const equipeMap = new Map();
  entradas.filter(e => e.source === 'pre').forEach(e => {
    const key = e.trab || e.desc || 'Trabalhador';
    if (!equipeMap.has(key)) {
      equipeMap.set(key, { nome: e.desc || key, dias: 0, total: 0, pago: 0, aPagar: 0 });
    }
    const item = equipeMap.get(key);
    item.dias++;
    item.total += e.custoRealizado;
    item.pago += e.reportPago;
    item.aPagar += e.reportAPagar;
  });
  const equipe = [...equipeMap.values()].sort((a, b) => b.total - a.total);

  const hoje = options.hoje || hojeLocal();
  const pendencias = [];
  (db.tarefas || []).filter(t => t && t.obra === obraCod && t.status !== 'Concluída').forEach(t => {
    if (temPeriodo && t.prazo && !inPeriod(t.prazo)) return;
    pendencias.push({
      tipo: t.prazo && t.prazo < hoje ? 'Tarefa atrasada' : 'Tarefa',
      desc: t.desc || 'Tarefa',
      data: t.prazo || '',
      status: t.status || 'Pendente'
    });
  });
  (db.compras || []).filter(c => c && c.obra === obraCod && c.status === 'Aguardando').forEach(c => {
    pendencias.push({
      tipo: 'Compra pendente',
      desc: c.mat || 'Material',
      data: c.data || '',
      status: c.status || 'Aguardando'
    });
  });

  // Tarefas da obra no período (organizadas com suas fotos/evidências)
  const tarefas = (db.tarefas || [])
    .filter(t => t && t.obra === obraCod)
    .filter(t => {
      if (!temPeriodo) return true;
      const d = t.conclusao || t.prazo || t.criacao;
      return inPeriod(d);
    })
    .map(t => {
      const rawPhotos = Array.isArray(t.photos) ? t.photos.filter(Boolean) : (t.photoUrl ? [t.photoUrl] : (t.foto ? [t.foto] : []));
      const photos = rawPhotos.map(auditSafeImage).filter(Boolean);
      const isExecutada = t.status === 'Concluída' || Number(t.perc) >= 100;
      return {
        ...t,
        photos,
        isExecutada
      };
    });

  // CLT da empresa no período (informação separada, decisão do Tony
  // 14/12/2026): custo mensal fixo da empresa, sem rateio por obra.
  // Aparece no relatório rotulado como não rateado e FORA dos totais e
  // percentuais da obra — por isso é calculado à parte, sem obra, com
  // a mesma fonte do Financeiro (fechamento calculado + baixa gravada,
  // sem dobrar). Sem período definido, vale a competência do mês de
  // `hoje`; período aberto de um lado só fecha no outro extremo.
  const cltInicio = dataInicio || `${(dataFim || hoje).slice(0, 7)}-01`;
  // Competência tocada entra inteira: o fim estica até o último dia do
  // mês para a baixa gravada (datada no fechamento) não sumir quando o
  // período do relatório termina antes do fim do mês.
  const cltMesFim = (dataFim || hoje).slice(0, 7);
  const cltUltimoDia = new Date(Date.UTC(
    Number(cltMesFim.slice(0, 4)), Number(cltMesFim.slice(5, 7)), 0)).getUTCDate();
  const cltFim = `${cltMesFim}-${String(cltUltimoDia).padStart(2, '0')}`;
  const cltEntradas = buildFinanceEntries(
    db.financeiro, db.presenca, db.medicao, db.almocos,
    {
      dataInicio: cltInicio, dataFim: cltFim,
      orcamento: db.orcamento || [], trabalhadores: db.trabalhadores || [],
      incluirCLT: true, config: db.config || {}
    }
  ).all.filter(e => e.categoria === 'clt' && (e.obra || 'Geral') === 'Geral'
    && (e.custoRealizado !== 0 || e.jaPago > 0));
  const cltEmpresa = cltEntradas.length ? {
    total: cltEntradas.reduce((a, e) => a + e.custoRealizado, 0),
    pago: cltEntradas.reduce((a, e) => a + e.jaPago, 0),
    aPagar: cltEntradas.reduce((a, e) => a + e.pendente, 0),
    count: cltEntradas.length,
    funcionarios: new Set(cltEntradas.map(e => e.trab || e.benef).filter(Boolean)).size,
    competencias: [...new Set(cltEntradas.map(e => e.cltCompetencia).filter(Boolean))].sort()
  } : null;

  const empresa = (db.config && db.config.nomeEmpresa) || 'ObraReal';
  const logoUrl = (db.config && db.config.logoUrl) || '';
  const numero = options.numero || `REL-${obraCod}-${String(hoje).replace(/-/g, '')}`;
  const periodoLabel = temPeriodo
    ? `${dataInicio ? fmtDate(dataInicio) : 'início'} a ${dataFim ? fmtDate(dataFim) : 'hoje'}`
    : 'Todo o período da obra';

  return {
    obra,
    empresa,
    logoUrl,
    numero,
    hoje,
    periodoLabel,
    periodo: { dataInicio, dataFim },
    resumo: {
      totalPrevisto, totalRealizado, totalPago, totalAPagar, saldo, pct, status, fisico, valorMedido,
      orcamentoParcial, realizadoSemPrevisto, coberturaOrcamento
    },
    categorias,
    cltEmpresa,
    entradas,
    duplicados,
    medicoes,
    equipe,
    pendencias,
    tarefas,
    orcamento: (db.orcamento || []).filter(o => o && o.obra === obraCod),
    responsavel: options.responsavel || ''
  };
};

/** Escapa texto digitado por usuários antes de ir para innerHTML. */
function auditSafeImage(v) {
  const s = String(v == null ? '' : v);
  return /^(https?:\/\/|data:image\/)/i.test(s) ? s : '';
}
window.auditSafeImage = auditSafeImage;

/**
 * Otimiza uma foto no cliente usando Canvas antes de upload/salvamento.
 * Reduz dimensões (máx 1280px) e comprime em JPEG 75%.
 * Reduz fotos de celulares (10-15MB) para ~80-120KB sem perda visível de qualidade.
 */
async function optimizeImageFile(file, options = {}) {
  if (!file || typeof file !== 'object') return { file, dataUrl: null };
  const type = file.type || '';
  if (!type.startsWith('image/')) return { file, dataUrl: null };

  const maxDim = options.maxDim || 1280;
  const quality = options.quality != null ? options.quality : 0.75;
  const mimeType = 'image/jpeg';

  if (typeof FileReader === 'undefined' || typeof Image === 'undefined' || typeof document === 'undefined') {
    return { file, dataUrl: null };
  }

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve({ file, dataUrl: null });
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => resolve({ file, dataUrl: null });
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve({ file, dataUrl: e.target.result });

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL(mimeType, quality);
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((blob) => {
            if (!blob) return resolve({ file, dataUrl });
            const safeName = (file.name || 'foto.jpg').replace(/\.[^.]+$/, '') + '.jpg';
            let optimizedFile;
            try {
              optimizedFile = new File([blob], safeName, { type: mimeType, lastModified: Date.now() });
            } catch (fe) {
              optimizedFile = blob;
            }
            resolve({ file: optimizedFile, dataUrl, width, height, size: blob.size });
          }, mimeType, quality);
        } else {
          resolve({ file, dataUrl, width, height });
        }
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
};
window.optimizeImageFile = optimizeImageFile;
const escHtml = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

window.escHtml = escHtml;
window.hojeLocal = hojeLocal;
window.calcCustoObra = calcCustoObra;
window.calcAlertas = calcAlertas;
window.calcDashboardResumo = calcDashboardResumo;
window.buildObraReport = buildObraReport;

/**
 * Define em qual período (Semana/Quinzena) uma data se encaixa dentro do mês.
 */
function getPeriodLabel(dateStr, viewType) {
  if (!dateStr || typeof dateStr !== 'string') return 'S/D';
  const parts = dateStr.split('-');
  if (parts.length < 3) return 'S/D';
  const d = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));

  if (viewType === 'quinzenal') {
    return d.getDate() <= 15 ? '1ª Quinzena' : '2ª Quinzena';
  }

  // Semanal (Inicia no Domingo) - retorna rótulo compatível com o dashboard (1-5)
  const firstOfMonth = new Date(d.getFullYear(), d.getMonth(), 1);
  const firstSunday = new Date(firstOfMonth);
  firstSunday.setDate(1 + (7 - firstOfMonth.getDay()) % 7);

  if (d < firstSunday) return 'Semana 1';
  const diffDays = Math.floor((d.getTime() - firstSunday.getTime()) / (1000 * 60 * 60 * 24));
  const weekNum = Math.floor(diffDays / 7) + 2;
  // Limita a 5 semanas no mês (última semana pode ser parcial)
  return weekNum <= 5 ? `Semana ${weekNum}` : 'Semana 5';
}

/**
 * Compatibilidade: progresso do orçamento usando a nova fonte única.
 * `realizado` passa a ser o valor medido; pago/a pagar vêm do Financeiro.
 * O 4º argumento (db completo) habilita medições e vínculos por ID.
 */
const calcBudgetProgress = (orcamento, financeiro, compras, db) => {
  const base = Array.isArray(orcamento) ? orcamento : [];
  const dbLike = db && typeof db === 'object'
    ? db
    : { orcamento: base, financeiro: financeiro || [], compras: compras || [] };
  const board = buildOrcamentoBoard(dbLike);
  const porIdx = new Map(board.linhas.map(l => [l._idx, l]));

  return base.map((o, i) => {
    const linha = porIdx.get(i);
    const vtotal = parseMoney(o.vtotal);
    const medido = linha ? parseMoney(linha.medidoValor) : 0;
    return {
      ...o,
      medido,
      realizado: medido,
      pago: linha ? parseMoney(linha.pago) : 0,
      aPagar: linha ? parseMoney(linha.aPagar) : 0,
      diferenca: vtotal - medido,
      perc: vtotal > 0 ? ((medido / vtotal) * 100).toFixed(1) : '0.0'
    };
  });
};

window.calcBudgetProgress = calcBudgetProgress;

// Funções para window (evita declaração no escopo global)
const calcSaldo = function(item) {
  return (parseFloat(item.entrada) || 0) - (parseFloat(item.saida) || 0);
};

window.calcSaldo = calcSaldo;

const estoqueStatus = function(item) {
  const saldo = window.calcSaldo(item);
  const minimo = parseFloat(item.min) || 0;
  // Mínimo <= 0 significa "sem mínimo cadastrado": só existe alerta de falta
  // real quando o saldo esgota o estoque (saldo <= 0).
  if (saldo <= 0) return 'SEM ESTOQUE';
  if (minimo <= 0) return 'NORMAL';
  if (saldo <= minimo) return 'CRÍTICO';
  if (saldo <= minimo * 1.5) return 'BAIXO';
  return 'NORMAL';
};

window.estoqueStatus = estoqueStatus;

// Funções utilitárias do UI
const statusBadge = function(s) {
  const map = {
    'Em andamento': 'badge-blue', 'Ativo': 'badge-green', 'Presente': 'badge-green',
    'Concluída': 'badge-green', 'Concluído': 'badge-green', 'Entregue': 'badge-green', 'Pago': 'badge-green', 'Aprovada': 'badge-green',
    'Atrasada': 'badge-red', 'Falta': 'badge-red', 'Reprovada': 'badge-red', 'Atrasado': 'badge-red', 'CRÍTICO': 'badge-red',
    'Aguardando': 'badge-orange', 'Pendente': 'badge-orange', 'Planejada': 'badge-orange', 'A fazer': 'badge-orange', 'Pedido Feito': 'badge-orange',
    'Alta': 'badge-red', 'Média': 'badge-orange', 'Baixa': 'badge-blue',
    'NORMAL': 'badge-green', 'BAIXO': 'badge-orange', 'SEM ESTOQUE': 'badge-red',
    'Quitado': 'badge-green', 'Pausada': 'badge-gray', 'Inativo': 'badge-gray', 'Parcial': 'badge-yellow', 'Divergência': 'badge-yellow', 'Meio período': 'badge-yellow',
  };
  const cls = map[s] || 'badge-gray';
  return `<span class="badge ${cls}">${s || '—'}</span>`;
};

window.statusBadge = statusBadge;

const uiEmptyState = function(message, subMessage, icon, actionText, actionFn) {
  const iconHtml = icon
    ? `<div class="ui-empty-icon"><span class="material-symbols-outlined" style="font-size:34px;">${icon}</span></div>`
    : '';
  return `<tr class="empty-row" style="background:transparent;border:none;box-shadow:none;">
   <td colspan="100%" style="text-align:center;padding:48px 20px;border:none;background:transparent;">
       ${iconHtml}
       <div style="font-size:16px;font-weight:600;color:var(--text);margin-bottom:6px;">${message}</div>
       <div style="font-size:13px;color:var(--text3);margin-bottom:20px;max-width:300px;margin-left:auto;margin-right:auto;text-wrap:balance;">${subMessage}</div>
       ${actionText ? `<button class="btn btn-primary" onclick="${actionFn}" style="margin:0 auto;">${actionText}</button>` : ''}
   </td>
  </tr>`;
};

window.uiEmptyState = uiEmptyState;

const obName = function(cStr) {
  if (!cStr) return '—';
  return cStr.split(',').map(c => {
    const o = window.DB?.obras?.find(x => x.cod === c.trim());
    return o ? `<b>${o.nome}</b>` : c.trim();
  }).join(', ');
};

window.obName = obName;

const nextCod = function(arr, prefix) {
  const nums = arr.map(x => parseInt((x.cod || x.num || '0').replace(/\D/g, '')) || 0);
  return prefix + String(Math.max(0, ...nums) + 1).padStart(3, '0');
};

window.nextCod = nextCod;

const safeSetInner = function(id, html) {
  const el = document.getElementById(id);
  if (el) {
    el.innerHTML = html;
    if (el.tagName === 'TBODY') {
      setTimeout(() => window.autoBindTableLabels(el), 10);
    }
  }
};

window.safeSetInner = safeSetInner;

const autoBindTableLabels = function(tbody) {
  try {
    const table = tbody.closest('table');
    if (!table) return;
    const headers = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent.trim());
    if (!headers.length) return;
    Array.from(tbody.querySelectorAll('tr')).forEach(tr => {
      // Coluna real da célula: avança pelo colspan, senão linhas de
      // subtotal/grupo (primeira célula mesclada) deslocam os rótulos
      // mobile de todos os valores seguintes.
      let col = 0;
      Array.from(tr.children).forEach(td => {
        if (headers[col] && !td.hasAttribute('data-label')) {
          td.setAttribute('data-label', headers[col]);
        }
        col += td.colSpan || 1;
      });
    });
  } catch (e) {
    console.error('AutoBind Error', e);
  }
};

window.autoBindTableLabels = autoBindTableLabels;

// Valida um campo obrigatório: marca o campo inline (is-invalid +
// aria-invalid), foca nele e mostra o toast. Retorna true quando preenchido.
// A marcação é só visual: não altera o valor, então não conta como alteração
// no snapshot de descarte dos modais.
const exigir = function(id, mensagem) {
  const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
  if (!el) return true;
  const valor = String(el.value == null ? '' : el.value).trim();
  if (valor) {
    el.classList.remove('is-invalid');
    el.removeAttribute('aria-invalid');
    return true;
  }
  el.classList.add('is-invalid');
  el.setAttribute('aria-invalid', 'true');
  try { el.focus(); } catch (e) {}
  if (typeof toast === 'function') toast(mensagem || 'Preencha os campos obrigatórios.', 'error');
  return false;
};

window.exigir = exigir;

// Ao corrigir o campo, a marcação some. Input/change ainda vazio (ex.:
// digitou e apagou) mantém o inválido até haver valor de verdade.
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  const limparInvalidoCorrigido = function(e) {
    const el = e && e.target;
    if (!el || !el.classList || !el.classList.contains('is-invalid')) return;
    if (!String(el.value == null ? '' : el.value).trim()) return;
    el.classList.remove('is-invalid');
    el.removeAttribute('aria-invalid');
  };
  document.addEventListener('input', limparInvalidoCorrigido, true);
  document.addEventListener('change', limparInvalidoCorrigido, true);
}

const safeSetText = function(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
};

window.safeSetText = safeSetText;

const safeSetValue = function(id, val) {
  const el = document.getElementById(id);
  if (el) el.value = val;
};

window.safeSetValue = safeSetValue;

const safeSetStyle = function(id, prop, val) {
  const el = document.getElementById(id);
  if (el) el.style[prop] = val;
};

window.safeSetStyle = safeSetStyle;

// ==================== ACESSO POR OBRA (escopo de usuário) ====================
// Usuário não-admin pode ser limitado a obras específicas (usuarios[].acessoObras
// === 'especificas' + obrasPermitidas: [cod...]). Falha fechada: lista vazia = nada.
// ATENÇÃO: isto é filtro de UX no cliente (o tenant ainda é um nó único no RTDB);
// isolamento real exige regras/estrutura por obra no servidor.
const OBRA_SCOPED_KEYS = ['trabalhadores', 'presenca', 'tarefas', 'estoque', 'movEstoque',
  'compras', 'financeiro', 'orcamento', 'medicao', 'almocos', 'fotos_obra'];

// Cada array guarda a obra de um jeito diferente. Trabalhador usa `obras` (string
// "OB001, OB002"); transferência de estoque pode ter origem e destino.
const OBRA_FIELDS_POR_CHAVE = {
  trabalhadores: ['obras'],
  movEstoque: ['obra', 'obraDestino']
};
const camposDeObra = (chave) => OBRA_FIELDS_POR_CHAVE[chave] || ['obra'];

const _toArr = v => Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []);

/** Converte `OB001`, `OB001; OB002`, arrays etc. em uma lista de códigos limpos. */
const codigosObra = function(valor) {
  if (Array.isArray(valor)) return valor.flatMap(codigosObra);
  if (valor && typeof valor === 'object') {
    return codigosObra(valor.cod || valor.codigo || valor.obra || valor.obraDestino);
  }
  return String(valor == null ? '' : valor)
    .split(/[,;|]/)
    .map(s => s.trim())
    .filter(Boolean);
};

const registroDaObra = function(registro, chave, permitidas) {
  if (!registro) return false;
  const set = new Set(codigosObra(permitidas));
  return camposDeObra(chave).some(campo => codigosObra(registro[campo]).some(cod => set.has(String(cod))));
};

/** Registros de uma chave do DB vinculados a um código de obra (filtro de tela). */
const registrosDaObra = function(db, chave, codigoObra) {
  if (!codigoObra) return [];
  return _toArr(db && db[chave]).filter(r => registroDaObra(r, chave, codigoObra));
};

/** Trabalhadores vinculados a uma obra; vazio = sem vínculo, nunca "todas". */
const trabalhadoresDaObra = function(db, codigoObra) {
  return registrosDaObra(db, 'trabalhadores', codigoObra);
};

// null = acesso a todas as obras; array = somente esses códigos.
const getObrasPermitidas = function(usuarios, email, role) {
  if (role === 'admin' || role === 'super_admin') return null;
  const mail = String(email || '').trim().toLowerCase();
  const u = _toArr(usuarios).find(x => x && String(x.email || x.username || '').trim().toLowerCase() === mail);
  if (!u || u.acessoObras !== 'especificas') return null;
  return _toArr(u.obrasPermitidas).map(String);
};

const filterDbByObras = function(db, permitidas) {
  if (!Array.isArray(permitidas) || !db) return db;
  const set = new Set(codigosObra(permitidas));
  const out = { ...db };
  out.obras = _toArr(db.obras).filter(o => o && set.has(String(o.cod)));
  OBRA_SCOPED_KEYS.forEach(k => {
    if (db[k] !== undefined) {
      out[k] = _toArr(db[k]).filter(r => registroDaObra(r, k, permitidas));
    }
  });
  return out;
};

// Reconstrói os arrays completos para gravar: itens de obras fora do escopo vêm do
// snapshot completo da nuvem (intocados); itens do escopo vêm do DB filtrado.
// Retorna null se não houver snapshot completo (não grava para não apagar dados).
const mergeScopedDb = function(full, scoped, permitidas) {
  if (!Array.isArray(permitidas)) return scoped;
  if (!full) return null;
  const out = { ...scoped };
  const merge = (key, chaveParaCampo) => {
    const dentro = r => registroDaObra(r, chaveParaCampo, permitidas);
    const fora = _toArr(full[key]).filter(r => r && !dentro(r));
    const escopo = _toArr(scoped[key]).filter(r => r && dentro(r));
    out[key] = [...fora, ...escopo];
  };
  // `obras` tem `cod`, não `obra`: compara direto.
  {
    const set = new Set(codigosObra(permitidas));
    out.obras = [
      ..._toArr(full.obras).filter(o => o && !set.has(String(o.cod))),
      ..._toArr(scoped.obras).filter(o => o && set.has(String(o.cod)))
    ];
  }
  OBRA_SCOPED_KEYS.forEach(k => { if (full[k] !== undefined || scoped[k] !== undefined) merge(k, k); });
  return out;
};

// ==================== OBRAS DO TRABALHADOR (escopo das páginas de ponto) ====================
// A ficha do trabalhador guarda as obras em texto livre separado por vírgula/ponto e vírgula
// (ou como array, em dados migados). Comparação exata: "OB1" não pode casar com "OB10".
const parseObrasTrabalhador = function(trabalhador) {
  if (!trabalhador) return [];
  const raw = trabalhador.obras;
  if (Array.isArray(raw)) return raw.map(String).map(s => s.trim()).filter(Boolean);
  return String(raw || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
};

/** Sem obras cadastradas = trabalhador legado, sem restrição (comportamento anterior). */
const trabNaObra = function(trabalhador, codObra) {
  const obras = parseObrasTrabalhador(trabalhador);
  if (!obras.length) return true;
  return obras.includes(String(codObra || '').trim());
};

/** null/undefined = todas as obras; array = somente os códigos listados. */
const obraNoEscopo = function(obra, permitidas) {
  if (!Array.isArray(permitidas)) return true;
  return permitidas.includes(String(obra || '').trim());
};

/** Um trabalhador aparece se atua em alguma obra do escopo (ou não tem restrição). */
const trabNoEscopo = function(trabalhador, permitidas) {
  if (!Array.isArray(permitidas)) return true;
  if (!permitidas.length) return false; // falha fechada: sem obras permitidas, não mostra ninguém
  const obras = parseObrasTrabalhador(trabalhador);
  return !obras.length || obras.some(o => permitidas.includes(o));
};

const trabalhadoresNoEscopo = function(trabalhadores, permitidas) {
  return _toArr(trabalhadores).filter(t => trabNoEscopo(t, permitidas));
};

window.OBRA_SCOPED_KEYS = OBRA_SCOPED_KEYS;
window.codigosObra = codigosObra;
window.registroDaObra = registroDaObra;
window.registrosDaObra = registrosDaObra;
window.trabalhadoresDaObra = trabalhadoresDaObra;
window.getObrasPermitidas = getObrasPermitidas;
window.filterDbByObras = filterDbByObras;
window.mergeScopedDb = mergeScopedDb;
window.parseObrasTrabalhador = parseObrasTrabalhador;
window.trabNaObra = trabNaObra;
window.obraNoEscopo = obraNoEscopo;
window.trabNoEscopo = trabNoEscopo;
window.trabalhadoresNoEscopo = trabalhadoresNoEscopo;

// Exports for testing (vitest roda como module, navegador roda como defer)
// O try/catch evita SyntaxError quando carregado sem type="module"

// ==================== Analytics (GTM/GA4) ====================
// Empurra eventos para o dataLayer sem nunca quebrar o fluxo do app.
const obrTrack = function (evento, params) {
  try {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(Object.assign({ event: evento }, params || {}));
  } catch (e) { /* analytics é opcional */ }
};

window.obrTrack = obrTrack;


// ==================== Funil do trial (GA4) ====================
// Degraus do meio do funil, uma única vez por tenant:
//   first_worker_registered, first_presence_registered,
//   first_financial_entry, whatsapp_bot_linked
// (sign_up, first_project_created e purchase já existiam.)
//
// Regras:
// - Sem consentimento de cookies aceito, nenhum evento é disparado
//   (LGPD, mesmo banner que governa o GTM/GA4).
// - Tenant antigo não gera evento retroativo falso: se a coleção já tinha
//   registros antes deste salvamento (jaExistia), o degrau é marcado como
//   cumprido em silêncio, sem disparar.
// - Disparo único: marca em localStorage por tenant+evento. Se o usuário
//   recusou/não respondeu o banner no primeiro salvamento, a marca NÃO é
//   gravada — mas o jaExistia dos salvamentos seguintes impede um "first"
//   falso depois do aceite.
// - Parâmetros: plano_pretendido e dias_desde_cadastro (derivado do fim
//   do trial de 30 dias; omitido quando não há trialExpiracao).
const OBR_FUNIL_EVENTOS = [
  'first_worker_registered',
  'first_presence_registered',
  'first_financial_entry',
  'whatsapp_bot_linked'
];

function obrFunilConsentimentoAceito() {
  try {
    return Boolean(window.ObraCookieConsent &&
      typeof window.ObraCookieConsent.getStoredChoice === 'function' &&
      window.ObraCookieConsent.getStoredChoice() === 'accepted');
  } catch (e) {
    return false;
  }
}

function obrFunilChave(tenantId, evento) {
  return 'obrareal-funil-' + String(tenantId || 'sem-tenant') + '-' + evento;
}

function obrFunilDiasDesdeCadastro(trialExpiracao, agora) {
  const expiracao = Number(trialExpiracao) || 0;
  if (!expiracao) return null;
  const inicioTrial = expiracao - 30 * 24 * 60 * 60 * 1000;
  const dias = Math.floor(((agora || Date.now()) - inicioTrial) / (24 * 60 * 60 * 1000));
  return dias >= 0 ? dias : 0;
}

/**
 * Registra um degrau do funil se for a primeira vez do tenant.
 * contexto: { jaExistia, tenantId, planoPretendido, trialExpiracao, agora }
 * Retorna true só quando o evento foi disparado. Nunca lança.
 */
const obrTrackFunil = function (evento, contexto) {
  try {
    if (!OBR_FUNIL_EVENTOS.includes(evento)) return false;
    const ctx = contexto || {};
    const chave = obrFunilChave(ctx.tenantId, evento);
    let storage = null;
    try { storage = window.localStorage; } catch (e) { /* modo privado */ }
    if (storage && storage.getItem(chave)) return false;

    if (ctx.jaExistia) {
      // Tenant antigo: degrau já cumprido antes da instrumentação.
      if (storage) storage.setItem(chave, 'preexistente');
      return false;
    }
    if (!obrFunilConsentimentoAceito()) return false;

    const params = {};
    if (ctx.planoPretendido) params.plano_pretendido = String(ctx.planoPretendido);
    const dias = obrFunilDiasDesdeCadastro(ctx.trialExpiracao, ctx.agora);
    if (dias !== null) params.dias_desde_cadastro = dias;
    obrTrack(evento, params);
    if (storage) storage.setItem(chave, new Date(ctx.agora || Date.now()).toISOString());
    return true;
  } catch (e) {
    return false; // analytics é opcional, nunca quebra o salvamento
  }
};

window.obrTrackFunil = obrTrackFunil;
