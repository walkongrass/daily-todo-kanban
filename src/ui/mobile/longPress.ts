/**
 * Minimal long-press state machine for mobile task cards.
 *
 * The browser fires no native long-press event, so the component tracks the
 * pointer and this controller decides when a press becomes a move request.
 * It is deliberately free of DOM types to keep it unit-testable.
 */
export interface LongPressPoint {
    clientX: number;
    clientY: number;
}

export interface LongPressControllerOptions {
    onTrigger(): void;
    /** Drives the pressed-state affordance on the card. */
    onPressChange?(pressing: boolean): void;
    delayMs?: number;
    moveTolerancePx?: number;
    /** A click this soon after a trigger belongs to the press, not a tap. */
    clickSuppressionMs?: number;
    setTimeoutFn?(handler: () => void, ms: number): unknown;
    clearTimeoutFn?(handle: unknown): void;
    nowFn?(): number;
}

export interface LongPressController {
    pointerDown(point: LongPressPoint): void;
    pointerMove(point: LongPressPoint): void;
    pointerUp(): void;
    pointerCancel(): void;
    pointerLeave(): void;
    cancel(): void;
    isPressing(): boolean;
    consumeClickSuppression(): boolean;
}

const DEFAULT_DELAY_MS = 500;
const DEFAULT_MOVE_TOLERANCE_PX = 10;
const DEFAULT_CLICK_SUPPRESSION_MS = 1000;

export function createLongPressController(
    options: LongPressControllerOptions
): LongPressController {
    const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
    const moveTolerancePx = options.moveTolerancePx ?? DEFAULT_MOVE_TOLERANCE_PX;
    const clickSuppressionMs = options.clickSuppressionMs ?? DEFAULT_CLICK_SUPPRESSION_MS;
    const setTimer = options.setTimeoutFn ?? ((handler, ms) => setTimeout(handler, ms));
    const clearTimer = options.clearTimeoutFn ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    const now = options.nowFn ?? (() => Date.now());

    let timer: unknown = null;
    let pressing = false;
    let startX = 0;
    let startY = 0;
    let triggeredAt: number | null = null;

    function setPressing(next: boolean): void {
        if (pressing === next) {
            return;
        }
        pressing = next;
        options.onPressChange?.(next);
    }

    function stopTracking(): void {
        if (timer !== null) {
            clearTimer(timer);
            timer = null;
        }
        setPressing(false);
    }

    function trigger(): void {
        timer = null;
        setPressing(false);
        triggeredAt = now();
        options.onTrigger();
    }

    return {
        pointerDown(point: LongPressPoint): void {
            stopTracking();
            startX = point.clientX;
            startY = point.clientY;
            setPressing(true);
            timer = setTimer(trigger, delayMs);
        },
        pointerMove(point: LongPressPoint): void {
            if (!pressing || timer === null) {
                return;
            }
            const dx = point.clientX - startX;
            const dy = point.clientY - startY;
            if (Math.hypot(dx, dy) > moveTolerancePx) {
                stopTracking();
            }
        },
        pointerUp(): void {
            stopTracking();
        },
        pointerCancel(): void {
            stopTracking();
        },
        pointerLeave(): void {
            stopTracking();
        },
        cancel(): void {
            stopTracking();
        },
        isPressing(): boolean {
            return pressing;
        },
        consumeClickSuppression(): boolean {
            if (triggeredAt === null) {
                return false;
            }
            const age = now() - triggeredAt;
            triggeredAt = null;
            return age <= clickSuppressionMs;
        }
    };
}
