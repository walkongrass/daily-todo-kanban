import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { setMessages } from "@/i18n";
import MeetingPendingRow from "@/ui/MeetingPendingRow.svelte";

setMessages({ meetingUntitled: "（无标题会议）" }, "zh-CN");

describe("MeetingPendingRow", () => {
    it("shows the localized date and title, and opens the meeting", async () => {
        const onOpen = vi.fn();
        const { getByTestId } = render(MeetingPendingRow, {
            entry: { blockId: "b1", date: "2026-12-08", title: "客户会" },
            onOpen
        });
        const row = getByTestId("meeting-pending-history-item");
        expect(row.textContent).toContain("12月8日");
        expect(row.textContent).toContain("客户会");
        await fireEvent.click(row);
        expect(onOpen).toHaveBeenCalledWith("b1");
    });

    it("falls back to the untitled label for a title-less meeting", () => {
        const { getByTestId } = render(MeetingPendingRow, {
            entry: { blockId: "b2", date: "2026-12-09", title: "" },
            onOpen: vi.fn()
        });
        const row = getByTestId("meeting-pending-history-item");
        expect(row.textContent).toContain("12月9日");
        expect(row.textContent).toContain("（无标题会议）");
    });
});
