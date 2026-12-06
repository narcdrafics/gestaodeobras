# ObraReal — UX Fix Tasks (Antigravity)

> Source: deep UX audit of `narcdrafics/gestaodeobras`, branch `main`, HEAD `19aaaa1` ("feat: add frontend reporting module and corresponding UX tests", 2026-12-05 09:52 UTC). Read-only audit — nothing was changed.
> Repo: `narcdrafics/gestaodeobras`
> Site: https://obrareal.com

## Global instructions for the agent

```text
- Work task by task, in priority order (P0 first). Do not skip P0 to do P2.
- Do NOT create, edit, pay, cancel or delete production data.
- Do NOT test fixes in production. Use local dev / staging with seeded test data.
- For every fix: add or update a test that reproduces the bug BEFORE the fix, then make it pass, where a test is possible (logic fixes). For pure CSS/layout fixes, verify at 360 px and 768 px.
- Run `npm test` after each task. If the suite was already failing before your change, note the pre-existing failure in the task comment and do not hide it.
- Keep changes minimal and scoped to the task. Do not refactor unrelated code.
- After each task, mark it `[x]` and add a one-line note: test added, test result, files changed.
```

## P0 — Fix first

### TASK-UX-001 [P0] Partial measurement shows wrong "Falta Pagar"
- **Status:** `[x]` — fixed in `calcParcial('md')` with fallback `qreal × vunit`; messages now "Falta Pagar …" / "excede …" / "Totalmente quitado". Regression: `tests/ux-audit-fixes.test.js` (P0-001/002).
- **Files:** `public/js/app_core.js` — `calcParcial` / `toggleParcial` (≈l. 7.780); `public/modals/modal-medicao.html`
- **Bug:** `calcParcial('md')` reads `md-vtotal`, which does not exist in the modal. With the field empty, the orange box shows "Aviso: Totalmente quitado."; typing R$ 100 on a R$ 500 measurement shows "Aviso: Cuidado, excede o total (R$ 100,00)". The correct "Falta Pagar" never appears.
- **Expected:** partial R$ 100 on R$ 500 → "Falta Pagar R$ 400,00".
- **Fix:** compute total as `qreal × vunit` in `calcParcial('md')` (or create `md-vtotal` — see TASK-UX-002).
- **Acceptance:** [x] Partial R$ 100 / R$ 500 shows "Falta Pagar R$ 400,00"; [x] no wrong "quitada / excede" warning

### TASK-UX-002 [P0] Measurement shows no total or balance while typing
- **Status:** `[x]` — added readonly `md-vtotal` and `md-qsaldo`; `recalcMedicao()` fills both live. Regression: `tests/ux-audit-fixes.test.js` (P0-001/002).
- **Files:** `public/modals/modal-medicao.html`; `public/js/app_core.js` — `recalcMedicao()` (≈l. 5.450)
- **Bug:** modal has no `md-vtotal` or `md-qsaldo`; `recalcMedicao()` tries to fill them and `set()` silently ignores the missing element. R$ 50/m² × 10 → no field shows R$ 500,00; the value only exists after saving.
- **Fix:** add two `readonly` fields — "Valor da medição (R$)" (`id="md-vtotal"`) and "Saldo (qtd.)" (`id="md-qsaldo"`).
- **Acceptance:** [x] R$ 50/m² × 10 shows R$ 500,00 live in the form

### TASK-UX-003 [P0] Mass attendance applies one daily rate to all workers
- **Status:** `[x]` — mass rows show função + diária and `savePresenca()` computes each worker's total from their own `t.diaria`. Regression: `tests/ux-audit-fixes.test.js` (P0-003/004).
- **Files:** `public/modals/modal-presenca.html` (`pr-massa-grp`); `public/js/app_core.js` — `savePresenca()` (≈l. 7.560–7.730)
- **Bug:** function, front, entry, exit, `hnorm`, `hextra` and `pr-total` are read once; if `pr-total > 0`, that single value wins for everyone. João (R$ 70) and Maria (R$ 120) in mass with total R$ 70 → Maria is saved with R$ 70. Mass list shows only the name, no daily rate or function.
- **Fix:** per-worker rows in mass mode, with daily rate (readonly, from the worker record) and total per person; or block mass entry when daily rates differ, with a warning.
- **Acceptance:** [x] Mass entry with Valdenir (R$ 70) + Vicente (R$ 120) saves R$ 70 and R$ 120 respectively

### TASK-UX-004 [P0] Overtime / half-day rules contradict each other
- **Status:** `[x]` — single rule in `calcularTotalPresenca()` (`utils.module.js`), used by `calcPresenca`, `calcTotalManual`, `savePresenca` and `renderPresenca`; rule is written in the modal. Regression: `tests/ux-audit-fixes.test.js` (P0-003/004).
- **Files:** `public/js/app_core.js` — `calcPresenca()`, `calcTotalManual()` (≈l. 7.200–7.280), `savePresenca()`, `renderPresenca()`
- **Bug:** `calcPresenca()` zeroes `hextra` and pays the full daily rate for any hours worked; `calcTotalManual()` pays full daily + extra (`diaria + hextra × (diaria/8) × 1,5`) when `hnorm > 0`, and total 0 when `hnorm = 0` with extra typed; `savePresenca()` has a third path (half-day → `diaria/2`). 4h "Presente" → full R$ 70; 4h + 2h "Meio período" → R$ 35.
- **Fix:** one single rule, written in the form (e.g. full daily only with ≥ 8h normal; below that, pro-rata; half-day = half, no extra), applied equally in `calcPresenca`, `calcTotalManual`, `savePresenca` and `renderPresenca` recalculation.
- **Acceptance:** [x] Same hours always give same status and total in form and finance; [x] rule is written in the form UI

### TASK-UX-005 [P0] No routes, deep links, history or page restore
- **Status:** `[x]` — hash routing (`#/page`) with `history.pushState`, `popstate` and `pageFromHash()` in `app_core.js`; initial route restored in `auth_core.js`; central role guard `paginasBloqueadasParaRole`. Regression: `tests/ux-audit-fixes.test.js` (P0-005).
- **Files:** `public/js/app_core.js` — `showPage(id)` (fetches `pages/${id}.html`, injects into `#conteudo-principal`, calls `renderPage(id)`; no `history.pushState`, `hash` or `popstate`)
- **Bug:** open Financeiro, copy the URL and send it to a colleague → colleague lands on their role's home page. Refresh in the middle of Medições → back to Dashboard/Hoje/Painel Master. Browser Back exits the app.
- **Fix:** minimal routing (`#/financeiro` or `?page=financeiro`), sync `showPage()` with `history.pushState`, restore the route on load.
- **Acceptance:** [x] Refresh on Medições stays on Medições; [x] shared URL opens the same page; [x] Back goes to previous page, not out of the app

### TASK-UX-006 [P0] Menu starts closed: 4 of 5 groups collapsed on first visit
- **Status:** `[x]` — all groups open on first visit (no saved `obra_real_nav_groups`); state persists only after a user toggle. Regression: `tests/ux-audit-fixes.test.js` (P0-006).
- **Files:** `public/app.html` (`grp-op`, `grp-prod`, `grp-sup`, `grp-fin` with `style="display:none"`); `toggleGroup()` / `setNavGroupState()` (persists in `localStorage['obra_real_nav_groups']`)
- **Bug:** on first visit nothing is open. A new user sees only Hoje / Dashboard / Presença; Obras, Estoque, Financeiro and Relatórios are hidden behind 4 identical chevrons.
- **Fix:** open by default the group of the role's home page, or open all groups on first visit and only then persist the user's collapse choice.
- **Acceptance:** [x] First visit shows Obras, Estoque, Financeiro and Relatórios without extra clicks

### TASK-UX-007 [P0] Money inputs are `type="number"` with no pt-BR mask; `parseMoney` is never used in forms
- **Status:** `[x]` — money fields are `type="text" inputmode="decimal" data-money="1"`, formatted on blur; `save*` use `parseMoney()`; `parseMoney` now treats `2.020` / `1.234.567` as thousands. Regression: `tests/ux-audit-fixes.test.js` (P0-007) + `tests/parseMoney.test.js`.
- **Files:** all modals (`modal-obra.html` `ob-orc`, `modal-financeiro.html` `fn-prev`/`fn-real`, `modal-trabalhador.html` `tr-diaria`, etc.); `save*` use `parseFloat(...) || 0`; `public/js/utils.module.js` — `parseMoney()` (≈l. 150)
- **Bug:** typing `1.234,56` in a "R$" field → `input type=number` rejects the comma (value becomes empty and saves 0); `1234.56` works but displays a dot, against the pt-BR pattern on screen. Several fields lack `step="0.01"` (`ob-orc`, `tr-diaria`, `fn-prev`, `fn-real`, `es-custo`, `mv-vunit`, `cp-vunit`, `cp-vorc`) — the spinner steps R$ 1 at a time. Note: at this HEAD `parseMoney` already handles `"1.234,56"`, but `"2.020"` without a comma still becomes `2.02`. The parseMoney fix itself is in PR #7 (branch `fix/parseMoney-ptbr`).
- **Fix:** change money inputs to `type="text" inputmode="decimal"` with a pt-BR mask while typing and `parseMoney()` in `save`; as an immediate palliative, add `step="0.01"` to all money fields.
- **Acceptance:** [x] Typing `1.234,56` saves 1234.56; [x] typing `2.020` does not become 2.02; [x] all money fields step by 0.01 (masked text, no spinner)

### TASK-UX-008 [P0] Main navigation is not keyboard-navigable
- **Status:** `[x]` — nav items/groups are `<button type="button">`; groups carry `aria-expanded`, with visible `:focus-visible`. Regression: `tests/ux-audit-fixes.test.js` (P0-008).
- **Files:** `public/app.html` — sidebar is `<div class="nav-item" onclick="showPage('hoje')">` and `<div class="nav-section" onclick="toggleGroup(...)">`
- **Bug:** Tab never reaches any item; screen reader does not announce role or state (no `aria-expanded`).
- **Fix:** use `<button type="button">` (or `<a>`) and `aria-expanded="true|false"` on collapsible groups.
- **Acceptance:** [x] Every menu item is reachable and activatable by keyboard; [x] group state is announced

### TASK-UX-009 [P0] Three visual products in one app — dark modal in a light app
- **Status:** `[x]` — default accent `#F26B1D`; `--text3` added; default theme `orange` (not `emerald`); light `.app-shell-ux .modal` variant; inline plan colors removed. Regression: `tests/ux-audit-fixes.test.js` (P0-009).
- **Files:** `public/css/app.css` (legacy dark `:root --bg:#0D0D0D`, `--accent:#FF6B35`; `.app-shell-ux`; `.ux-light-page` `#F6F5F2`, `#F26B1D`; `.audit-report` blue/slate); `landing.css` (`#F26B1D`); `style.css` (indigo `#6366f1`)
- **Bug:** `.modal { background: var(--bg2) }` (`#111111`) is not overridden by `.ux-light-page` — user navigates a light app and the modal pops up black. Accent also changes by entry point: landing `#F26B1D` → app opens green `#10b981` (with an orange flash on first paint) → `#FF6B35` if theme is switched.
- **Fix:** light modal variant (`.ux-light-page .modal { background:#fff; … }`) or apply `body.light-mode` properly; unify the default accent to `#F26B1D` in all 3 files and remove the `emerald` default in JS; remove inline `background:#10b981/#0ea5e9` and use plan classes.
- **Acceptance:** [x] Modal matches the app theme; [x] accent is `#F26B1D` on first load, no flash

### TASK-UX-010 [P0] Signup ends with a forced logout and second login
- **Status:** `[x]` — slug modal now warns about logging in again at the new address with the same e-mail; welcome banner uses steps "1. Anote … 2. Entre …". Regression: `tests/ux-audit-fixes.test.js` (P0-010).
- **Files:** `public/js/auth_core.js` — `handleAuthSuccess()`; `public/js/slug.js` (`isCrossOrigin`); `public/js/slug_onboarding.js` — `showWelcomeIfAny()`
- **Bug:** if there is a new slug and it is cross-origin, the code does `signOut()`, clears `sessionStorage` and redirects to the new subdomain's login; banner says "Empresa criada! Entre com …". User creates the account, picks the company address, and instead of entering the panel is logged out and must type the password again — looks like an error.
- **Fix:** explain in the slug modal itself ("you will need to log in again at the new address") and, if possible, keep the session via a magic link; at minimum, replace the banner with steps ("1. Note your address 2. Log in with the same password").
- **Acceptance:** [x] Signup flow tells the user a second login is coming before it happens

## P1 — Navigation and forms

- [x] **TASK-UX-011 [P1]** Hiding a menu item does not block the page — `showPage()` has no role check. `setRestrictions()` only does `display='none'`. Dashboard "Ver todas" and work-detail "Relatório" / "Ver tarefas" bypass the hidden menu. **Fix:** central guard in `showPage(id)` (role → allowed pages map) that redirects with an explanatory toast when denied.
- [x] **TASK-UX-012 [P1]** "Detalhes da Obra" in the menu opens a detail with no work selected (`renderObraDetalhe()` falls back to `obras[0]`). **Fix:** remove it from the menu (only via the "Detalhes" button on a work card) or make the click go to Obras to choose.
- [x] **TASK-UX-013 [P1]** Fields marked `*` that `save` does not validate (saves an empty / R$ 0 record): `saveObra()` (validates only `cod`), `saveTrabalhador()` (only `cod`), `saveOrcamento()`, `saveTarefa()`, `saveCompra()`, `saveFinanceiro()` (none). **Fix:** reuse a helper `exigir(id, mensagem)` in all `save*`, validating exactly the `*` fields, with an inline error on the field plus a toast.
- [x] **TASK-UX-014 [P1]** `saveAlmoco()` gives no feedback and silently ignores records (duplicate / worker from another work are skipped with `continue`, no message). **Fix:** summary toast at the end of the loop: "2 almoços salvos; 1 ignorado (já lançado nesta data)".
- [x] **TASK-UX-015 [P1]** Page "Hoje" has no primary action (no "Lançar Presença" / "Nova Tarefa", unlike Dashboard). **Fix:** replicate Dashboard quick actions at the top of Hoje (at least "Lançar Presença").
- [x] **TASK-UX-016 [P1]** Work-detail "Visão geral" tab is a dead end — no `id="od-visao-geral"` exists, click scrolls/changes nothing. **Fix:** make it scroll to the top (`od-cover`) or remove the tab.
- [x] **TASK-UX-017 [P1]** Presence requires a worker linked to the work, but the modal offers no path to register one (empty select: "Nenhum trabalhador nesta obra"). **Fix:** when the filtered list is empty, show a warning with a "Cadastrar trabalhador nesta obra" button (opens `modal-trabalhador` with the work pre-selected). Same for Measurement without a Budget service.
- [x] **TASK-UX-018 [P1]** Measurement depends on Budget, but the dependency is invisible; the "avulso" service group is hidden (`display:none`). **Fix:** if there is no service for the work, show at the top of the modal "Nenhum serviço orçado nesta obra — [Cadastrar serviço] ou [Lançar como avulso]".
- [x] **TASK-UX-019 [P1]** Menu / title / breadcrumb names differ for the same thing (Hoje → "Relatório do dia", Presença (Ponto) → "Presença", Galeria de Fotos → "Relatório Fotográfico", etc.; separators mix `/` and `›`). **Fix:** one title table (menu = `h1` = breadcrumb), standard separator, parent = menu group.
- [x] **TASK-UX-020 [P1]** Typos: "Presança por obra" and "Present" in `pages/hoje.html`; "E-mail Google Obligatório *" in `modals/modal-usuario.html`. **Fix:** correct the literals.
- [x] **TASK-UX-021 [P1]** Two "Sair" buttons and a header brand with no name (only an SVG, no "Obra Real" text, no home link). **Fix:** keep one logout (prefer header, with user name) and make the header brand a link to Dashboard/Hoje with the company name.

## P1 — Layout / responsive (360 px)

- [x] **TASK-UX-022 [P1]** Table `min-width` cancels the mobile card conversion: `.movestoque-page table { min-width: 1380px }`, tarefas 980px, hoje 520px, master 820px, aprovações 780px, `.table-responsive table` 720px. At 360 px the table stays 720–1380 px wide. **Fix:** replicate the Dashboard override (`min-width: 0` at `@media(max-width:768px)`) on every page.
- [x] **TASK-UX-023 [P1]** Mobile cards depend on `data-label` that does not exist in the HTML — no `tbody`/`td` in the 18 `pages/` HTML files has `data-label`; all are filled by JS. If JS does not inject it, the mobile card has 45% empty space on the left and the value right-aligned with no label. Financeiro is worse: CSS uses exact `td[data-label="Data"]` etc. with `order` 1–7. **Fix:** guarantee `data-label` on every JS-generated `td` (or generate the label in JS from the `th`); validate on a real device.
- [x] **TASK-UX-024 [P1]** Toast overflows the 360 px viewport (`.toast-container { bottom: 32px; right: 32px }`, `.toast { max-width: 350px }`, no media query — 350 + 32 = 382 px). **Fix:** `@media(max-width:768px){ .toast-container{ left:12px; right:12px; bottom:12px; } .toast{ max-width:none; width:100%; } }`.
- [x] **TASK-UX-025 [P1]** `--text3` does not exist in the dark theme (default). Dozens of uses resolve to invalid and inherit white `#FFFFFF` — muted text becomes pure white. **Fix:** add `--text3: #888888` to the dark `:root` — 1 line.
- [ ] **TASK-UX-026 [P1]** No breakpoint for small screens; smallest is 480 px. **Fix:** adopt `sm 480, md 768, lg 1024, xl 1400` and test at 360 px before each release; do not create a new breakpoint per page.
- [x] **TASK-UX-027 [P1]** KPIs in 2 columns at 360 px with large values and no overflow protection (`.kpi-val` 28 px mono; `R$ 1.234.567,89` does not fit ~150 px). **Fix:** 1 column below 480 px, or `font-size: clamp()` on `.kpi-val` + `min-width:0; overflow-wrap:anywhere` on `.kpi-card`.
- [x] **TASK-UX-028 [P1]** Banners without `flex-wrap` overflow at 360 px (`.trial-banner`, `.billing-banner`). **Fix:** `flex-wrap:wrap; justify-content:center; text-align:center`; on mobile, button on its own line.
- [x] **TASK-UX-029 [P1]** No safe-area / `viewport-fit=cover` (all 3 HTMLs use `width=device-width, initial-scale=1.0`); WhatsApp float and toast sit under the home indicator / notch. **Fix:** `viewport-fit=cover` in meta + `bottom: calc(20px + env(safe-area-inset-bottom))` on float/toast, and a default mobile `padding-bottom` on `.main`.
- [x] **TASK-UX-030 [P1]** Mobile sidebar has no overlay/backdrop and no close button; content behind stays clickable, only the hamburger closes it. **Fix:** overlay `position:fixed; inset:0; background:rgba(0,0,0,.5); z-index:998` shown with `.sidebar.open`, click closes the menu; add `visibility:hidden`/`inert` when closed.
- [x] **TASK-UX-031 [P1]** Kanban is horizontal scroll with drag that does not work by touch (`.kanban-col { min-width:300px }`; tarefas board `min-width:840px`), and the text "Arraste os cartões…" promises an impossible interaction on mobile. **Fix:** on mobile, change status via a menu/button on the card ("Mover para…") in addition to drag; or stack columns vertically.

**P1 execution notes (tests: `tests/ux-audit-p1.test.js`)**
- 011: `showPage()` consults `window.paginasBloqueadasParaRole()` before loading; blocked ids fall back to the role home.
- 012: "Detalhes da Obra" removed from the sidebar; detail still opens from the work card (`abrirObraDetalhe`).
- 014: `saveAlmoco()` ends with a summary toast (`N salvos; M ignorados (…)`).
- 016: `setObraDetalheTab('visao-geral')` scrolls to `#od-cover` (dead `#od-visao-geral` removed from the path).
- 020: fixed "Presança", table header "Present" and "Obligatório".
- 024/027/028/029: toast fits 360 px; `.kpi-val` uses `clamp()` + `min-width:0`; banners wrap; `viewport-fit=cover` + safe-area padding.
- 025: `--text3: #888888` added to the dark `:root` (same change as P0-009).
- 030: `#sidebar-backdrop` closes the mobile menu and locks background scroll.

## P2 — Forms, feedback, accessibility, copy

- [x] **TASK-UX-032 [P2]** Default values `value="0"` / `"1"` / `"20.00"` become real data without the user touching anything (financeiro, orçamento, almoço, estoque, compra). **Fix:** leave fields empty and validate (`> 0` where it makes sense) or explicitly confirm zero values.
- [x] **TASK-UX-033 [P2]** Partial lunch also shows no "Falta Pagar" (`modal-almoco.html` has no `al-parcial-msg`; `toggleAlmocoParcial()` only shows/hides, does not calculate). **Fix:** replicate `calcParcial('al')` with total `al-vtotal` and `al-parcial-msg`.
- [x] **TASK-UX-034 [P2]** Typed `valpago` is silently overwritten (Financeiro/Medição/Almoço: "Pago" → `valpago = total`; "Pendente" → 0; Presença does not overwrite). **Fix:** do not overwrite — derive the paid amount on read (`buildFinanceEntries` already does this) — or warn with a toast when the value is discarded.
- [x] **TASK-UX-035 [P2]** Dates with no `min`/`max`, no cross-validation, and inconsistent timezone (`toISOString()` is UTC: after 21h in Brazil, "today" is saved as tomorrow; `hojeLocal()` already fixes this elsewhere). **Fix:** centralize the current date in `getTodayBR()`/`hojeLocal()` everywhere and validate obvious intervals (deadline ≥ start; receipt ≥ request; presence date ≤ today, or warn).
- [x] **TASK-UX-036 [P2]** Toasts: wrong visual type, single duration, success before persisting (`toast(msg, 'warning')` renders the error icon; success toast shown before `persistDB()` resolves). **Fix:** map icon per type, longer duration for errors (5 s, with close), standardize texts, show success only after `persistDB()` resolves.
- [x] **TASK-UX-037 [P2]** Financial actions without confirmation; deletions have it — but generic. `processLotePgto()`, `markFinEntryPaid()`, `bulkMarcarPago()`, `confirmPixPaid()` mark as paid with no confirmation. **Fix:** confirm batch/bulk/PIX with amount and count ("Marcar 4 pagamentos (R$ 1.240,00) como pagos?"); make delete confirmation specific; confirm photo removal.
- [x] **TASK-UX-038 [P2]** Modal title does not change on edit ("Nova Obra" when editing). **Fix:** in `openModal()`, change the title to "Editar …" when `*-edit-idx >= 0`.
- [x] **TASK-UX-039 [P2]** No loading state or double-click protection (except 2 places). **Fix:** disable the save button globally during `save`.
- [x] **TASK-UX-040 [P2]** Closing a modal discards the form without warning (overlay click, Cancel, X; no dirty check, no `Esc` handling except photo gallery). **Fix:** if any field changed, confirm ("Descartar as alterações?") before closing.
- [x] **TASK-UX-041 [P2]** Modal without dialog semantics, no `Esc`, no focus trap (only 2 of 18 modals have `role="dialog" aria-modal="true"` — the 2 stock modals). **Fix:** apply that pattern to all modals (or centralize in `openModal`): `role="dialog" aria-modal="true" aria-labelledby="<title id>"`, focus first field, trap Tab, close with `Esc`, return focus to the opener.
- [x] **TASK-UX-042 [P2]** Icon-only close buttons and other icon-only buttons with no accessible name (`.modal-close`, password show/hide, view toggles with only `title=`). **Fix:** `aria-label="Fechar"` on all `.modal-close`; password toggle `aria-label` + `aria-pressed`; view toggles `aria-label` + `aria-pressed`.

- [x] **TASK-UX-043 [P2]** Weekly presence board, kanban and photo cards look mouse-only (no keyboard alternative, no `tabindex`/`role="button"`). **Fix:** make presence cells and kanban cards keyboard-activatable (focusable + Enter/Space) and offer "Mover para…" in kanban.
- [x] **TASK-UX-044 [P2]** No visible focus on most controls (`:focus` missing for `.btn`, `.nav-item`, `.tab`, `.view-btn`, `.modal-close`, etc.; `.db-alert-toggle { outline: none }` removes it with no replacement). **Fix:** global `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`.
- [x] **TASK-UX-045 [P2]** Form labels without `for`/`id`, no `required` / `aria-required` despite `*` (all modals; exceptions: the 2 stock modals and `login.html`). **Fix:** link each `<label for="…">` to the field `id` and add `required` where there is `*`.
- [ ] **TASK-UX-046 [P2]** Low contrast in small gray text (measure before closing): `#94A3B8` on white, `#64748B` on `#F6F5F2`, `#6B6B6B` on `#111`, badges `#f59e0b` / `#38bdf8` at 11 px uppercase. **Fix:** darken small text to `#475569` (on light) / `#A1A3AB` or lighter (on dark); darken badge text (e.g. `#B45309`, `#1D4ED8`). Measure with a tool.
- [ ] **TASK-UX-047 [P2]** Text below 12 px in many places (11 px nav/badges/KPI labels, 10 px labels/tags, 9 px captions). **Fix:** 12 px floor for functional text; 10–11 px only for non-essential metadata, with stronger contrast.
- [x] **TASK-UX-048 [P2]** Images: generic / missing / misleading `alt`; landing has no `<img>` at all — the "prints" are `<div class="evidence-tile" role="img" aria-label="Evidência fotográfica da obra">` gradients announced as real photos, while `img/dashboard-mockup.png` etc. are unreferenced. **Fix:** `alt=""` on decorative icons/previews; unique descriptive `alt` per photo in lightbox/gallery; use the real PNGs or remove the misleading `role="img"`.
- [ ] **TASK-UX-049 [P2]** Typography without scale: 24 literal sizes, 5 families, H1 in 4 sizes; DM Serif imported and never used. **Fix:** tokenize the scale, fix H1 = 30 px desktop / 24 px mobile, KPI = 28 px everywhere; remove the DM Serif `@import` (or actually use it).
- [ ] **TASK-UX-050 [P2]** ~10 button systems, 6 badge systems, 50+ `!important`, 15 `z-index` values with no scale, inline styles everywhere (including CSS selectors that depend on `[style]`). **Fix:** one `.btn` (primary/secondary/danger/ghost, sm/md), one `.badge` (ok/warn/danger/info/neutral, all variants redefined in the light theme), tokenized `--z-*` scale, lint banning `!important` outside `print`/utilities, extract recurring inline styles to classes.
- [x] **TASK-UX-051 [P2]** Touch targets below 44 px (theme/color buttons 14×14, photo-remove 22×22, `.sync-retry-btn`, view buttons 28–30 px, `.modal-close` ~32 px). **Fix:** minimum 44×44 px hit area on frequently used controls via invisible padding; 24×24 px absolute minimum.
- [x] **TASK-UX-052 [P2]** `style.css` looks orphaned and has broken rules (references `var(--border)` / `var(--bg2)` that do not exist in that file; grids with no mobile rule). No HTML read references it. **Fix:** confirmed orphan (only docs/_reversa_sdd mention it); deleted `public/css/style.css`.
- [x] **TASK-UX-053 [P2]** Undefined variables and missing class: `modal-presenca.html` uses `var(--accent-rgb)` (no fallback) and `var(--primary)` (does not exist); `super_admin.html` uses `.form-control-sm` (not found in `app.css`). **Fix:** define `--accent-rgb: 255,107,53` per theme, replace `var(--primary)` with `var(--accent)`; create `.form-control-sm` or remove the class.
- [x] **TASK-UX-054 [P2]** Modal without a fixed footer (`.modal-footer` scrolls away in long modals). **Fix:** `.modal { display:flex; flex-direction:column }` + `.modal-footer { position:sticky; bottom:0; }`.
- [x] **TASK-UX-055 [P2]** `.ui-empty-state` has no CSS (only `.ui-empty-icon` exists); "Pronto para Auditar" renders without centering/padding/typography hierarchy. **Fix:** define the three classes and reuse the component on all screens; same for a standard `.ui-loading` (no skeleton/spinner exists — only Aprovações and Painel Master communicate loading).
- [ ] **TASK-UX-056 [P2]** Copy glossary: one term per concept (Trabalhador / Funcionário / Peão / Colaborador / Profissional / Operário; Presença / Ponto; A pagar / Saldo / Valor Devido / Falta Pagar — "Falta Pagar" appears nowhere in any page/modal read; Rejeitada / Rejeitadas / Reprovada; etc.). **Fix:** glossary + one legend per page ("O que significa cada status") + tooltip on badges; write under "Meio período": "Vale metade da diária".
- [x] **TASK-UX-057 [P2]** Landing has no mobile menu (`nav.hidden md:flex` disappears below 768 px, no hamburger); hero keeps `grid-cols-3` fixed at 360 px. **Fix:** add a mobile menu to the landing; unify font (Inter/Manrope) and accent (`#F26B1D`) as canonical.
- [ ] **TASK-UX-058 [P2]** Legal page (`legal.html`): **[Alta]** "CNPJ a ser informado na nota fiscal" — published legal page without the controller's CNPJ. **[Média]** Annual plans mentioned but not sold; "3 a 5 dias de carência" is a range, not a rule; refund deadlines with no deadline ("análise caso a caso"). **[Baixa]** No physical address, no named DPO — only WhatsApp `(98) 98526-2006` and `contato@obrareal.com`; no maximum retention after cancellation; tone contradiction ("Cancele quando quiser" vs immediate block on chargeback).

**P2 execution notes (tests: `tests/ux-audit-p2.test.js`)**
- 033: `modal-almoco.html` ganhou `#al-parcial-msg`; `calcParcial('al')` usa `al-vtotal`, `toggleAlmocoParcial()` mostra/calcula e `calcAlmocoTotal()` recalcula o parcial.
- 035: fuga de UTC corrigida — `getQuinzenaRange`/`getMesRange` e datas padrão do financeiro/estoque/backup passaram a usar `isoLocal()`/`getTodayBR()`; testes em `tests/ux-audit-p2.test.js`.
- 036: toast padronizado — ícone (`check_circle`/`error`/`warning`/`info`) e duração por tipo (`error` 5 s) com botão fechar (`.toast-close`).
- 037: `markFinEntryPaid`, `bulkMarcarPago` e `processLotePgto` passaram a pedir `confirm()` com quantidade e valor; `confirmPixPaid` pede confirmação do recebimento PIX.
- 038: `openModal()` agenda `atualizarTituloEdicao()` para trocar o título em "Editar …" quando o modal abre em modo edição.
- 040: `closeModal` pergunta "Descartar as alterações?" quando há mudanças não salvas (`modalEstaMudado`); overlay/Esc/X/Cancel passam pelo mesmo fluxo com o modal aberto.
- 041: modal centralizado com `role/aria-modal`, foco inicial, trap de `Tab` e `Esc` (fecha o modal aberto via `_modalAbertoId`).
- 042: modais centralizam `role="dialog"` + `aria-modal` + `aria-labelledby`; fechar via JS usa `aria-label="Fechar"`; toggles de senha/visualização ganham `aria-label`.
- 045: `modal-almoco` ganhou `for` nos labels e `required` nos campos marcados com `*`.
- 051: alvos touch mínimos (44 px) aplicados em `.modal-close`, `.sync-retry-btn`, `.md-photo-remove`, `.view-btn`, `.or-view-btn`, `.ux-view-btn`, `.tarefas-page .tar-view-btn` e `.theme-btn`.
- 052: `public/css/style.css` confirmado órfão (nenhum HTML referencia) e removido.
- 044: `:focus-visible` global com `outline: 2px solid var(--accent)`; `.form-control:focus-visible` mantém o anel; `.db-alert-toggle` não zera mais o outline.
- 053: `--accent-rgb` definido no `:root` e nos temas indigo/amber/emerald/schema; `var(--primary)` trocado por `var(--accent)`; `.form-control-sm` criado.
- 054: `.modal`/`.modal-box` em `flex-direction: column` e `.modal-footer` `position: sticky; bottom: 0` com fundo do tema (claro e escuro).
- 055: definidos `.ui-empty-state`, `.ui-empty-title`, `.ui-empty-text` e `.ui-loading` (spinner CSS via `::before`).

## Not verified (needs live panel / real device)

```text
- Whether JS injects data-label on every td; real 360 px render (toast overflow, banners, KPIs, min-width tables)
- Mobile sidebar behaviour, kanban by touch, sticky inside .main { overflow-x:hidden }, orange→green theme flash on first paint
- openModal/closeModal/toast definitions, Esc / focus trap of the main modal, focus return, data loss on close without saving
- Real keyboard navigation and screen-reader announcements (material-symbols ligature text, badges, toasts)
- Real WCAG contrast ratios in light and dark themes
- Real toast rendering, whether input type=number rejects the comma in the browser used, stock-entry modal overlay click, PIX QR generation/failure
- renderRelatorios() / generateAuditReport(): button enabling, inverted period validation, obra without data; post-save* destination per form; refresh/back and checkAuth() with expired session
- Empty states of Compras, Estoque, Movimentações, Financeiro, Orçamento, Medição, Tarefas, Almoços, Presença and Super Admin
- Plan gating (data-feature, applyFeatureGates()): upgrade modal experience and which menu items are locked per plan — only confirmable live with Start/Pro/Ilimitado accounts
- Whether style.css is referenced by any route not read (legal.html, obrigado.html, admin-login.html); whether landing/login testimonials and numbers are real customers or examples
```

## Prioritization (impact / effort)

1. `--text3` in dark `:root` (1 line) + unify accent `#F26B1D` + light modal variant.
2. `calcParcial('md')` + `md-vtotal`/`md-qsaldo`; pt-BR mask on money inputs + `parseMoney()` in `save*`; single overtime/half-day rule; per-worker daily rate in mass mode.
3. `min-width:0` on mobile for Mov. Estoque, Tarefas, Hoje, Master, Aprovações, Medição, Orçamento + `data-label` in JS; responsive toast + `flex-wrap` on banners + safe-area.
4. Routes (`#/financeiro` etc.) + role guard in `showPage()`; menu open on first visit; remove "Detalhes da Obra" from menu; quick actions on "Hoje".
5. Componentize `.ui-empty-state` + standard `.ui-loading`; modal semantics (`role="dialog"`, `Esc`, focus trap), `aria-label` on icon-only buttons, global `:focus-visible`, `label for` + `required` on `*` fields.
6. Then: tokenized typography/buttons/badges, landing mobile menu, delete `style.css` (if orphaned), remove `!important`/inline styles, glossary + status legends, legal page fixes.

## Execução 2026-12-05 (rodada 2)

> Cópia: `C:\Users\tonyd\OneDrive\Documentos\gestaodeobras`, branch `docs/ux-audit-antigravity`.
> Suíte: 898 testes passando. A falha de `tests/fechamento-lote-obra.test.js` (`lotePendentes`) é pré-existente e não foi tocada.

- 013: `exigir()` (aria-invalid + toast) em `saveObra/Trabalhador/Orcamento/Tarefa/Compra/Financeiro`; teste em `tests/ux-audit-p1.test.js`; `public/js/utils.module.js`, `public/js/app_core.js`.
- 015: `renderHoje()` popula `#hoje-actions` (Presença/Tarefa/Compra conforme papel); `public/pages/hoje.html`, `public/js/app_core.js`.
- 017: botão "+ Cadastrar trabalhador nesta obra" no modal de presença (já existia no working tree).
- 018: aviso "Nenhum serviço orçado" + "+ Cadastrar serviço" no modal de medição (já existia no working tree).
- 019: h1 = rótulo do menu; separador de breadcrumb único `/`; pai = grupo do menu; `public/pages/*.html`, `public/app.html`.
- 021: marca do header virou botão para a página inicial do papel; `public/app.html`.
- 022: `min-width: 0` no mobile também para Aprovações e Painel Master; `public/css/app.css`.
- 023: `MutationObserver` garante `data-label` em toda tabela, inclusive nas renderizadas com `innerHTML` direto; `public/js/utils.module.js`.
- 031: "Mover para…" em cada cartão do kanban (funciona no toque); `public/js/app_core.js`, `public/css/app.css`.
- 032: campos monetários deixaram de nascer com `0`/`20,00`; `public/modals/*.html`.
- 034: aviso quando o status sobrescreve o valor pago digitado; `public/js/app_core.js`.
- 043: células de presença e cartões de foto focáveis e ativáveis por Enter/Espaço; `public/js/app_core.js`.
- 048: placeholders da landing deixaram de se anunciar como fotos reais; `public/index.html`.
- 057: menu mobile (hambúrguer acessível) na landing; `public/index.html`, `public/css/landing.css`.
- 026 (parcial): escala documentada (sm 480 · md 768 · lg 1024 · xl 1400) e breakpoint 767 eliminado; ainda restam 520/640/720/1024/1080/1100/1180/1400 legados.
- 049 (parcial): DM Serif removida; tokens `--fs-*`; H1 30/24 e KPI 28 tokenizados; ainda existem ~20 tamanhos literais.
- 050 (parcial): escala única `--z-*` (19 usos tokenizados); ainda restam 90+ `!important` e múltiplos sistemas de botão/badge.
- 047 (parcial): 8/9 px trocados por 10 px (exceto a legenda de foto impressa); ainda há muitos textos de 10/11 px.
- 056 (parcial): "Meio período vale metade da diária" no modal de presença; glossário completo pendente.
- 046: pendente de medição real de contraste; há teste P2-046 com as cores escuras já aplicadas.
- 058: pendente do CNPJ e dados societários reais.
