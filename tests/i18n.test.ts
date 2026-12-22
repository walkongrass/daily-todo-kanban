import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
    formatMonthDayLabel,
    formatMonthLabel,
    formatMonthShortLabel,
    formatPriorityLabel,
    formatWeekdayShort,
    formatYearMonthDayLabel,
    setMessages,
    t,
    tf
} from "@/i18n";

function loadLocale(fileName: string): Record<string, string> {
    return JSON.parse(
        readFileSync(resolve(process.cwd(), "i18n", fileName), "utf8")
    ) as Record<string, string>;
}

describe("locale files", () => {
    it("define the same non-empty keys in every locale", () => {
        const locales = {
            zh_CN: loadLocale("zh_CN.json"),
            en_US: loadLocale("en_US.json")
        };
        expect(Object.keys(locales.zh_CN).sort()).toEqual(Object.keys(locales.en_US).sort());
        for (const [name, messages] of Object.entries(locales)) {
            const emptyKeys = Object.entries(messages)
                .filter(([, value]) => typeof value !== "string" || value.trim() === "")
                .map(([key]) => key);
            expect(emptyKeys, `${name} has empty values`).toEqual([]);
        }
    });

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

    it("defines the already-adopted message in every locale", () => {
        // Minor 9: a no-op adoption must not claim success; the message key
        // exists in both locales with the same semantics.
        expect(loadLocale("en_US.json").alreadyTask).toBe(
            "This block is already a managed task"
        );
        expect(loadLocale("zh_CN.json").alreadyTask).toBe("该块已是受管任务");
    });

    it("uses a distinct English label for progress entries and progress values", () => {
        const en_US = loadLocale("en_US.json");
        // The progress slider is "Progress"; the timestamped entries are
        // "Updates", so a card can show "3 Updates" next to its progress bar.
        expect(en_US.logs).toBe("Updates");
        expect(en_US.logs).not.toBe(en_US.progress);
        // The empty state and the action must use the same "update" wording.
        expect(en_US.noLogs).toBe("No updates yet");
        expect(en_US.addLog).toBe("Add update");
    });

    it("defines the column display-mode messages in every locale", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        expect(zh.columnViewAll).toBe("全部展示");
        expect(en.columnViewAll).toBe("All");
        expect(zh.columnViewPriority).toBe("按优先级");
        expect(en.columnViewPriority).toBe("By priority");
        expect(zh.columnViewStart).toBe("按开始日期");
        expect(en.columnViewStart).toBe("By start date");
        expect(zh.columnViewDue).toBe("按到期日期");
        expect(en.columnViewDue).toBe("By due date");
        expect(zh.columnViewNoDue).toBe("无到期日");
        expect(en.columnViewNoDue).toBe("No due date");
        expect(zh.columnViewAria).toBe("显示方式");
        expect(en.columnViewAria).toBe("Display mode");
    });

    it("defines the recent-done messages in every locale", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        expect(zh.recentDoneHeading).toBe("最近完成");
        expect(en.recentDoneHeading).toBe("Recently completed");
        expect(zh.recentDoneRange).toBe("近 7 天");
        expect(en.recentDoneRange).toBe("Last 7 days");
        expect(zh.recentDoneToday).toBe("今天 {time} 完成");
        expect(en.recentDoneToday).toBe("Completed today {time}");
        expect(zh.recentDoneYesterday).toBe("昨天 {time} 完成");
        expect(en.recentDoneYesterday).toBe("Completed yesterday {time}");
        expect(zh.recentDoneDate).toBe("{date} 完成");
        expect(en.recentDoneDate).toBe("Completed {date}");
        expect(zh.recentDoneTodayNoTime).toBe("今天完成");
        expect(en.recentDoneTodayNoTime).toBe("Completed today");
        expect(zh.recentDoneYesterdayNoTime).toBe("昨天完成");
        expect(en.recentDoneYesterdayNoTime).toBe("Completed yesterday");
        expect(zh.recentDoneJustNow).toBe("刚完成");
        expect(en.recentDoneJustNow).toBe("Just completed");
    });
});

describe("i18n", () => {
    it("returns the key when no message or fallback exists", () => {
        setMessages({});
        expect(t("missing")).toBe("missing");
    });

    it("prefers the loaded message over the fallback", () => {
        setMessages({ hello: "你好" });
        expect(t("hello", "fallback")).toBe("你好");
        expect(t("missing", "fallback")).toBe("fallback");
    });
});

describe("formatMonthLabel", () => {
    it("formats a month key using the SiYuan UI locale", () => {
        setMessages({}, "zh_CN");
        expect(formatMonthLabel("2026-12")).toBe("2026年12月");
        setMessages({}, "en_US");
        expect(formatMonthLabel("2026-12")).toBe("December 2026");
    });

    it("returns malformed keys unchanged", () => {
        setMessages({}, "zh_CN");
        expect(formatMonthLabel("2026-12-07")).toBe("2026-12-07");
        expect(formatMonthLabel("")).toBe("");
    });
});

describe("tf", () => {
    it("interpolates named placeholders and leaves unknown placeholders", () => {
        setMessages({ greet: "Hi {name}", keep: "{missing}" });
        expect(tf("greet", { name: "Ada" })).toBe("Hi Ada");
        expect(tf("keep", {})).toBe("{missing}");
        expect(tf("absent", {})).toBe("absent");
    });
});

describe("formatPriorityLabel", () => {
    it("prefers a trimmed custom label over the localized default", () => {
        setMessages({ priority0: "P0 高", priority1: "P1 中", priority2: "P2 低" });

        expect(formatPriorityLabel("0", "  紧急  ")).toBe("紧急");
        expect(formatPriorityLabel("0", "   ")).toBe("P0 高");
        expect(formatPriorityLabel("0")).toBe("P0 高");
    });

    it("uses the compact fallback when no message exists", () => {
        setMessages({});

        expect(formatPriorityLabel("2", "", "P2")).toBe("P2");
        expect(formatPriorityLabel("2")).toBe("P2");
    });
});

describe("timeline date labels", () => {
    it("formats short month and month-day labels by locale", () => {
        setMessages({}, "zh_CN");
        expect(formatMonthShortLabel("2026-12")).toBe("12月");
        expect(formatMonthDayLabel("2026-12-07")).toBe("12月7日");
        setMessages({}, "en_US");
        expect(formatMonthShortLabel("2026-12")).toBe("Dec");
        expect(formatMonthDayLabel("2026-12-07")).toBe("December 7");
    });

    it("returns malformed values unchanged", () => {
        setMessages({}, "zh_CN");
        expect(formatMonthShortLabel("2026-12-07")).toBe("2026-12-07");
        expect(formatMonthDayLabel("not-a-date")).toBe("not-a-date");
    });

    it("formats a date with its year for cross-year labels", () => {
        setMessages({}, "zh_CN");
        expect(formatYearMonthDayLabel("2025-12-31")).toBe("2025年12月31日");
        setMessages({}, "en_US");
        expect(formatYearMonthDayLabel("2025-12-31")).toBe("December 31, 2025");
    });

    it("formats a short weekday label by locale", () => {
        setMessages({}, "zh_CN");
        expect(formatWeekdayShort("2026-12-14")).toBe("周一");
        setMessages({}, "en_US");
        expect(formatWeekdayShort("2026-12-14")).toBe("Mon");
    });

    it("returns an empty weekday for malformed values", () => {
        setMessages({}, "zh_CN");
        expect(formatWeekdayShort("not-a-date")).toBe("");
    });
});

describe("historical pending meeting labels", () => {
    it("separates today's count from the history count in every locale", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        expect(zh.meetingPendingEntry).toBe("今日待补 {count}");
        expect(en.meetingPendingEntry).toBe("{count} pending today");
        expect(zh.meetingPendingHistory).toBe("历史待补 {count}");
        expect(en.meetingPendingHistory).toBe("{count} pending earlier days");
    });
});

describe("cancelled bin labels", () => {
    it("carries the count placeholder and the accessible name in every locale", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        expect(zh.cancelledStripCount).toBe("已取消 {count}");
        expect(en.cancelledStripCount).toBe("{count} cancelled");
        expect(zh.cancelledTasksAria).toBe("已取消任务");
        expect(en.cancelledTasksAria).toBe("Cancelled tasks");
    });
});

describe("future meeting labels", () => {
    it("localizes the forward-window subtitle and tomorrow label", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        expect(zh.meetingColumnSubtitleFuture).toContain("{count}");
        expect(en.meetingColumnSubtitleFuture).toContain("{count}");
        expect(zh.meetingTomorrow).toBe("明天");
        expect(en.meetingTomorrow).toBe("Tomorrow");
    });
});

describe("conclusion rich-text messages", () => {
    const keys: Array<[string, string, string]> = [
        ["meetingConclusionEdit", "编辑", "Edit"],
        ["meetingConclusionPreview", "预览", "Preview"],
        ["meetingConclusionPlaceholder", "记录会议结论、决定…", "Record the meeting's conclusions, decisions…"],
        ["meetingConclusionPreviewEmpty", "还没有可预览的内容", "Nothing to preview yet"],
        ["meetingConclusionHint", "支持 Markdown；可直接粘贴或拖拽图片", "Markdown supported; paste or drop images"],
        ["meetingConclusionDropImage", "松开上传图片", "Drop to upload image"],
        ["meetingConclusionDirty", "未保存", "Unsaved"],
        ["meetingConclusionSaved", "已保存", "Saved"],
        ["meetingSavingConclusion", "保存中…", "Saving…"],
        ["meetingSaveFailed", "保存失败，请重试。", "Save failed. Please try again."],
        ["meetingDiscardTitle", "放弃未保存的修改？", "Discard unsaved changes?"],
        ["meetingDiscardMessage", "结论有未保存的修改，关闭后将丢失。", "The conclusion has unsaved changes that will be lost."],
        ["meetingToolbarHeading", "标题", "Heading"],
        ["meetingToolbarBold", "粗体", "Bold"],
        ["meetingToolbarItalic", "斜体", "Italic"],
        ["meetingToolbarBulletList", "无序列表", "Bullet list"],
        ["meetingToolbarOrderedList", "有序列表", "Numbered list"],
        ["meetingToolbarLink", "链接", "Link"],
        ["meetingToolbarImage", "插入图片", "Insert image"],
        ["meetingLinkText", "链接文字", "link text"],
        ["imageSourceConclusion", "结论", "Conclusion"]
    ];

    it("defines every key in both locales", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        for (const [key, zhValue, enValue] of keys) {
            expect(zh[key], `zh_CN ${key}`).toBe(zhValue);
            expect(en[key], `en_US ${key}`).toBe(enValue);
        }
    });
});

describe("privacy 1.7.0 messages (spec §23.8)", () => {
    it("defines the system-verification notes in both locales", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        expect(zh.privacySysVerifyUnavailable).toBe(
            "当前设备不支持系统验证解锁（需系统已设置 Windows Hello / Touch ID）"
        );
        expect(en.privacySysVerifyUnavailable).toBe(
            "System verification is not available on this device (set up Windows Hello or Touch ID in your system settings)"
        );
        expect(zh.privacySysVerifyStaleEnable).toBe(
            "本机原有的系统验证绑定已失效（可能换了设备或系统账户），请重新启用"
        );
        expect(en.privacySysVerifyStaleEnable).toBe(
            "The existing system-verification binding on this device is no longer valid (the device or system account may have changed) — enable it again"
        );
    });

    it("rewords settingsPrivacyDesc with the security-boundary sentence", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        expect(zh.settingsPrivacyDesc).toBe(
            "开启后可在任务详情里把任务设为隐私任务：锁定态只显示锁、打码后的标题与日期，需密码（或系统验证）解锁才能查看内容。隐私任务只是界面层遮挡、不是加密：原文仍明文保存在日记里（打开日记正文 / 全局搜索等仍可见）。"
        );
        expect(en.settingsPrivacyDesc).toBe(
            "When on, you can mark a task as private from its details: while locked only a lock, the masked title and date are shown, and the content needs the password (or system verification) to view. Private tasks are only an overlay in the plugin UI, not encryption — the original text stays in plain text in the diary (still visible in the diary document, global search, etc.)."
        );
    });

    it("rewords privacyBiometricStale for the system-native channel", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        expect(zh.privacyBiometricStale).toBe(
            "系统验证不可用（可能本机已移除系统验证或换了设备），请用密码解锁"
        );
        expect(en.privacyBiometricStale).toBe(
            "System verification is unavailable (Windows Hello / Touch ID may have been removed, or this is a different device) — use your password"
        );
    });

    it("removes the old privacy-mark confirmation keys (AC-39)", () => {
        for (const name of ["zh_CN.json", "en_US.json"]) {
            const locale = loadLocale(name);
            expect(locale.privacyMarkTitle, `${name} privacyMarkTitle`).toBeUndefined();
            expect(locale.privacyMarkConfirm, `${name} privacyMarkConfirm`).toBeUndefined();
        }
    });

    it("defines the toolbar unlock button labels in both locales", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        expect(zh.privacyUnlockNow).toBe("解锁");
        expect(en.privacyUnlockNow).toBe("Unlock");
        expect(zh.privacyUnlockNowAria).toBe("解锁隐私任务");
        expect(en.privacyUnlockNowAria).toBe("Unlock private tasks");
    });
});

describe("task description and progress rich-text messages", () => {
    it("defines the shared save/leave messages in both locales", () => {
        const zh = loadLocale("zh_CN.json");
        const en = loadLocale("en_US.json");
        expect(zh.markdownImagesUploadingSave).toBe("图片还在上传，稍等一下再保存。");
        expect(en.markdownImagesUploadingSave).toBe(
            "Images are still uploading. Please try again in a moment."
        );
        expect(zh.markdownImagesFailedSave).toBe("有图片上传失败，先重试或移除再保存。");
        expect(en.markdownImagesFailedSave).toBe(
            "Some images failed to upload. Retry or remove them first."
        );
        expect(zh.taskDiscardMessage).toBe("描述或进展草稿尚未保存，关闭后将丢失。");
        expect(en.taskDiscardMessage).toBe(
            "Unsaved description or progress draft changes will be lost."
        );
        expect(zh.logSubmitting).toBe("记录中…");
        expect(en.logSubmitting).toBe("Saving…");
    });
});
