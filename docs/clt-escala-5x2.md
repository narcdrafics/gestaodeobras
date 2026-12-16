# CLT — escala 5x2 (EC 141/2026)

Atualização do módulo CLT para o fim da escala 6x1, implementada em
15/12/2026 (branch `fix/clt-escala-5x2-42h`, sem merge/deploy até o
ok do Tony).

## A regra

| Vigência | Teto semanal | Folgas | Divisor salário-hora |
| --- | --- | --- | --- |
| até 15/12/2026 | 44h | 1 | 220 |
| 16/12/2026 a 15/12/2027 | 42h | 2 | 210 |
| a partir de 16/12/2027 | 40h | 2 | 200 |

Sem redução de salário: o salário mensal não muda; a hora passa a
valer mais porque o divisor cai. Exemplo (salário R$ 2.000): hora
normal R$ 9,09 → R$ 9,52 → R$ 10,00; hora extra 50% R$ 13,64 →
R$ 14,29 → R$ 15,00.

## Como o cálculo trata

- **Vigência por data, não por competência:** cada hora extra do
  ponto é valorizada pelo divisor do dia em que aconteceu. Dez/2026
  (e dez/2027) são meses mistos: extra até dia 15 pela regra antiga,
  de 16 em diante pela nova. A etapa de 40h já está preparada na
  tabela de regimes e vira sozinha em 16/12/2027, sem novo deploy.
- **Jornada cadastrada menor que o teto** é respeitada (ex.: 40h em
  2027 → divisor 200). **Maior que o teto** não barateia a hora: o
  divisor usa o teto, o fechamento retorna `jornadaAcimaDoTeto` e a
  UI avisa no cadastro e no detalhe do fechamento, sem bloquear.
- **Sem jornada cadastrada**, assume o teto vigente da competência.
- **Falta** segue salário/30 e **provisões** (férias+1/3, 13º) não
  mudam: são frações do salário mensal, que não foi reduzido. As 2
  folgas semanais também não alteram o mensal do mensalista (DSR já
  embutido no salário do mês).

## Premissas para o Tony validar

1. **Distribuição 5×8h24 (liminar do STF, ADIs 8041/8042):** sem
   acordo/convenção coletiva até 15/12/2026, as 42h podem ser 5 dias
   de até 8h24 e os 24 min além da 8ª hora não são hora extra, até
   15/12/2027. Como a hora extra (`hextra`) é lançada manualmente no
   ponto, o sistema não gera extra sozinho: a premissa é que quem
   lança não registra esses 24 min como extra. Jornada cadastrada
   de 42h é tratada como válida. Se a empresa tiver acordo coletivo
   com outra distribuição, cadastra-se a jornada semanal combinada
   (respeitado o teto).
2. **Média do mês:** a jornada é aferida pela média mensal nas
   fontes consultadas. O fechamento não recalcula média de jornada
   a partir do ponto (o ponto registra presença/extra, não jornada
   diária completa); ele só valoriza a extra lançada. Banco de horas
   idem: saldo anterior a 16/12/2026 segue o acordo original e não é
   recalculado aqui — o sistema não tem banco de horas próprio.
3. **Extra em folga/domingo:** segue a regra existente (100% no
   domingo, 50% nos demais dias, feriado de dia útil a 50% por não
   haver calendário). Com 2 folgas, trabalho na segunda folga que
   não seja domingo continua entrando a 50% se lançado como extra —
   revisar se a convenção da categoria manda 100% em qualquer folga.
