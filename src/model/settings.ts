import { writable } from "svelte/store";
import { DEFAULT_CALENDAR_CONFIG, normalizeCalendarConfig } from "@/model/calendar/config";
import type { CalendarConfig } from "@/model/calendar/config";
import { listNotebooksWithDailyNotes } from "@/model/dailyNote";
import { formatReminderStamp } from "@/model/reminders";
import { isReminderStamp } from "@/model/tasks";
import type { Priority } from "@/model/tasks";

/** Display names for the three fixed priority levels; empty means default. */
export type PriorityLabels = Record<Priority, string>;

export interface Settings {
    dailyNoteNotebook: string;
    showCrossDayStrip: boolean;
    includeDoneInStrip: boolean;
    autoAdoptDailyNoteTasks: boolean;
    defaultPriority: Priority;
    priorityLabels: PriorityLabels;
    /** Master switch for due-date reminders. */
    reminderEnabled: boolean;
    /**
     * First-run stamp of the due-reminder bell (`YYYY-MM-DD HH:mm`). Reminders
     * due at or before it are not backfilled with the bell after upgrading.
     */
    reminderIconSince: string;
    /** Use OS notifications (Electron) when available. */
    systemNotification: boolean;
    /** Fall back to in-app messages. */
    inAppNotification: boolean;
    /** Master switch for private tasks (spec 1.6.0 §3.1 / §4); off by default. */
    privacyEnabled: boolean;
    /** CalDAV accounts, options and credentials (local only). */
    calendar: CalendarConfig;
}

/**
 * The subset of the SiYuan `Plugin` instance used for persistence. Kept local
 * (and structural) so this module can be tested without the `siyuan` package.
 */
export interface PluginLike {
    loadData(name: string): Promise<any>;
    saveData(name: string, data: any): Promise<any>;
}

const SETTINGS_FILE = "settings.json";

export const DEFAULT_PRIORITY_LABELS: PriorityLabels = {
    "0": "",
    "1": "",
    "2": ""
};

export const DEFAULT_SETTINGS: Settings = {
    dailyNoteNotebook: "",
    showCrossDayStrip: true,
    includeDoneInStrip: false,
    autoAdoptDailyNoteTasks: false,
    defaultPriority: "2",
    priorityLabels: { ...DEFAULT_PRIORITY_LABELS },
    reminderEnabled: true,
    reminderIconSince: "",
    systemNotification: true,
    inAppNotification: true,
    privacyEnabled: false,
    calendar: DEFAULT_CALENDAR_CONFIG
};

/** Restores the initial value; loadSettings replaces it with persisted settings. */
export const settingsStore = writable<Settings>({
    ...DEFAULT_SETTINGS,
    priorityLabels: { ...DEFAULT_SETTINGS.priorityLabels },
    calendar: { ...DEFAULT_CALENDAR_CONFIG, accounts: [] }
});

function isPriority(value: unknown): value is Priority {
    return value === "0" || value === "1" || value === "2";
}

const MAX_PRIORITY_LABEL_LENGTH = 20;

function normalizePriorityLabels(value: unknown): PriorityLabels {
    const source =
        value !== null && typeof value === "object" && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {};
    const labels: PriorityLabels = { ...DEFAULT_PRIORITY_LABELS };
    for (const priority of ["0", "1", "2"] as const) {
        const raw = source[priority];
        if (typeof raw === "string") {
            labels[priority] = raw.trim().slice(0, MAX_PRIORITY_LABEL_LENGTH);
        }
    }
    return labels;
}

function booleanOr(value: unknown, fallback: boolean): boolean {
    return typeof value === "boolean" ? value : fallback;
}

/**
 * Coerces persisted or otherwise untrusted data into a complete `Settings`.
 *
 * Missing fields take their default, fields of the wrong type are ignored
 * (the default is used), and an invalid priority falls back to P2. Never
 * throws, so a corrupt `settings.json` cannot prevent the plugin from loading.
 */
export function normalizeSettings(raw: unknown): Settings {
    const source =
        raw !== null && typeof raw === "object" && !Array.isArray(raw)
            ? (raw as Record<string, unknown>)
            : {};

    return {
        dailyNoteNotebook:
            typeof source.dailyNoteNotebook === "string"
                ? source.dailyNoteNotebook
                : DEFAULT_SETTINGS.dailyNoteNotebook,
        showCrossDayStrip: booleanOr(
            source.showCrossDayStrip,
            DEFAULT_SETTINGS.showCrossDayStrip
        ),
        includeDoneInStrip: booleanOr(
            source.includeDoneInStrip,
            DEFAULT_SETTINGS.includeDoneInStrip
        ),
        autoAdoptDailyNoteTasks: booleanOr(
            source.autoAdoptDailyNoteTasks,
            DEFAULT_SETTINGS.autoAdoptDailyNoteTasks
        ),
        defaultPriority: isPriority(source.defaultPriority)
            ? source.defaultPriority
            : DEFAULT_SETTINGS.defaultPriority,
        priorityLabels: normalizePriorityLabels(source.priorityLabels),
        reminderEnabled: booleanOr(
            source.reminderEnabled,
            DEFAULT_SETTINGS.reminderEnabled
        ),
        reminderIconSince:
            typeof source.reminderIconSince === "string" &&
            isReminderStamp(source.reminderIconSince)
                ? source.reminderIconSince
                : DEFAULT_SETTINGS.reminderIconSince,
        systemNotification: booleanOr(
            source.systemNotification,
            DEFAULT_SETTINGS.systemNotification
        ),
        inAppNotification: booleanOr(
            source.inAppNotification,
            DEFAULT_SETTINGS.inAppNotification
        ),
        privacyEnabled: booleanOr(
            source.privacyEnabled,
            DEFAULT_SETTINGS.privacyEnabled
        ),
        calendar: normalizeCalendarConfig(source.calendar)
    };
}

/**
 * Chooses the daily note notebook automatically, but only when the choice is
 * unambiguous: exactly one open notebook has a daily note save path. Zero or
 * several candidates return `""` so the user can pick one in the settings.
 */
export async function detectDailyNoteNotebook(): Promise<string> {
    const infos = await listNotebooksWithDailyNotes();
    return infos.length === 1 ? infos[0].id : "";
}

/**
 * Loads persisted settings, normalizing them over the defaults. On first run
 * (no notebook configured) it adopts the only detected daily note notebook
 * and persists that choice. Publishes the result to `settingsStore`.
 */
export async function loadSettings(plugin: PluginLike): Promise<Settings> {
    const raw = await plugin.loadData(SETTINGS_FILE);
    const settings = normalizeSettings(raw);
    let dirty = false;

    if (settings.dailyNoteNotebook === "") {
        const detected = await detectDailyNoteNotebook();
        if (detected !== "") {
            settings.dailyNoteNotebook = detected;
            dirty = true;
        }
    }

    // First run after the due-reminder bell was introduced: remember when it
    // started so reminders that were already overdue are not backfilled.
    if (settings.reminderIconSince === "") {
        settings.reminderIconSince = formatReminderStamp(new Date());
        dirty = true;
    }

    if (dirty) {
        await saveSettings(plugin, settings);
    }

    settingsStore.set(settings);
    return settings;
}

/** Persists the complete settings object under `settings.json`. */
export async function saveSettings(plugin: PluginLike, settings: Settings): Promise<void> {
    await plugin.saveData(SETTINGS_FILE, settings);
}
