import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLongPressController } from "@/ui/mobile/longPress";

// A long-press must survive tiny finger jitter but not a scroll, and it must
// swallow the click that the browser fires after the finger lifts.
describe("createLongPressController", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    function setup(overrides: Partial<Parameters<typeof createLongPressController>[0]> = {}) {
        const onTrigger = vi.fn();
        const onPressChange = vi.fn();
        const controller = createLongPressController({
            onTrigger,
            onPressChange,
            ...overrides
        });
        return { controller, onTrigger, onPressChange };
    }

    it("triggers after 500ms when the pointer stays still", () => {
        const { controller, onTrigger } = setup();
        controller.pointerDown({ clientX: 0, clientY: 0 });
        vi.advanceTimersByTime(499);
        expect(onTrigger).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(onTrigger).toHaveBeenCalledTimes(1);
    });

    it("cancels when the finger moves more than 10px", () => {
        const { controller, onTrigger } = setup();
        controller.pointerDown({ clientX: 0, clientY: 0 });
        controller.pointerMove({ clientX: 11, clientY: 0 });
        vi.advanceTimersByTime(500);
        expect(onTrigger).not.toHaveBeenCalled();
    });

    it("keeps the press alive for jitter within 10px", () => {
        const { controller, onTrigger } = setup();
        controller.pointerDown({ clientX: 0, clientY: 0 });
        controller.pointerMove({ clientX: 6, clientY: 6 });
        vi.advanceTimersByTime(500);
        expect(onTrigger).toHaveBeenCalledTimes(1);
    });

    it("cancels on pointerup before the delay", () => {
        const { controller, onTrigger } = setup();
        controller.pointerDown({ clientX: 0, clientY: 0 });
        controller.pointerUp();
        vi.advanceTimersByTime(500);
        expect(onTrigger).not.toHaveBeenCalled();
    });

    it("cancels on pointercancel", () => {
        const { controller, onTrigger } = setup();
        controller.pointerDown({ clientX: 0, clientY: 0 });
        controller.pointerCancel();
        vi.advanceTimersByTime(500);
        expect(onTrigger).not.toHaveBeenCalled();
    });

    it("cancels on pointerleave", () => {
        const { controller, onTrigger } = setup();
        controller.pointerDown({ clientX: 0, clientY: 0 });
        controller.pointerLeave();
        vi.advanceTimersByTime(500);
        expect(onTrigger).not.toHaveBeenCalled();
    });

    it("reports the pressed state for the visual affordance", () => {
        const { controller, onPressChange } = setup();
        controller.pointerDown({ clientX: 0, clientY: 0 });
        expect(onPressChange).toHaveBeenLastCalledWith(true);
        controller.pointerUp();
        expect(onPressChange).toHaveBeenLastCalledWith(false);
    });

    it("suppresses exactly one click after a trigger", () => {
        const { controller } = setup();
        controller.pointerDown({ clientX: 0, clientY: 0 });
        vi.advanceTimersByTime(500);
        controller.pointerUp();
        expect(controller.consumeClickSuppression()).toBe(true);
        expect(controller.consumeClickSuppression()).toBe(false);
    });

    it("does not suppress a click that arrives long after the trigger", () => {
        const { controller } = setup();
        controller.pointerDown({ clientX: 0, clientY: 0 });
        vi.advanceTimersByTime(500);
        controller.pointerUp();
        vi.advanceTimersByTime(2000);
        expect(controller.consumeClickSuppression()).toBe(false);
    });

    it("triggers only once per press", () => {
        const { controller, onTrigger } = setup();
        controller.pointerDown({ clientX: 0, clientY: 0 });
        vi.advanceTimersByTime(1500);
        expect(onTrigger).toHaveBeenCalledTimes(1);
    });
});
