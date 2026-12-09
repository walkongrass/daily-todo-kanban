# Custom Priority Labels Implementation Plan

> **For agentic workers:** This plan records the implemented delta. Steps are checked; tests were run with `./node_modules/.bin/vitest` because the pnpm on PATH is v9 and cannot read the pnpm 11 workspace config.

**Goal:** Let users rename the three fixed priority levels (P0/P1/P2) without changing the data model, ordering, filtering or colors.

**Architecture:** Persist three optional label strings in settings; all display sites read them from `settingsStore` through `formatPriorityLabel`, falling back to the localized `priority0/1/2` messages (or a compact `P{n}` badge in the timeline).

**Tech Stack:** Svelte 5 runes, TypeScript strict, Vitest + @testing-library/svelte.

**Spec:** `docs/superpowers/specs/2026-12-09-custom-priority-labels-design.md`

## Global Constraints

- `custom-todo-priority` stays `"0" | "1" | "2"`; no data migration.
- Empty label = localized default; labels are trimmed and capped at 20 characters.
- New UI strings exist in both locale files.
- No commits (user has not requested them).

---

### Task 1: Settings model and normalization

**Files:** `src/model/settings.ts`, `tests/model/settings.test.ts`

- [x] Add `PriorityLabels` and `Settings.priorityLabels`, defaulting to empty strings.
- [x] Normalize persisted labels: accept strings only, trim, cap at 20, ignore unknown keys.
- [x] Keep old `settings.json` files valid by defaulting missing labels.
- [x] Tests: defaults, trimming/invalid values, cap/unknown keys, full-object round trip.

### Task 2: Display helper

**Files:** `src/i18n.ts`, `tests/i18n.test.ts`

- [x] Add `formatPriorityLabel(priority, custom, fallback?)` with custom-first and localized/compact fallbacks.
- [x] Tests: custom value wins, whitespace falls back, missing message uses `P{n}`.

### Task 3: Display sites

**Files:** `TaskCard.svelte`, `TaskDetail.svelte`, `CreateTaskDialog.svelte`, `KanbanBoard.svelte`, `Strip.svelte`, `TimelineView.svelte`, `TimelineDayPopover.svelte` and their tests.

- [x] Task cards, detail dropdown, create dialog and board filter show custom labels.
- [x] Cross-day strip shows custom labels.
- [x] Timeline day cards and the day popover show custom labels, keeping compact `P{n}` when unset.
- [x] Tests: one custom-label test per component; all default-label tests still pass.

### Task 4: Settings panel

**Files:** `src/index.ts`, `i18n/zh_CN.json`, `i18n/en_US.json`

- [x] Add three label inputs under "优先级名称"; placeholders show the localized defaults.
- [x] Default-priority dropdown uses the custom labels.
- [x] Save through `normalizeSettings` so labels are trimmed/capped.
- [x] Add both locale keys; `tests/i18n.test.ts` parity check covers them.

### Task 5: Verification

- [x] Full suite: `./node_modules/.bin/vitest run` → 615 passed.
- [x] `./node_modules/.bin/tsc --noEmit` and `svelte-check` → 0 errors, 0 warnings.
- [x] Production build and deploy to the running SiYuan workspace for real-machine verification.
