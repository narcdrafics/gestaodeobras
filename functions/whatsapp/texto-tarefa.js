/**
 * functions/whatsapp/texto-tarefa.js
 *
 * Formatação única do texto da tarefa (pedido do Tony, 16/12/2026):
 * "texto deve entrar com primeira letra maiuscula, sem pontos no início,
 * e ter a mesma forma nas notificações diárias".
 *
 * Regra: remove pontuação/espaços do início (".comprar cimento",
 * "... ligar pro fornecedor"), primeira letra maiúscula e preserva o
 * resto exatamente como digitado (sem lowercase no resto, sem mexer em
 * siglas/nomes no meio). Espaços repetidos colapsam num só.
 *
 * Módulo puro e sem dependências para ser reutilizado na entrada
 * (bot e, via cópia mínima, app web), na exibição das listagens do bot
 * e no lembrete diário de tarefas atrasadas — mesma forma em todo lugar.
 */

function formatarTextoTarefa(texto) {
  const limpo = String(texto == null ? '' : texto)
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:;,.!?…•·*]+/, '')
    .trim();
  if (!limpo) return '';
  return limpo.charAt(0).toUpperCase() + limpo.slice(1);
}

module.exports = { formatarTextoTarefa };
