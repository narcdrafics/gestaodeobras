# Funil do trial no GA4 — eventos e exploração

Eventos disparados pelo site via `obrTrack` (dataLayer/GTM), sempre após o
aceite no banner de cookies:

| Ordem | Evento | Quando dispara |
|---|---|---|
| 1 | `sign_up` | Cadastro criado (e-mail ou Google) — já existia |
| 2 | `first_project_created` | Primeira obra cadastrada — já existia |
| 3 | `first_worker_registered` | Primeiro trabalhador cadastrado |
| 4 | `first_presence_registered` | Primeira presença lançada |
| 5 | `first_financial_entry` | Primeiro lançamento no Financeiro |
| 6 | `whatsapp_bot_linked` | Primeiro número vinculado ao bot |
| 7 | `purchase` | Assinatura paga — já existia |

Os degraus 3–6 disparam **uma única vez por tenant** (marca em
localStorage) e carregam os parâmetros `plano_pretendido` e
`dias_desde_cadastro` (derivado do fim do trial de 30 dias). Tenant que já
tinha registros antes da instrumentação não gera evento retroativo.

## Montar a exploração no GA4 (manual, ~10 min, depois do deploy)

1. GA4 → **Explorar** → **Exploração de funil**.
2. Etapas, nesta ordem: `sign_up` → `first_project_created` →
   `first_worker_registered` → `first_presence_registered` →
   `first_financial_entry` → `purchase`. (`whatsapp_bot_linked` fica fora
   do funil principal: é degrau lateral, acompanhar como evento solto.)
3. Funil **aberto** (a pessoa pode entrar no meio) e janela de conversão
   de 30 dias, que é a duração do trial.
4. Dimensões para quebrar a leitura: `plano_pretendido` e
   `dias_desde_cadastro` — registrar como dimensões personalizadas
   (Admin → Definições personalizadas) se ainda não existirem.
5. Salvar como "Funil do trial" e ler semanalmente junto do relatório do
   Ads: onde a queda entre degraus é maior é onde o trial está morrendo.

## Leitura esperada

- Queda grande entre `sign_up` e `first_project_created`: cadastro não
  vira uso (onboarding/primeira tela).
- Entre obra e trabalhador/presença: a pessoa não chegou no valor central
  (folha de diária) — candidata a ajuda guiada.
- `dias_desde_cadastro` alto nos degraus finais: trial longo sem ativação;
  reforça lembrete de fim de trial (decisão de janeiro, fora desta branch).
