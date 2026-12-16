import { fireEvent, render } from "@testing-library/svelte";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import { initialUpdateState, type PluginUpdateState } from "@/model/pluginUpdate";
import UpdateNoticeButton from "@/ui/UpdateNoticeButton.svelte";

setMessages(
    {
        updateTo: "更新到 v{version}",
        updateShort: "更新 v{version}",
        updateHint: "更新到 v{version}（不会影响看板与任务数据）",
        updateInProgress: "正在更新…",
        updateRetry: "重试更新",
        updateRetryAria: "重试更新到 v{version}",
        updateFailed: "更新到 v{version} 失败：{reason}",
        updateFailedNoReason: "更新到 v{version} 失败，请稍后重试",
        updateSuccess: "已更新到 v{version}"
    },
    "zh-CN"
);

function stateWith(overrides: Partial<PluginUpdateState>): PluginUpdateState {
    return { ...initialUpdateState("1.5.6"), ...overrides };
}

beforeEach(() => {
    vi.restoreAllMocks();
});

describe("UpdateNoticeButton — desktop pill", () => {
    it.each(["idle", "checking"] as const)("renders nothing while %s", (phase) => {
        const { container, queryByTestId } = render(UpdateNoticeButton, {
            props: { state: stateWith({ phase }), onUpdate: vi.fn() }
        });
        expect(queryByTestId("update-pill")).toBeNull();
        expect(container.querySelector(".update-pill")).toBeNull();
    });

    it("shows the update caption with arrow icon and hint title", async () => {
        const onUpdate = vi.fn();
        const { getByTestId } = render(UpdateNoticeButton, {
            props: {
                state: stateWith({ phase: "available", latestVersion: "1.5.7" }),
                onUpdate
            }
        });
        const button = getByTestId("update-pill") as HTMLButtonElement;
        expect(button.textContent?.trim()).toBe("更新到 v1.5.7");
        expect(button.dataset.state).toBe("available");
        expect(button.title).toBe("更新到 v1.5.7（不会影响看板与任务数据）");
        expect(button.getAttribute("aria-label")).toBeNull();
        expect(button.disabled).toBe(false);
        expect(button.classList.contains("update-pill")).toBe(true);
        expect(button.classList.contains("is-mobile")).toBe(false);
        expect(button.querySelector("svg")).not.toBeNull();
        await fireEvent.click(button);
        expect(onUpdate).toHaveBeenCalledTimes(1);
    });

    it("shows a spinner, disables and sets aria-busy while updating", async () => {
        const onUpdate = vi.fn();
        const { getByTestId, container } = render(UpdateNoticeButton, {
            props: { state: stateWith({ phase: "updating", latestVersion: "1.5.7" }), onUpdate }
        });
        const button = getByTestId("update-pill") as HTMLButtonElement;
        expect(button.textContent?.trim()).toBe("正在更新…");
        expect(button.dataset.state).toBe("updating");
        expect(button.disabled).toBe(true);
        expect(button.getAttribute("aria-busy")).toBe("true");
        expect(button.getAttribute("aria-label")).toBeNull();
        expect(container.querySelector(".update-spinner")).not.toBeNull();
        await fireEvent.click(button);
        expect(onUpdate).not.toHaveBeenCalled();
    });

    it("shows the amber retry state with retry icon and accessible name", async () => {
        const onUpdate = vi.fn();
        const { getByTestId } = render(UpdateNoticeButton, {
            props: {
                state: stateWith({ phase: "failed", latestVersion: "1.5.7", error: "network timeout" }),
                onUpdate
            }
        });
        const button = getByTestId("update-pill") as HTMLButtonElement;
        expect(button.textContent?.trim()).toBe("重试更新");
        expect(button.dataset.state).toBe("failed");
        expect(button.classList.contains("is-failed")).toBe(true);
        expect(button.getAttribute("aria-label")).toBe("重试更新到 v1.5.7");
        expect(button.title).toBe("重试更新到 v1.5.7");
        expect(button.disabled).toBe(false);
        expect(button.querySelector("svg")).not.toBeNull();
        await fireEvent.click(button);
        expect(onUpdate).toHaveBeenCalledTimes(1);
    });
});

describe("UpdateNoticeButton — mobile pill", () => {
    it("is text-only with the short caption, aria-label and mobile testid", () => {
        const { getByTestId, queryByTestId } = render(UpdateNoticeButton, {
            props: {
                state: stateWith({ phase: "available", latestVersion: "1.5.7" }),
                onUpdate: vi.fn(),
                mobile: true
            }
        });
        expect(queryByTestId("update-pill")).toBeNull();
        const button = getByTestId("mobile-update-pill") as HTMLButtonElement;
        expect(button.textContent?.trim()).toBe("更新 v1.5.7");
        expect(button.getAttribute("aria-label")).toBe("更新到 v1.5.7");
        expect(button.title).toBe("更新到 v1.5.7（不会影响看板与任务数据）");
        expect(button.querySelector("svg")).toBeNull();
        expect(button.classList.contains("is-mobile")).toBe(true);
        expect(button.dataset.state).toBe("available");
    });

    it("stays text-only while updating on mobile", () => {
        const updating = render(UpdateNoticeButton, {
            props: {
                state: stateWith({ phase: "updating", latestVersion: "1.5.7" }),
                onUpdate: vi.fn(),
                mobile: true
            }
        });
        const upd = updating.getByTestId("mobile-update-pill") as HTMLButtonElement;
        expect(upd.textContent?.trim()).toBe("正在更新…");
        expect(upd.disabled).toBe(true);
        expect(upd.getAttribute("aria-busy")).toBe("true");
        expect(upd.querySelector("svg")).toBeNull();
        expect(updating.container.querySelector(".update-spinner")).toBeNull();
    });

    it("stays text-only in the retry state on mobile", () => {
        const failed = render(UpdateNoticeButton, {
            props: {
                state: stateWith({ phase: "failed", latestVersion: "1.5.7", error: "x" }),
                onUpdate: vi.fn(),
                mobile: true
            }
        });
        const retry = failed.getByTestId("mobile-update-pill") as HTMLButtonElement;
        expect(retry.textContent?.trim()).toBe("重试更新");
        expect(retry.getAttribute("aria-label")).toBe("重试更新到 v1.5.7");
        expect(retry.classList.contains("is-failed")).toBe(true);
        expect(retry.querySelector("svg")).toBeNull();
    });
});

describe("UpdateNoticeButton — fail-state contrast tokens", () => {
    it("uses the accessible amber text colour in light theme and keeps the dark override", () => {
        const source = readFileSync("src/ui/UpdateNoticeButton.svelte", "utf8");
        expect(source).toContain("color: #92400e;");
        expect(source).not.toContain("#b45309");
        expect(source).toContain(':global([data-theme-mode="dark"]) .update-pill.is-failed');
        expect(source).toContain("color: #fcd34d;");
        expect(source).toContain("@media (prefers-reduced-motion: reduce)");
    });
});
