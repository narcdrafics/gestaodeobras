/**
 * Wrapper ESM para testes unitários via vitest.
 * Re-exporta as funções do utils.module.js que são atribuídas ao window.
 * Este arquivo existe porque o utils.module.js é carregado como script normal
 * (não type="module") no navegador, impedindo o uso de export.
 */

// Simula um ambiente de navegador mínimo para que window.* funcione
if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

// Importa o arquivo (que popula window.*)
import '../public/js/utils.module.js?v=20261115003';

// Exporta do window para ESM
export const fmt = window.fmt;
export const fmtPct = window.fmtPct;
export const fmtDate = window.fmtDate;
export const summarizePresence = window.summarizePresence;
export const calcWeeklyPendingPayments = window.calcWeeklyPendingPayments;
export const summarizeFinance = window.summarizeFinance;
export const summarizeFinanceCosts = window.summarizeFinanceCosts;
export const buildFinanceEntries = window.buildFinanceEntries;
export const saldoDiarista = window.saldoDiarista;
export const ehPagamentoDiarista = window.ehPagamentoDiarista;
export const getPresencaCusto = window.getPresencaCusto;
export const presencaDiasTrabalhados = window.presencaDiasTrabalhados;
export const formatarDiasPresenca = window.formatarDiasPresenca;
export const calcCustoPresenca = window.calcCustoPresenca;
export const calcBudgetProgress = window.calcBudgetProgress;
export const calcSaldo = window.calcSaldo;
export const estoqueStatus = window.estoqueStatus;
export const statusBadge = window.statusBadge;
export const uiEmptyState = window.uiEmptyState;
export const obName = window.obName;
export const nextCod = window.nextCod;
export const safeSetInner = window.safeSetInner;
export const autoBindTableLabels = window.autoBindTableLabels;
export const exigir = window.exigir;
export const safeSetText = window.safeSetText;
export const safeSetValue = window.safeSetValue;
export const safeSetStyle = window.safeSetStyle;
export const escapeHTML = window.escapeHTML;
export const parseMoney = window.parseMoney;
export const formatMoneyBR = window.formatMoneyBR;
export const calcCustosDiarias = window.calcCustosDiarias;
export const calcCustosMedicoes = window.calcCustosMedicoes;
export const calcCustosFinanceiro = window.calcCustosFinanceiro;
export const getPeriodoOptions = window.getPeriodoOptions;
export const calcCustoObra = window.calcCustoObra;
export const calcDashboardResumo = window.calcDashboardResumo;
export const buildObraReport = window.buildObraReport;
export const normalizeAprovacao = window.normalizeAprovacao;
export const medicaoAprovacao = window.medicaoAprovacao;
export const medicaoAprovacaoExibicao = window.medicaoAprovacaoExibicao;
export const budgetServiceKey = window.budgetServiceKey;
export const medicaoServiceKey = window.medicaoServiceKey;
export const normalizeServiceKey = window.normalizeServiceKey;
export const newServiceId = window.newServiceId;
export const migrateServiceIds = window.migrateServiceIds;
export const buildOrcamentoBoard = window.buildOrcamentoBoard;
export const adiantamentoPendente = window.adiantamentoPendente;
export const saldoReceberEmpreiteiro = window.saldoReceberEmpreiteiro;
export const compensacaoPorAdiantamento = window.compensacaoPorAdiantamento;
export const previewCompensacaoMedicao = window.previewCompensacaoMedicao;
export const aplicarCompensacaoMedicao = window.aplicarCompensacaoMedicao;
export const bloqueioExclusaoAdiantamento = window.bloqueioExclusaoAdiantamento;
export const bloqueioEdicaoAdiantamento = window.bloqueioEdicaoAdiantamento;
export const reverterCompensacaoMedicao = window.reverterCompensacaoMedicao;
export const buildMedicaoResumo = window.buildMedicaoResumo;
export const medicaoPctExibicao = window.medicaoPctExibicao;
export const medicaoQuantidadeAnterior = window.medicaoQuantidadeAnterior;
export const hojeLocal = window.hojeLocal;
export const optimizeImageFile = window.optimizeImageFile;
export const auditSafeImage = window.auditSafeImage;
export const getObrasPermitidas = window.getObrasPermitidas;
export const filterDbByObras = window.filterDbByObras;
export const mergeScopedDb = window.mergeScopedDb;
export const parseObrasTrabalhador = window.parseObrasTrabalhador;
export const trabNaObra = window.trabNaObra;
export const obraNoEscopo = window.obraNoEscopo;
export const trabNoEscopo = window.trabNoEscopo;
export const trabalhadoresNoEscopo = window.trabalhadoresNoEscopo;

export const codigosObra = window.codigosObra;
export const registroDaObra = window.registroDaObra;
export const registrosDaObra = window.registrosDaObra;
export const trabalhadoresDaObra = window.trabalhadoresDaObra;

export const categorizeFinanceType = window.categorizeFinanceType;
export const financeCategoryLabel = window.financeCategoryLabel;
export const FIN_CATEGORIES = window.FIN_CATEGORIES;
export const CLT_INSS_TABELA = window.CLT_INSS_TABELA;
export const CLT_ENCARGOS_PATRONAIS_PADRAO_PCT = window.CLT_ENCARGOS_PATRONAIS_PADRAO_PCT;
export const calcInssFuncionario = window.calcInssFuncionario;
export const trabalhadorCLT = window.trabalhadorCLT;
export const calcFechamentoCLT = window.calcFechamentoCLT;
export const CLT_REGIMES_JORNADA = window.CLT_REGIMES_JORNADA;
export const cltRegimeJornada = window.cltRegimeJornada;
