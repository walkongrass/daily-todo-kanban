import { describe, expect, it } from "vitest";
import { setMessages } from "@/i18n";
import {
    mobileExportSetting,
    systemNotificationAvailable
} from "@/ui/mobileSettings";

setMessages(
    {
        settingsMobileExport: "导出任务",
        settingsMobileExportDesc: "导出任务与附件（手机端经系统保存/分享）",
        settingsNotificationMobileNote: "手机端仅在应用打开时提醒；系统通知不可用。"
    },
    "zh-CN"
);

describe("mobile settings entries", () => {
    it("adds the export entry on mobile only", () => {
        expect(mobileExportSetting(false, "导出")).toBeNull();

        const item = mobileExportSetting(true, "导出");
        expect(item).toEqual({
            title: "导出任务",
            description: "导出任务与附件（手机端经系统保存/分享）",
            actionLabel: "导出"
        });
    });

    it("hides system notifications on mobile only", () => {
        expect(systemNotificationAvailable(false)).toBe(true);
        expect(systemNotificationAvailable(true)).toBe(false);
    });
});
