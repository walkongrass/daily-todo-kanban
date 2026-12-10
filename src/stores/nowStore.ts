import { readable } from "svelte/store";

/**
 * Wall clock at 30-second resolution for time-driven UI (reminder bells).
 *
 * A single shared interval starts when the first subscriber appears and
 * stops with the last one, so hundreds of cards do not each run their own
 * timer. Half a minute is enough: reminder stamps have minute precision.
 */
export const nowStore = readable(new Date(), (set) => {
    // Refresh on the first subscriber too: the interval stops when the last
    // card unmounts, so the retained value can be stale when the board reopens.
    set(new Date());
    const timer = setInterval(() => set(new Date()), 30_000);
    return () => clearInterval(timer);
});
