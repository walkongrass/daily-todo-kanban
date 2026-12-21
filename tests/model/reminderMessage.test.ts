import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setMessages } from "@/i18n";
import { addDays, todayStr, type DateStr } from "@/model/dates";
import {
    lockPrivacySession,
    resetPrivacySession,
    unlockPrivacySession
} from "@/model/privacy";
import { reminderMessage } from "@/model/reminderMessages";
import { DEFAULT_SETTINGS, settingsStore } from "@/model/settings";
import type { Task } from "@/model/tasks";

setMessages(JSON.parse(readFileSync("i18n/zh_CN.json", "utf8")), "zh-CN");

const TODAY = todayStr();

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: "t1",
        title: "去医院复查报告",
        start: TODAY,
        end: "",
        status: "todo",
        priority: "2",
        created: `${TODAY} 10:00`,
        docId: "doc-1",
        docDate: TODAY,
        logCount: 0,
        marker: " ",
        progress: 0,
        description: "",
        ...overrides
    };
}

function enablePrivacy(on: boolean): void {
    settingsStore.set({ ...DEFAULT_SETTINGS, privacyEnabled: on });
}

beforeEach(() => {
    lockPrivacySession();
    enablePrivacy(true);
});

afterEach(() => {
    resetPrivacySession();
    enablePrivacy(false);
});

describe("reminderMessage privacy masking (spec 1.6.0 §6.1 #7)", () => {
    it("uses the masked title for a private task in every reminder template while the switch is on", () => {
        const priv = { private: true };
        expect(reminderMessage(task({ ...priv, end: "" }))).toBe(
            "「去医＊＊＊报告」提醒时间到了"
        );
        expect(reminderMessage(task({ ...priv, end: addDays(TODAY, -1) }))).toBe(
            "「去医＊＊＊报告」已到期"
        );
        expect(
            reminderMessage(task({ ...priv, end: TODAY, remind: `${TODAY} 09:30` }))
        ).toBe("「去医＊＊＊报告」今天 09:30 到期");
        const future = addDays(TODAY, 2) as DateStr;
        expect(reminderMessage(task({ ...priv, end: future }))).toBe(
            `「去医＊＊＊报告」将于 ${future} 到期`
        );
        for (const message of [
            reminderMessage(task({ ...priv, end: "" })),
            reminderMessage(task({ ...priv, end: addDays(TODAY, -1) })),
            reminderMessage(task({ ...priv, end: TODAY, remind: `${TODAY} 09:30` })),
            reminderMessage(task({ ...priv, end: future }))
        ]) {
            expect(message).not.toContain("去医院复查报告");
        }
    });

    it("keeps masking even when the session is unlocked (notifications never depend on the session)", () => {
        unlockPrivacySession();
        expect(reminderMessage(task({ private: true, end: "" }))).toBe(
            "「去医＊＊＊报告」提醒时间到了"
        );
    });

    it("uses the full title when the master switch is off", () => {
        enablePrivacy(false);
        expect(reminderMessage(task({ private: true, end: "" }))).toBe(
            "「去医院复查报告」提醒时间到了"
        );
    });

    it("uses the full title for ordinary tasks even while the switch is on", () => {
        expect(reminderMessage(task({ end: "" }))).toBe("「去医院复查报告」提醒时间到了");
        expect(reminderMessage(task({ private: false, end: "" }))).toBe(
            "「去医院复查报告」提醒时间到了"
        );
    });

    it("reads the master switch from the settings store when privacyEnabled is omitted", () => {
        enablePrivacy(true);
        expect(reminderMessage(task({ private: true, end: "" }))).toContain("去医＊＊＊报告");
        enablePrivacy(false);
        expect(reminderMessage(task({ private: true, end: "" }))).toContain("去医院复查报告");
    });
});
