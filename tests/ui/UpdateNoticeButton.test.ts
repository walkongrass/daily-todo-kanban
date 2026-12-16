import { fireEvent, render } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import { initialUpdateState, type PluginUpdateState } from "@/model/pluginUpdate";
import UpdateNoticeButton from "@/ui/UpdateNoticeButton.svelte";

setMessages(
    {
        updateAvailable: "有更新 v{version}",
        updateAvailableAria: "发现新版本 v{version}，点击更新",
        updateUpdating: "更新中…",
        updateUpdated: "已更新",
        updateRetry: "重试更新",
        updateFailedAria: "更新失败：{message}，点击重试"
    },
    "zh-CN"
);

function stateWith(overrides: Partial<PluginUpdateState>): PluginUpdateState {
    return { ...initialUpdateState("1.5.6"), ...overrides };
}

beforeEach(() => {
    vi.restoreAllMocks();
});

describe("UpdateNoticeButton", () => {
    it.each(["idle", "checking"] as const)("stays hidden while %s", (phase) => {
        const { queryByTestId } = render(UpdateNoticeButton, {
            props: { state: stateWith({ phase }), onUpdate: vi.fn() }
        });
        expect(queryByTestId("plugin-update-notice")).toBeNull();
    });

    it("shows the new version and triggers the update on click", async () => {
        const onUpdate = vi.fn();
        const { getByTestId } = render(UpdateNoticeButton, {
            props: {
                state: stateWith({ phase: "available", latestVersion: "1.5.7" }),
                onUpdate
            }
        });
        const button = getByTestId("plugin-update-notice") as HTMLButtonElement;
        expect(button.textContent).toContain("有更新 v1.5.7");
        expect(button.getAttribute("aria-label")).toBe("发现新版本 v1.5.7，点击更新");
        expect(button.title).toBe("发现新版本 v1.5.7，点击更新");
        expect(button.disabled).toBe(false);
        await fireEvent.click(button);
        expect(onUpdate).toHaveBeenCalledTimes(1);
    });

    it("shows a spinner and blocks repeated clicks while updating", async () => {
        const onUpdate = vi.fn();
        const { getByTestId, container } = render(UpdateNoticeButton, {
            props: { state: stateWith({ phase: "updating", latestVersion: "1.5.7" }), onUpdate }
        });
        const button = getByTestId("plugin-update-notice") as HTMLButtonElement;
        expect(button.textContent).toContain("更新中…");
        expect(button.disabled).toBe(true);
        expect(container.querySelector(".update-notice-spinner")).not.toBeNull();
        await fireEvent.click(button);
        expect(onUpdate).not.toHaveBeenCalled();
    });

    it("shows a disabled updated state after success", () => {
        const { getByTestId } = render(UpdateNoticeButton, {
            props: { state: stateWith({ phase: "updated", latestVersion: "1.5.7" }), onUpdate: vi.fn() }
        });
        const button = getByTestId("plugin-update-notice") as HTMLButtonElement;
        expect(button.textContent).toContain("已更新");
        expect(button.disabled).toBe(true);
    });

    it("offers retry with the error reason after a failure", async () => {
        const onUpdate = vi.fn();
        const { getByTestId } = render(UpdateNoticeButton, {
            props: {
                state: stateWith({ phase: "failed", latestVersion: "1.5.7", error: "download failed" }),
                onUpdate
            }
        });
        const button = getByTestId("plugin-update-notice") as HTMLButtonElement;
        expect(button.textContent).toContain("重试更新");
        expect(button.getAttribute("aria-label")).toBe("更新失败：download failed，点击重试");
        expect(button.classList.contains("is-failed")).toBe(true);
        expect(button.disabled).toBe(false);
        await fireEvent.click(button);
        expect(onUpdate).toHaveBeenCalledTimes(1);
    });

    it("marks the mobile variant", () => {
        const { getByTestId } = render(UpdateNoticeButton, {
            props: {
                state: stateWith({ phase: "available", latestVersion: "1.5.7" }),
                onUpdate: vi.fn(),
                mobile: true
            }
        });
        expect(getByTestId("plugin-update-notice").classList.contains("is-mobile")).toBe(true);
    });
});
