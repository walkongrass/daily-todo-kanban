import { t } from "@/i18n";

export interface MobileExportSetting {
    title: string;
    description: string;
    actionLabel: string;
}

/**
 * Mobile-only settings entry for export (spec §9.1). The desktop settings
 * page keeps the toolbar export and never renders this item.
 */
export function mobileExportSetting(
    mobile: boolean,
    actionLabel: string
): MobileExportSetting | null {
    if (!mobile) {
        return null;
    }
    return {
        title: t("settingsMobileExport", "导出任务"),
        description: t("settingsMobileExportDesc", "导出任务与附件（手机端经系统保存/分享）"),
        actionLabel
    };
}

/**
 * Mobile webviews have no usable Notification API; only the in-app message
 * path works while the app is in the foreground.
 */
export function systemNotificationAvailable(mobile: boolean): boolean {
    return !mobile;
}
