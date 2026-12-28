/**
 * Ensures only one calendar popover is open at a time (v1.7.4 / #69).
 * Opening a field closes whichever field was open before it.
 */
let activeClose: (() => void) | null = null;

export function claimPopover(close: () => void): void {
    if (activeClose !== null && activeClose !== close) {
        activeClose();
    }
    activeClose = close;
}

export function releasePopover(close: () => void): void {
    if (activeClose === close) {
        activeClose = null;
    }
}
