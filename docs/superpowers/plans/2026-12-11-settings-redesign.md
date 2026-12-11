# Settings Page Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the cramped inline CalDAV account editor with a summary-only settings section and a native SiYuan dialog that manages accounts through a service → credentials → calendars wizard, with DingTalk presets and draft-based save/cancel semantics.

**Architecture:** The settings panel keeps SiYuan `Setting` items (section head + 5 option rows). The accounts dialog is a SiYuan `Dialog` hosting a raw-DOM panel module with a small list/wizard state machine; all edits mutate the deep-cloned settings draft, so only the settings 保存 persists. `Setting.destroyCallback` rebuilds the panel and draft after every close, fixing the v1.5.0 residue bug. No `src/model/calendar/` behavior changes.

**Tech Stack:** Svelte 5 plugin host (settings UI is raw DOM, not Svelte), SiYuan `Setting`/`Dialog` APIs, TypeScript strict, Vitest + jsdom.

**Spec:** `docs/superpowers/specs/2026-12-11-settings-redesign-design.md` (copy of artifact 7MDJ3u2vsyMTKC5tjEmaCA v2; Chinese text in that spec is authoritative for copy).

## Global Constraints

- **`src/model/calendar/` is untouchable**: requests, parsing, recurrence, idempotent writes, scheduling keep byte-for-byte behavior; `CalendarAccount` / `CalendarConfig` persisted fields unchanged (no `provider` field — service is inferred from the URL).
- Only settings UI and account-management interaction change; board, meeting column, meeting detail, action-item flows untouched.
- **Draft semantics**: every open of the settings dialog shows the saved config; all manager edits mutate `Settings.calendar` draft only; `保存` persists (existing `validateCalendarAccounts`), `取消` discards; the `Setting` object is rebuilt from `settingsStore` in `destroyCallback` so a cancelled session never leaks (spec §6, §11-9).
- **Passwords**: stored passwords are never written into the DOM; edit-mode password field is blank with placeholder `留空保持不变`; blank keeps the stored value (including for 测试连接); only typed values persist.
- **i18n**: add every new key to both `i18n/zh_CN.json` and `i18n/en_US.json` (parity is tested); no demo wording (`测试环境`, `演示`).
- Service inference (spec §5.2): host `calendar.dingtalk.com` and path **after stripping trailing `/`** equal to `""` or `/dav`, or matching `^/dav/[^/]+/primary$` → `dingtalk`; everything else (including other paths on the DingTalk host) → `generic` with the user's raw address preserved.
- TDD per task: failing test → run → minimal implementation → green; `pnpm test`, `pnpm check`, `pnpm build` green at every commit; one commit per task.
- **Do not bump `package.json` / `plugin.json` / README versions** — version assignment (A/B: v1.5.0 vs v1.5.1) is the owner's decision and release is a separate task.
- Desktop only; no network requests except user-triggered 测试连接 and the existing sync flows.

## Review Focus

- **No sync yet / plugin restart** (`lastSyncAt === ""`): summary must omit `最近同步` and cards must show no last-sync text — never an empty `最近同步 ` or a crash. Tests in Tasks 4/5.
- **Long names / long usernames / narrow window**: card text truncates with ellipsis, cards wrap, dialog never scrolls horizontally. Styles Task 8, visual check Task 9.
- **DingTalk usernames with special characters** (Chinese, spaces, `%`): generated URL encodes the username segment exactly once; test connection and save use the same URL. Test Task 1.
- **v1.5.0 accounts with no selected calendars** (old data): editing must force a connection test; the wizard must never dead-end at step 3 with nothing to check. Test Task 6.
- **Switching service mid-wizard**: DingTalk → generic must clear server address, username and password (credentials must not be sent to another host); re-picking the same service keeps values; the name is kept. Test Task 5.
- **Unsaved or dirty accounts**: `同步` is disabled (tooltip `保存设置后可用`) for new accounts and for accounts whose draft differs from disk; toggling enable/remove affects the board only after save. Test Task 4.

## File Structure

- Create `src/ui/calendarPresets.ts` — pure helpers: service inference, DingTalk URL, host, connection-unchanged, draft-vs-saved comparisons. No DOM, no siyuan imports.
- Create `src/ui/calendarAccountsDialog.ts` — the manager panel (list + wizard state machine), raw DOM, no siyuan imports (all kernel UI via injected handlers).
- Rewrite `src/ui/calendarSettings.ts` — settings section head (summary + manage button) and the 5 option items.
- Modify `src/index.ts` — add the new `Setting` items, the SiYuan `Dialog` shell, `destroyCallback` rebuild, remove the old inline editor wiring.
- Modify `src/stores/calendarStore.ts` — `accountStatuses` per-account sync result for card statuses.
- Modify `i18n/zh_CN.json`, `i18n/en_US.json` — new keys and updated section description.
- Modify `src/index.scss` — scoped styles for the section, dialog, cards, steps and statuses.
- Tests: create `tests/ui/calendarPresets.test.ts`; create `tests/ui/calendarAccountsDialog.test.ts`; rewrite `tests/ui/calendarSettings.test.ts`; extend `tests/stores/calendarStore.test.ts`.
- Docs: copy spec to `docs/superpowers/specs/2026-12-11-settings-redesign-design.md` and commit this plan with Task 1.

Work in `C:\Users\wunian\projects\daily-todo-kanban` on branch `main` (repo convention: linear commits, tags at release). Run a single file with `pnpm test tests/ui/<file>.test.ts`.

---

### Task 1: Preset and draft helpers (`src/ui/calendarPresets.ts`)

**Files:**
- Create: `src/ui/calendarPresets.ts`
- Create: `tests/ui/calendarPresets.test.ts`
- Add: `docs/superpowers/specs/2026-12-11-settings-redesign-design.md` (artifact v2 content, downloaded to `prep/settings-redesign-spec/SPEC-v2.md` in the agent workspace)
- Add: this plan file (already at `docs/superpowers/plans/2026-12-11-settings-redesign.md`)

**Interfaces:**
- Consumes: `normalizeServerUrl`, `resolveCalendarBaseUrl` from `@/model/calendar/caldav`; `CalendarAccount`, `CalendarConfig`.
- Produces (used by Tasks 4–7):
  - `type CalendarService = "dingtalk" | "generic"`
  - `inferCalendarService(serverUrl: string): CalendarService`
  - `dingTalkUserLevelUrl(username: string): string` (non-empty username only; delegates to `resolveCalendarBaseUrl("https://calendar.dingtalk.com/dav", username)`)
  - `accountHost(serverUrl: string): string`
  - `connectionFieldsUnchanged(account: CalendarAccount, form: { service: CalendarService; serverUrl: string; username: string; password: string }): boolean`
  - `accountMatchesSaved(account: CalendarAccount, saved: CalendarConfig): boolean`
  - `calendarConfigChanged(draft: CalendarConfig, saved: CalendarConfig): boolean`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from "vitest";
import { DEFAULT_CALENDAR_CONFIG } from "@/model/calendar/config";
import type { CalendarAccount } from "@/model/calendar/types";
import {
    accountHost,
    accountMatchesSaved,
    calendarConfigChanged,
    connectionFieldsUnchanged,
    dingTalkUserLevelUrl,
    inferCalendarService
} from "@/ui/calendarPresets";

function account(overrides: Partial<CalendarAccount> = {}): CalendarAccount {
    return {
        id: "a1",
        name: "Work",
        serverUrl: "https://cal.example/dav",
        username: "u",
        password: "secret",
        enabled: true,
        calendars: [],
        ...overrides
    };
}

function config(accounts: CalendarAccount[] = []) {
    return { ...DEFAULT_CALENDAR_CONFIG, accounts };
}

describe("inferCalendarService", () => {
    it("recognizes every stored DingTalk form, including /primary and /primary/", () => {
        for (const url of [
            "calendar.dingtalk.com",
            "https://calendar.dingtalk.com/",
            "https://calendar.dingtalk.com/dav",
            "https://calendar.dingtalk.com/dav/",
            "https://calendar.dingtalk.com/dav/u_1/primary",
            "https://calendar.dingtalk.com/dav/u_1/primary/"
        ]) {
            expect(inferCalendarService(url), url).toBe("dingtalk");
        }
    });

    it("keeps other DingTalk paths and other hosts generic", () => {
        for (const url of [
            "https://calendar.dingtalk.com/dav/u_1/other",
            "https://calendar.dingtalk.com/dav/users/u_1",
            "https://cal.example.com/dav/"
        ]) {
            expect(inferCalendarService(url), url).toBe("generic");
        }
    });
});

describe("dingTalkUserLevelUrl", () => {
    it("encodes the username once and ends with exactly one slash", () => {
        expect(dingTalkUserLevelUrl("u_1")).toBe(
            "https://calendar.dingtalk.com/dav/u_1/primary/"
        );
        expect(dingTalkUserLevelUrl("测试 用户")).toBe(
            "https://calendar.dingtalk.com/dav/%E6%B5%8B%E8%AF%95%20%E7%94%A8%E6%88%B7/primary/"
        );
    });
});

describe("accountHost", () => {
    it("returns the host without scheme or path", () => {
        expect(accountHost("https://nextcloud.example.com/dav/")).toBe("nextcloud.example.com");
        expect(accountHost("cal.example.com")).toBe("cal.example.com");
    });
});
```

Also assert (same file):
- `connectionFieldsUnchanged(account(), { service: "generic", serverUrl: "https://cal.example/dav/", username: "u", password: "" }) === true` (trailing slash equivalence via `normalizeServerUrl`).
- `false` when password is typed, username differs, or server address differs.
- DingTalk: saved `https://calendar.dingtalk.com/dav/u_1/primary/`, form username `u_1`, password `""` → `true`; username `u_2` → `false`; a saved bare `https://calendar.dingtalk.com/dav` with the same username → `false` (generated user-level URL differs, so a test is required).
- `accountMatchesSaved`: identical → `true`; changed `calendars[i].selected` → `false`; unknown id → `false`.
- `calendarConfigChanged`: deep-equal → `false`; account added/removed, any option boolean/select changed → `true`; account order-insensitive by id.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test tests/ui/calendarPresets.test.ts`
Expected: FAIL — module `@/ui/calendarPresets` not found.

- [ ] **Step 3: Implement `src/ui/calendarPresets.ts`**

Implement exactly the signatures above. `inferCalendarService` uses `normalizeServerUrl` + `new URL`; strip trailing `/` from `pathname`; test `hostname === "calendar.dingtalk.com"` and `path === "" || path === "/dav" || /^\/dav\/[^/]+\/primary$/.test(path)`. `dingTalkUserLevelUrl` returns `resolveCalendarBaseUrl("https://calendar.dingtalk.com/dav", username.trim())`. Comparisons use `normalizeServerUrl` on both sides; password comparison is `form.password === ""` for "unchanged". Do not edit `src/model/calendar/`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test tests/ui/calendarPresets.test.ts` → PASS. Then `pnpm check` → 0 errors.

- [ ] **Step 5: Commit**

```bash
git add src/ui/calendarPresets.ts tests/ui/calendarPresets.test.ts docs/superpowers/specs/2026-12-11-settings-redesign-design.md docs/superpowers/plans/2026-12-11-settings-redesign.md
git commit -m "feat(calendar): add preset and draft helpers for settings redesign"
```

---

### Task 2: i18n keys

**Files:**
- Modify: `i18n/zh_CN.json`, `i18n/en_US.json`

**Interfaces:**
- Produces: every key below, used by Tasks 4–7. Values are exact; `{}` placeholders use `tf`.

- [ ] **Step 1: Write the failing test**

Add to `tests/i18n.test.ts` (inside the `locale files` describe):

```ts
it("defines the settings-redesign messages in every locale", () => {
    const zh = loadLocale("zh_CN.json");
    const en = loadLocale("en_US.json");
    expect(zh.settingsCalendarManage).toBe("管理账号");
    expect(en.settingsCalendarManage).toBe("Manage accounts");
    expect(zh.settingsCalendarGroup).toBe("会议日历（CalDAV）");
    expect(en.settingsCalendarGroup).toBe("Meeting calendars (CalDAV)");
    expect(zh.settingsCalendarDingTalkUrlTemplate).toBe(
        "https://calendar.dingtalk.com/dav/<CalDAV用户名>/primary/"
    );
});
```

- [ ] **Step 2: Run it to verify it fails** — `pnpm test tests/i18n.test.ts` → FAIL (missing key).

- [ ] **Step 3: Add the keys to both locales**

Update `settingsCalendarDesc` (both files) and `settingsCalendarGroup` (en plural). Add:

| key | zh_CN | en_US |
| --- | --- | --- |
| settingsCalendarGroup | 会议日历（CalDAV） | Meeting calendars (CalDAV) |
| settingsCalendarDesc | 只读同步会议到对应日期的日记和看板「会议」列；账号密码只保存在本机。 | Read-only sync of meetings into the matching daily notes and the board's “Meetings” column; credentials stay on this machine. |
| settingsCalendarManage | 管理账号 | Manage accounts |
| settingsCalendarAddAccountShort | 添加账号 | Add account |
| settingsCalendarSummaryNone | 未配置 | Not configured |
| settingsCalendarSummaryAccounts | 已配置 {count} 个账号 | {count} account(s) configured |
| settingsCalendarSummaryEnabled | {count} 个启用 | {count} enabled |
| settingsCalendarSummaryFailed | {count} 个同步失败 | {count} failed to sync |
| settingsCalendarSummaryLastSync | 最近同步 {time} | Last synced {time} |
| settingsCalendarAutoSyncDesc | 打开任务看板时顺带拉取会议 | Fetch meetings when the task board opens |
| settingsCalendarIntervalDesc | 看板打开期间的自动同步节奏 | Automatic sync cadence while the board is open |
| settingsCalendarBackfillDesc | 同步今天和过去几天的会议，不写未来日记 | Sync today and the past days; future notes are never written |
| settingsCalendarIncludeAllDayDesc | 默认不显示全天日程 | All-day events are hidden by default |
| settingsCalendarAutoCreateNoteDesc | 当天没有任务、但有会议时也建一篇日记 | Create a daily note on days that only have meetings |
| settingsCalendarAccountsTitle | 日历账号 | Calendar accounts |
| settingsCalendarAddTitle | 添加日历账号 | Add calendar account |
| settingsCalendarEditTitle | 编辑账号 | Edit account |
| settingsCalendarSelectCalendarsTitle | 选择日历 | Select calendars |
| settingsCalendarDialogNote | 其他标准 CalDAV 服务在添加时选「通用 CalDAV」，填服务商提供的地址即可。 | For other standard CalDAV services choose “Generic CalDAV” and enter the address your provider gives you. |
| settingsCalendarDone | 完成 | Done |
| settingsCalendarEmptyTitle | 还没有日历账号 | No calendar accounts yet |
| settingsCalendarEmptyDesc | 添加后，会议会出现在看板的「会议」列，并写进当天日记的「会议」区。支持钉钉日历与任意标准 CalDAV 服务。 | Once added, meetings appear in the board's “Meetings” column and are written into that day's “Meetings” section. DingTalk Calendar and any standard CalDAV service are supported. |
| settingsCalendarAddAccountButton | ＋ 添加日历账号 | ＋ Add calendar account |
| settingsCalendarAddAnother | ＋ 添加账号 | ＋ Add account |
| settingsCalendarUnsavedHint | 修改将在设置页点「保存」后生效 | Changes take effect after you click Save |
| settingsCalendarAccountLastSync | 最近同步 {time} | Last synced {time} |
| settingsCalendarAccountSyncing | 同步中… | Syncing… |
| settingsCalendarAccountDisabled | 已停用 | Disabled |
| settingsCalendarAccountFailed | 同步失败 · {reason} | Sync failed · {reason} |
| settingsCalendarFailureUnauthorized | 凭据失效 | Invalid credentials |
| settingsCalendarFailureNetwork | 网络失败 | Network error |
| settingsCalendarFailureServer | 服务端错误 | Server error |
| settingsCalendarCalendarsSelected | 已选 {count} 个日历 | {count} calendar(s) selected |
| settingsCalendarCalendarsNone | 未选择日历 · 不会同步 | No calendars selected · nothing syncs |
| settingsCalendarSync | 同步 | Sync |
| settingsCalendarSyncSaveFirst | 保存设置后可用 | Available after saving settings |
| settingsCalendarRemoveConfirmMessage | 移除后该账号停止同步，账号密码将被删除；日记里已有的会议记录会保留。 | Once removed the account stops syncing and its credentials are deleted; meeting records already in your notes are kept. |
| settingsCalendarConfirmRemove | 移除 | Remove |
| settingsCalendarChooseService | 选择你的日历服务 | Choose your calendar service |
| settingsCalendarChooseServiceLead | 选择后只会让你填必要的字段；选错了可以回去重选。 | You will only fill the fields that service needs; you can go back and choose again. |
| settingsCalendarServiceDingTalk | 钉钉日历 | DingTalk Calendar |
| settingsCalendarServiceDingTalkDesc | 自动使用用户级地址，只需 CalDAV 用户名和密码 | Uses the user-level address automatically; only a CalDAV username and password are needed |
| settingsCalendarServiceGeneric | 通用 CalDAV | Generic CalDAV |
| settingsCalendarServiceGenericDesc | iCloud、Nextcloud、群晖等标准 CalDAV 服务 | Standard CalDAV services such as iCloud, Nextcloud or Synology |
| settingsCalendarStepService | 选择服务 | Choose service |
| settingsCalendarStepForm | 填写账号 | Enter account |
| settingsCalendarStepCalendars | 选择日历 | Select calendars |
| settingsCalendarFormLeadDingTalk | 钉钉只需要 CalDAV 用户名和密码，服务器地址会自动生成。 | DingTalk only needs the CalDAV username and password; the server address is generated automatically. |
| settingsCalendarFormLeadGeneric | 填写服务商提供的 CalDAV 地址与账号密码。 | Enter the CalDAV address, username and password your provider gave you. |
| settingsCalendarAccountNamePlaceholder | 例如：我的钉钉日历 | e.g. My DingTalk calendar |
| settingsCalendarDingTalkUsername | CalDAV 用户名 | CalDAV username |
| settingsCalendarDingTalkUsernamePlaceholder | u_xxxxxxxx | u_xxxxxxxx |
| settingsCalendarDingTalkUsernameHint | 钉钉「日历设置 → 同步 → 获取 CalDAV 账号」里生成，形如 u_xxx，不是手机号或邮箱。 | Generated under DingTalk Calendar “Settings → Sync → Get CalDAV account”, looks like u_xxx — not a phone number or email. |
| settingsCalendarServerAuto | 服务器地址（自动） | Server address (automatic) |
| settingsCalendarDingTalkAutoUrlHint | 只需在上方填用户名，无需填写服务器地址。 | Only fill in the username above; no server address is needed. |
| settingsCalendarDingTalkUrlTemplate | https://calendar.dingtalk.com/dav/<CalDAV用户名>/primary/ | https://calendar.dingtalk.com/dav/<CalDAV username>/primary/ |
| settingsCalendarDingTalkHelp | 如何获取钉钉 CalDAV 账号？ | How to get a DingTalk CalDAV account |
| settingsCalendarDingTalkHelpStep1 | 打开钉钉日历，进入「设置 → 同步 → 获取 CalDAV 账号」； | Open DingTalk Calendar and go to “Settings → Sync → Get CalDAV account”; |
| settingsCalendarDingTalkHelpStep2 | 复制生成的 u_ 开头用户名和密码（密码只显示一次，请立即填写）； | Copy the generated u_ username and password (the password is shown only once); |
| settingsCalendarDingTalkHelpStep3 | 建议在钉钉里随时重置这组密码，插件只保存在本机。 | You can reset this password in DingTalk at any time; the plugin stores it only locally. |
| settingsCalendarDingTalkHelpNote | 服务器地址会按用户名自动生成，不需要手动拼。 | The server address is generated from the username; no manual assembly needed. |
| settingsCalendarGenericServerHint | 填服务商提供的 CalDAV 访问地址；必须使用 HTTPS（本机调试除外）。 | Enter the CalDAV address your provider gave you; HTTPS is required (except local debugging). |
| settingsCalendarNext | 下一步 | Next |
| settingsCalendarBack | 上一步 | Previous |
| settingsCalendarConnectedCalendars | ✓ 连接成功，发现 {count} 个日历 | ✓ Connection successful, found {count} calendar(s) |
| settingsCalendarUnauthorizedDetail | 凭据无效（HTTP {status}）。请检查用户名和密码；钉钉请使用「获取 CalDAV 账号」生成的密码。 | Invalid credentials (HTTP {status}). Check the username and password; for DingTalk use the password from “Get CalDAV account”. |
| settingsCalendarSelectCalendarsLead | ✓ 连接成功。勾选要显示在看板和日记里的日历；只列出事件日历。 | ✓ Connection successful. Check the calendars to show on the board and in daily notes; only event calendars are listed. |
| settingsCalendarEventsOnly | 仅同步事件 | Events only |
| settingsCalendarSelectAtLeastOne | 请至少选择一个日历 | Select at least one calendar |
| settingsCalendarAccountAdded | 账号已添加，会议将同步到日记 | Account added; meetings will sync into your notes |
| settingsCalendarAccountUpdated | 账号已更新 | Account updated |
| settingsCalendarDefaultDingTalkName | 我的钉钉日历 | My DingTalk calendar |
| settingsCalendarFocusServer | 请填写服务器地址 | Enter the server address |
| settingsCalendarFocusUsername | 请填写账号 | Enter the username |
| settingsCalendarFocusPassword | 请输入密码 | Enter the password |

Keep existing keys that are still referenced (`settingsCalendarServer`, `settingsCalendarUsername`, `settingsCalendarPassword`, `settingsCalendarPasswordKeep`, `settingsCalendarTest`, `settingsCalendarTesting`, `settingsCalendarRemove`, `settingsCalendarCredentialWarning`, `settingsCalendarUnauthorizedStatus`, `settingsCalendarConnectFailed`, `settingsCalendarConnectFailedStatus`, `settingsCalendarConnectFailedNetwork`, `settingsCalendarDingTalkPathHint`, `settingsCalendarServerRequired`, `settingsCalendarServerInvalid`, `settingsCalendarHttpsRequired`, `settingsCalendarPasswordRequired`, `settingsCalendarAutoSync`, `settingsCalendarInterval`, `settingsCalendarBackfill`, `settingsIncludeAllDay`, `settingsAutoCreateDailyNote`, `cancel`). Unused old keys may stay.

- [ ] **Step 4: Run tests to verify they pass** — `pnpm test tests/i18n.test.ts` → PASS.

- [ ] **Step 5: Commit** — `git commit -m "feat(i18n): add settings redesign messages"`

---

### Task 3: Per-account sync status in the view store

**Files:**
- Modify: `src/stores/calendarStore.ts`
- Test: `tests/stores/calendarStore.test.ts`

**Interfaces:**
- Produces: `type AccountSyncStatus = AccountSyncResult["status"]`; `interface CalendarSyncStatus { syncing: boolean; failedAccountIds: string[]; lastSyncAt: string; accountStatuses: Record<string, AccountSyncStatus> }`; `CalendarViewState` gains `accountStatuses` and remains assignable to `CalendarSyncStatus` (used by Tasks 4–7). `EMPTY_CALENDAR_VIEW.accountStatuses = {}`.
- No sync/parse/write behavior changes: `applySyncToStore` keeps every current field and adds the map.

- [ ] **Step 1: Write the failing test** (append to the existing `applySyncToStore` describe)

```ts
it("records each account's sync status for the settings cards", () => {
    const summary = {
        perAccount: [
            { accountId: "a1", status: "ok" as const, events: [] },
            { accountId: "a2", status: "unauthorized" as const, events: [] }
        ],
        created: 0, updated: 0, moved: 0, removed: 0, skipped: 0, pending: []
    };
    applySyncToStore(summary, [], config([account("a1"), account("a2")]));
    expect(get(calendarStore).accountStatuses).toEqual({
        a1: "ok",
        a2: "unauthorized"
    });
    expect(get(calendarStore).failedAccountIds).toEqual(["a2"]);
});
```

- [ ] **Step 2: Run it** — `pnpm test tests/stores/calendarStore.test.ts` → FAIL (`accountStatuses` undefined).

- [ ] **Step 3: Implement** — add `accountStatuses: {}` to `EMPTY_CALENDAR_VIEW`; add `accountStatuses` to `CalendarViewState` and to the object set in `applySyncToStore`, built from `summary.perAccount` (`Object.fromEntries(summary.perAccount.map((a) => [a.accountId, a.status]))`). Export `AccountSyncStatus` and `CalendarSyncStatus` types.

- [ ] **Step 4: Run** — PASS; `pnpm check` → 0 errors.

- [ ] **Step 5: Commit** — `git commit -m "feat(calendar): expose per-account sync status in the view store"`

---

### Task 4: Accounts dialog — list view

**Files:**
- Create: `src/ui/calendarAccountsDialog.ts`
- Test: `tests/ui/calendarAccountsDialog.test.ts`

**Interfaces:**
- Consumes: `CalendarConfig`, `CalendarAccount`, `CalendarChoice`, `newAccountId`, `cloneCalendarConfig`, `CalendarSyncStatus` (Task 3), Task 1 helpers.
- Produces (used by Tasks 5–7):

```ts
export interface CalendarConnectInput { serverUrl: string; username: string; password: string; }
export type CalendarConnectResult =
    | { ok: true; calendars: CalendarChoice[] }
    | { ok: false; kind: string; status?: number };

export interface CalendarAccountsHandlers {
    connect(input: CalendarConnectInput): Promise<CalendarConnectResult>;
    onSyncNow(accountId: string): void;
    getSavedCalendar(): CalendarConfig;      // on-disk config; drafts are compared against it
    getSyncStatus(): CalendarSyncStatus;
    notify(message: string): void;           // toast; real wiring uses showMessage
    onTitle(title: string): void;            // native dialog header text
    onClose(): void;                         // 完成 / close requested by the panel
}

export interface CalendarAccountsPanel { element: HTMLElement; }

export function buildCalendarAccountsPanel(
    draft: CalendarConfig,
    handlers: CalendarAccountsHandlers
): CalendarAccountsPanel;
```

- [ ] **Step 1: Write the failing tests**

Test harness (top of `tests/ui/calendarAccountsDialog.test.ts`): call `setMessages({...zh strings...}, "zh-CN")` with the keys used; create `draft` via `cloneCalendarConfig({ ...DEFAULT_CALENDAR_CONFIG, accounts: [...] })`; default handlers:

```ts
function handlers(overrides: Partial<CalendarAccountsHandlers> = {}): CalendarAccountsHandlers {
    return {
        connect: vi.fn(async () => ({ ok: true as const, calendars: [] })),
        onSyncNow: vi.fn(),
        getSavedCalendar: () => cloneCalendarConfig(draft),
        getSyncStatus: () => ({ syncing: false, failedAccountIds: [], lastSyncAt: "", accountStatuses: {} }),
        notify: vi.fn(),
        onTitle: vi.fn(),
        onClose: vi.fn(),
        ...overrides
    };
}
```

Tests (selectors via `data-testid`):
1. `renders the empty state and starts the wizard from it` — 0 accounts → text contains `还没有日历账号`; click `calendar-add-account` → `onTitle` called with `添加日历账号`.
2. `renders a DingTalk card` — account `{name:"我的钉钉日历", serverUrl:"https://calendar.dingtalk.com/dav/u_1/primary/", username:"u_1", calendars:[{href:"c1",displayName:"C1",selected:true}]}` → status `最近同步 08:20` when `getSyncStatus` returns `{lastSyncAt:"2026-12-11 08:20", accountStatuses:{a1:"ok"}}`; meta `u_1 · calendar.dingtalk.com · 已选 1 个日历`.
3. `shows disabled and failed states` — disabled account → `已停用`; `accountStatuses {a1:"unauthorized"}` → `同步失败 · 凭据失效`; `network` → `网络失败`; `server` → `服务端错误`; enabled + empty `lastSyncAt` + no status → status text is empty (no `最近同步 `).
4. `toggles enable in the draft` — click `calendar-account-enabled` → `draft.accounts[0].enabled` flips.
5. `gates the sync button` — saved config equals draft → sync enabled, click → `onSyncNow("a1")`; rename the draft account → sync disabled and `title === "保存设置后可用"`; a new account id absent from saved → disabled.
6. `removes an account after inline confirmation` — click `calendar-menu` → `calendar-menu-remove` → confirm box shows `移除后该账号停止同步，账号密码将被删除；日记里已有的会议记录会保留。`; `calendar-remove-confirm-no` keeps it; reopen and `calendar-remove-confirm-yes` removes it from draft and calls `notify`.
7. `shows the unsaved hint only when the draft differs` — equal config → no `calendar-dirty-hint`; mutate `draft.autoSyncOnOpen` → hint text `修改将在设置页点「保存」后生效`.
8. `closes through the done button` — click `calendar-done` → `onClose` called.
9. `shows the calendar-less secondary line` — selected calendars empty → meta contains `未选择日历 · 不会同步`.

- [ ] **Step 2: Run** — `pnpm test tests/ui/calendarAccountsDialog.test.ts` → FAIL (module missing).

- [ ] **Step 3: Implement** — raw DOM panel with `render()` re-rendering `element` on state changes; state = `{ step: 0|1, service, editingId, form, test, choices, menuFor, helpOpen, removeConfirmId }`. In this task, step 1 renders only the title callback (`onTitle(t("settingsCalendarAddTitle"))`); the wizard lands in Task 5. Card layout: service badge from `inferCalendarService(account.serverUrl)` — `钉` for DingTalk, `CAL` for generic. Card status: `已停用` first; then `syncing` → `同步中…`; then `accountStatuses[id] === "unauthorized"|"network"|"server"` → `同步失败 · <reason>`; then `lastSyncAt !== ""` → `最近同步 HH:mm` (`slice(11)`); else empty. Sync enabled iff `accountMatchesSaved(account, handlers.getSavedCalendar())` and the account is enabled with at least one selected calendar; otherwise add `disabled` (+ `title=t("settingsCalendarSyncSaveFirst")` only for the unsaved case). Disable while `getSyncStatus().syncing`; clicking sync re-renders immediately (the syncing flag flips synchronously) and again when the promise settles. Inline remove confirmation replaces the card's action area. With accounts present, the list also renders the `＋ 添加账号` button below the cards. Use `data-testid` attributes exactly as in the tests.

- [ ] **Step 4: Run** — PASS; `pnpm check` → 0 errors.

- [ ] **Step 5: Commit** — `git commit -m "feat(calendar): add accounts dialog list view"`

---

### Task 5: Accounts dialog — add-account wizard

**Files:**
- Modify: `src/ui/calendarAccountsDialog.ts`
- Test: `tests/ui/calendarAccountsDialog.test.ts` (append)

**Interfaces:**
- Consumes: Task 1 (`dingTalkUserLevelUrl`, `accountHost`, `inferCalendarService`), Task 2 keys, Task 4 panel skeleton.
- Produces: wizard steps 1–3 for new accounts; `finishWizard` pushes a new `CalendarAccount` into `draft.accounts`. Exported (for Task 6) `connectionSnapshot(form, service, storedPassword): string | null` internal is fine unexported.

- [ ] **Step 1: Write the failing tests**

1. `chooses the DingTalk preset and shows only the CalDAV fields` — click `calendar-provider-dingtalk` → title `添加日历账号`; `calendar-form-user` and `calendar-form-password` exist; `calendar-form-server` absent; `calendar-server-auto` block shows the template `https://calendar.dingtalk.com/dav/<CalDAV用户名>/primary/`.
2. `updates the automatic DingTalk URL while typing` — set `calendar-form-user` value `测试 用户`, dispatch `input` → `calendar-auto-url` textContent is `https://calendar.dingtalk.com/dav/%E6%B5%8B%E8%AF%95%20%E7%94%A8%E6%88%B7/primary/`.
3. `validates required fields before connecting` — empty username → click `calendar-test` → `notify` called with `请填写账号`, `connect` not called; empty password → `请输入密码`.
4. `tests DingTalk with the generated URL and finishes` — fill `u_1`/`secret`; connect resolves `{ok:true, calendars:[{href:"c1",displayName:"工作日历",selected:false}]}`; assert `connect` called with `{ serverUrl: "https://calendar.dingtalk.com/dav/u_1/primary/", username: "u_1", password: "secret" }`; status line `✓ 连接成功，发现 1 个日历`; title `选择日历`; check `calendar-choice`; click `calendar-finish` → `draft.accounts` has one account with `enabled: true`, generated serverUrl, name default `我的钉钉日历`, calendar selected; `notify` `账号已添加，会议将同步到日记`.
5. `requires at least one calendar` — uncheck all → finish → `notify` `请至少选择一个日历`, account not added.
6. `generic requires a valid HTTPS address` — empty server → `请填写服务器地址`; `http://cal.example.com/dav` → `服务器地址必须使用 HTTPS（本机 localhost 调试除外）`; no connect call. `http://localhost:8765/dav` passes validation and connects.
7. `shows categorized failures and keeps the typed password` — connect `{ok:false,kind:"unauthorized",status:401}` → status line `凭据无效（HTTP 401）。请检查用户名和密码；钉钉请使用「获取 CalDAV 账号」生成的密码。`; DingTalk `{kind:"server",status:400}` → `连接失败（HTTP 400）。钉钉需要用户级地址：https://calendar.dingtalk.com/dav/<CalDAV用户名>/primary/（结尾 /primary/ 必须带）。`; `{kind:"network"}` → `连接失败（网络超时）`; the password input still holds the typed value after failure.
8. `keeps fields for the same service and clears them when switching` — fill DingTalk name/user/pass; 上一步 (`calendar-back`) → pick DingTalk again → values kept; 上一步 → pick Generic → name kept, username and password empty, server field shown.
9. `returns from the calendar step with tested state preserved` — after a successful test, 上一步 → form shows the success line and the primary button reads `下一步`; clicking it returns to step 3 without another `connect` call.

- [ ] **Step 2: Run** — `pnpm test tests/ui/calendarAccountsDialog.test.ts` → FAIL.

- [ ] **Step 3: Implement** — wizard rendering for steps 1–3; all transitions re-render. On required-field failures, call `notify(t(key))` and focus the failing input (`calendar-form-server` → `calendar-form-user` → `calendar-form-password`). Keep form values in `state.form`, read inputs on `input` without re-render (the DingTalk auto URL updates in place). `test` states drive the status line in place (do not rebuild inputs on failure, so typed values stay). Track `testedSnapshot: string | null` = `service + "\n" + normalizeServerUrl(effectiveUrl) + "\n" + username + "\n" + (password !== "" ? password : "\u0000stored")`; the primary button renders `下一步` when `testedSnapshot === currentSnapshot()` else `测试连接`. On success store `state.choices` (merge previous selections by `href` when editing, else keep server `selected`), set `step = 3`. Finish: build the account (new: `newAccountId()`; name default DingTalk `t("settingsCalendarDefaultDingTalkName")`, generic `accountHost(serverUrl)`; serverUrl for DingTalk via `dingTalkUserLevelUrl(username)`; generic trimmed as typed), push to `draft.accounts`, `notify(t("settingsCalendarAccountAdded"))`, reset to step 0.

- [ ] **Step 4: Run** — PASS; `pnpm check` → 0 errors.

- [ ] **Step 5: Commit** — `git commit -m "feat(calendar): add account wizard for new accounts"`

---

### Task 6: Accounts dialog — edit flow

**Files:**
- Modify: `src/ui/calendarAccountsDialog.ts`
- Test: `tests/ui/calendarAccountsDialog.test.ts` (append)

**Interfaces:**
- Consumes: Task 1 (`connectionFieldsUnchanged`, `inferCalendarService`), Task 5 wizard.
- Produces: edit entry from the card (`calendar-edit`), prefill, skip-test rule, save-back into the existing draft account (id and `enabled` preserved).

- [ ] **Step 1: Write the failing tests**

1. `opens the editor for a saved DingTalk /primary/ account without a server field` — click `calendar-edit` → title `编辑账号`; service inferred DingTalk (no `calendar-form-server`); username prefilled; password value empty with placeholder `留空保持不变`.
2. `skips the test only when connection fields are unchanged and calendars exist` — account has a selected calendar; make no edits → primary button `下一步`; click → step 3 lists the saved calendar (checked); `connect` not called.
3. `forces a test for an old account without selected calendars` — account `calendars: []` → primary button `测试连接`; clicking it connects; after success step 3 lists results.
4. `forces a test after any connection field changes` — change the username → button `测试连接`; with a blank password the connect call uses the stored password; after success, finish updates the account (username updated, stored password unchanged when left blank).
5. `saves a typed password and merged calendar selection` — type a new password, test succeeds with a result whose `selected` defaults differ; check boxes as desired; finish → draft account has the new password and the checked calendars; `notify` `账号已更新`.
6. `accepts /primary without the trailing slash when editing` — saved generic-looking DingTalk address `https://calendar.dingtalk.com/dav/u_1/primary` (no slash) → DingTalk preset recognized, unchanged username → 下一步 available.
7. `keeps the account enabled state and id` — finish keeps `id` and `enabled` as before.

- [ ] **Step 2: Run** — FAIL.

- [ ] **Step 3: Implement** — `startEdit(account)`: `editingId = account.id`, `service = inferCalendarService(account.serverUrl)`, `form = { name, serverUrl: account.serverUrl, username, password: "" }`, `step = 2`, `testedSnapshot = account.calendars.some((calendar) => calendar.selected) ? snapshotFromAccount(account) : null` (treat blank password as stored; a listed-but-unselected calendar set still forces a test, per spec §5.5). `上一步` from step 2 while editing returns to the list and discards the edit. Finish edits the existing account object (`name` default rules as in Task 5, `username`, `serverUrl` per service, `password` only when typed, `calendars` from `state.choices`), keep `id`/`enabled`, `notify(t("settingsCalendarAccountUpdated"))`.

- [ ] **Step 4: Run** — PASS; `pnpm check` → 0 errors.

- [ ] **Step 5: Commit** — `git commit -m "feat(calendar): add account editing flow"`

---

### Task 7: Settings section, option rows and plugin wiring

**Files:**
- Rewrite: `src/ui/calendarSettings.ts`
- Rewrite: `tests/ui/calendarSettings.test.ts`
- Modify: `src/index.ts`

**Interfaces:**
- Produces (used by `src/index.ts`):

```ts
export interface CalendarSectionHandlers {
    openManager(): void;
    getSyncStatus(): CalendarSyncStatus;   // from @/stores/calendarStore
}
export interface CalendarSectionView { element: HTMLElement; refresh(): void; }
export function buildCalendarSection(draft: CalendarConfig, handlers: CalendarSectionHandlers): CalendarSectionView;

export interface CalendarOptionItem { title: string; description: string; createActionElement(): HTMLElement; }
export function buildCalendarOptionItems(draft: CalendarConfig): CalendarOptionItem[];
```

- [ ] **Step 1: Write the failing tests (rewrite `tests/ui/calendarSettings.test.ts`)**

`setMessages` with the Task 2 zh strings. Tests:
1. `summary for zero accounts` — text `未配置`; button `添加账号`.
2. `summary counts enabled and failures` — 2 accounts, one disabled, `failedAccountIds: ["a1"]` (a1 enabled), `lastSyncAt "2026-12-11 08:20"` → text `已配置 2 个账号 · 1 个启用 · 1 个同步失败`; the failure segment element has data-testid `calendar-summary-failed`; with no failures → `已配置 2 个账号 · 1 个启用 · 最近同步 08:20`; with empty `lastSyncAt` → no `最近同步` segment.
3. `opens the manager from the button` — click `calendar-manage` → `openManager` called; button label `管理账号` when accounts ≥ 1.
4. `refresh picks up draft changes` — add an account to the draft after building, call `refresh()` → summary/badge updates.
5. `option rows mutate the draft` — 5 createActionElement controls: `calendar-auto-sync` uncheck → `draft.autoSyncOnOpen === false`; `calendar-interval` value `manual` → `draft.syncInterval === "manual"`; `calendar-backfill` value `14` → `draft.backfillDays === 14`; `calendar-include-allday` check → `draft.includeAllDay === true`; `calendar-auto-create-note` uncheck → `draft.autoCreateDailyNote === false`. Each item's `title`/`description` match the i18n keys from spec §3.3.

- [ ] **Step 2: Run** — `pnpm test tests/ui/calendarSettings.test.ts` → FAIL.

- [ ] **Step 3: Implement `src/ui/calendarSettings.ts`** — section element: container class `calendar-settings-section` with `[data-testid="calendar-summary"]` (built from draft + `getSyncStatus()`: `未配置`; else `已配置 N 个账号`, `M 个启用` when enabled < N, then failed count via enabled accounts in `failedAccountIds` as a `calendar-summary-failed` span, else `最近同步 HH:mm` from `lastSyncAt.slice(11)` when non-empty) and `[data-testid="calendar-manage"]` button (label `添加账号` when 0 else `管理账号`) calling `openManager`. `refresh()` re-renders only the summary text. Options: 5 items in spec order with `t` titles/descriptions and `createActionElement` closures writing `draft.<key>` (no `direction` needed).

- [ ] **Step 4: Wire `src/index.ts`**

- Imports: `Dialog` from `siyuan`; `calendarStore` from `@/stores/calendarStore`; replace the old `buildCalendarSettings` import with `buildCalendarOptionItems, buildCalendarSection` and add `buildCalendarAccountsPanel, type CalendarAccountsHandlers` (or the concrete types used).
- In `setupSettingsPanel`, replace the single calendar `addItem` with: one section item (`title: t("settingsCalendarGroup")`, `description: t("settingsCalendarDesc")`, `createActionElement` building `buildCalendarSection(draft.calendar, { openManager: () => this.openCalendarAccountsDialog(draft, () => section?.refresh()), getSyncStatus: () => syncStatusOf(get(calendarStore)) })`) followed by `for (const item of buildCalendarOptionItems(draft.calendar)) setting.addItem(item);`. Keep the credential-warning footnote as a final `addItem({ title: "", description: t("settingsCalendarCredentialWarning") })`.
- Add `private openCalendarAccountsDialog(draft: Settings, refresh: () => void): void`: create `new Dialog({ title: t("settingsCalendarAccountsTitle"), content: "", width: "760px", height: "76vh", destroyCallback: () => refresh() })`; add class `calendar-accounts-dialog` to `.b3-dialog__container`; build the panel with handlers:
  - `connect`: reuse the existing temp-account + `listCalendars` logic (same error mapping),
  - `onSyncNow: () => void runCalendarSync("manual")`,
  - `getSavedCalendar: () => get(settingsStore).calendar`,
  - `getSyncStatus: () => syncStatusOf(get(calendarStore))`,
  - `notify: (message) => showMessage(message, 4000)`,
  - `onTitle: (title) => { const header = dialog.element.querySelector(".b3-dialog__header"); if (header) header.textContent = title; }`,
  - `onClose: () => dialog.destroy()`.
  Append `panel.element` to `.b3-dialog__body`.
- Add a module-level `syncStatusOf(state: CalendarViewState): CalendarSyncStatus` returning `{ syncing, failedAccountIds, lastSyncAt, accountStatuses }`.
- `Setting` construction: add `destroyCallback: () => { if (!this.unloaded) void this.setupSettingsPanel(); }` and `private unloaded = false;` set in `onunload()`. Remove the trailing `await this.setupSettingsPanel()` from `confirmCallback` (the destroyCallback rebuild runs after `runPending` finishes the save; comment it).
- Delete now-unused code (old inline handlers) from `setupSettingsPanel`.

- [ ] **Step 5: Verify** — `pnpm test tests/ui/calendarSettings.test.ts` PASS; `pnpm test` full suite PASS; `pnpm check` 0/0/0; `pnpm build` PASS.

- [ ] **Step 6: Commit** — `git commit -m "feat(calendar): rebuild settings section with summary and account dialog"`

---

### Task 8: Styles

**Files:**
- Modify: `src/index.scss`

**Interfaces:**
- Consumes: class names produced by Tasks 4–7: `.calendar-settings-section`, `.calendar-settings-summary`, `.calendar-summary-failed`, `.calendar-accounts-panel`, `.calendar-account-card` (+ `__badge`, `__main`, `__title`, `__meta`, `__actions`), `.calendar-account-status` with `--ok|--syncing|--error|--disabled` modifiers, `.calendar-accounts-empty`, `.calendar-wizard`, `.calendar-steps`, `.calendar-step` (+ `.is-active/.is-done`), `.calendar-provider-card`, `.calendar-field`, `.calendar-status-line` (+ `--ok|--error`), `.calendar-calendar-choice`, `.calendar-accounts-footer`, `.calendar-dirty-hint`, `.calendar-remove-confirm`, `.calendar-menu`.

- [ ] **Step 1: Add scoped styles** — everything nested under `.calendar-settings-section` or `.calendar-accounts-dialog` (the class added to the dialog container), so no global leakage. Requirements: statuses use `var(--b3-theme-success)`, `var(--b3-theme-error)`, `var(--b3-theme-on-surface-light)`; cards flex-wrap with `min-width: 0`, names/usernames ellipsize (`overflow: hidden; text-overflow: ellipsis; white-space: nowrap`); wizard steps horizontal with a line between; buttons use `b3-button b3-button--text/--outline/--error` classes from the DOM; dialog content scrolls (`.calendar-accounts-dialog .b3-dialog__body { overflow: auto; }`); narrow viewports `@media (max-width: 800px) { .calendar-accounts-dialog { width: 100% !important; } }`.

- [ ] **Step 2: Verify** — `pnpm build` PASS; confirm the compiled CSS contains the new selectors (`grep -c "calendar-accounts-panel" dist/index.css`).

- [ ] **Step 3: Commit** — `git commit -m "style(calendar): style accounts dialog and settings section"`

---

### Task 9: Full verification and real-machine handoff

**Files:** none (verification only).

- [ ] **Step 1: Full gates** — `pnpm test` (expect all files green; report the count), `pnpm check` (0 errors / 0 warnings), `pnpm build` (dist + package.zip produced).

- [ ] **Step 2: Install into local SiYuan** — follow the `siyuan-plugin-dev` skill: close SiYuan gracefully, replace `data/plugins/daily-todo-kanban` with the built package, restart, enable/trust, reload. Record package size and sha256.

- [ ] **Step 3: Manual acceptance walkthrough** (Per spec §11, on the real machine with a mock or existing account):
  - Settings section: summary only + 5 option rows + manage button; no inline forms.
  - Empty state → add wizard → DingTalk preset fields; auto URL updates; help expands.
  - Test connection success → calendars; at least one required; account appears; 完成 returns to list.
  - `同步` disabled for new accounts and dirty drafts; enabled for saved unchanged ones.
  - Remove with inline confirmation; dirty hint appears; 取消 in the settings dialog then reopen → no residue.
  - Esc closes only the accounts dialog (not the settings dialog); focus returns to the manage button.
  - Generic CalDAV with a local mock; 401 / 400 / timeout messages.
- [ ] **Step 4: Post the acceptance checklist and evidence digest to `#思源开发:#15`** for Prd's walkthrough (no version bump, no release).

---

## Implementation Decisions

- Spec §3.4 credential warning: placed as the final zero-title settings item at the bottom of the section (SiYuan renders title/description; an empty title renders no visible text).
- Remove confirmation is an inline confirmation panel inside the manager dialog (same message and 取消/移除 buttons) rather than a second nested dialog: keeps labels/危险色 exactly as specified and avoids extra dialog stacking; real-machine check covers it.
- `CalendarSyncStatus` is defined in `src/stores/calendarStore.ts` and imported as a type by UI modules; no runtime dependency of UI modules on the store.
- The panel never imports `siyuan`; all kernel UI (toast, dialog, focus) flows through injected handlers, so jsdom tests stay honest.
