<script lang="ts">
    import { onDestroy, tick } from "svelte";
    import {
        formatMonthLabel,
        formatWeekdayShort,
        formatYearMonthDayLabel,
        t,
        tf
    } from "@/i18n";
    import { addDays, isDateStr, todayStr, type DateStr } from "@/model/dates";
    import {
        getDayInfo,
        hasHolidayData,
        holidayNameKey,
        holidayShortNameKey,
        type DayInfo
    } from "@/model/holidays";
    import { claimPopover, releasePopover } from "@/ui/dateFieldRegistry";

    let {
        value = "",
        testid,
        onchange = undefined,
        clearable = false,
        min = "",
        today = "",
        touch = false
    }: {
        /** Current value as `YYYY-MM-DD`, or `""` when unset. */
        value?: string;
        /** `data-testid` of the readonly input; the trigger button uses `${testid}-btn`. */
        testid: string;
        /** Receives the native `change` event of the readonly input (value already applied). */
        onchange?: (event: Event) => void;
        /** Shows the Clear button in the popover. */
        clearable?: boolean;
        /** Earliest selectable date (`YYYY-MM-DD`); earlier days are disabled. */
        min?: string;
        /** Overrides "today" for tests; defaults to the local date. */
        today?: string;
        /** Larger touch target for the mobile sheet. */
        touch?: boolean;
    } = $props();

    let open = $state(false);
    let viewYear = $state(2026);
    let viewMonth = $state(1);
    let focusDate = $state<DateStr>("");
    let hoverDate = $state<DateStr | null>(null);
    let left = $state(0);
    let top = $state(0);
    let width = $state(296);

    let rootEl = $state<HTMLDivElement | undefined>(undefined);
    let inputEl = $state<HTMLInputElement | undefined>(undefined);
    let popoverEl = $state<HTMLDivElement | undefined>(undefined);

    const todayValue = $derived(today !== "" ? today : todayStr());

    function pad2(n: number): string {
        return String(n).padStart(2, "0");
    }

    function monthKey(year: number, month: number): string {
        return `${year}-${pad2(month)}`;
    }

    function daysInMonth(year: number, month: number): number {
        return new Date(year, month, 0).getDate();
    }

    function dateOf(year: number, month: number, day: number): DateStr {
        return `${year}-${pad2(month)}-${pad2(day)}`;
    }

    interface DayCell {
        date: DateStr;
        day: number;
        info: DayInfo;
        disabled: boolean;
    }

    const WEEKDAY_REFERENCE_MONDAY = "2024-01-01";

    const weekdayLabels = $derived(
        Array.from({ length: 7 }, (_, i) => formatWeekdayShort(addDays(WEEKDAY_REFERENCE_MONDAY, i)))
    );

    const monthTitle = $derived(formatMonthLabel(monthKey(viewYear, viewMonth)));

    const cells = $derived.by(() => {
        const out: Array<DayCell | null> = [];
        const firstWeekday = new Date(viewYear, viewMonth - 1, 1).getDay();
        const blanks = (firstWeekday + 6) % 7; // Monday-first
        for (let i = 0; i < blanks; i++) {
            out.push(null);
        }
        const count = daysInMonth(viewYear, viewMonth);
        for (let d = 1; d <= count; d++) {
            const date = dateOf(viewYear, viewMonth, d);
            out.push({
                date,
                day: d,
                info: getDayInfo(date),
                disabled: min !== "" && date < min
            });
        }
        return out;
    });

    const viewHasData = $derived(hasHolidayData(viewYear));

    const prevDisabled = $derived(
        min !== "" && addDays(dateOf(viewYear, viewMonth, 1), -1) < min
    );
    const todayDisabled = $derived(min !== "" && todayValue < min);

    function dayLabel(info: DayInfo): string {
        const dateLabel = `${formatYearMonthDayLabel(info.date)} ${formatWeekdayShort(info.date)}`;
        if (info.kind === "holiday") {
            const nameKey = holidayNameKey(info.date);
            const name = nameKey !== undefined ? t(nameKey) : "";
            return `${dateLabel} ${name} ${t("calOff")}`.replace(/\s+/g, " ").trim();
        }
        if (info.kind === "makeup") {
            return `${dateLabel} ${t("calWork")}`;
        }
        return dateLabel;
    }

    function dayFootText(info: DayInfo): string {
        const dateLabel = `${formatYearMonthDayLabel(info.date)} ${formatWeekdayShort(info.date)}`;
        if (info.kind === "holiday") {
            const nameKey = holidayNameKey(info.date);
            return tf("calFootHoliday", {
                date: dateLabel,
                name: nameKey !== undefined ? t(nameKey) : "",
                badge: t("calOff")
            });
        }
        if (info.kind === "makeup") {
            return tf("calFootMakeup", { date: dateLabel, badge: t("calWork") });
        }
        if (info.kind === "weekend") {
            return tf("calFootWeekend", { date: dateLabel });
        }
        return dateLabel;
    }

    const footInfo = $derived.by(() => {
        if (hoverDate === null) {
            return null;
        }
        try {
            return dayFootText(getDayInfo(hoverDate));
        } catch {
            return null;
        }
    });

    function setViewFromDate(date: DateStr): void {
        const [y, m] = date.split("-").map(Number);
        viewYear = y;
        viewMonth = m;
    }

    function position(): void {
        if (!rootEl) {
            return;
        }
        const rect = rootEl.getBoundingClientRect();
        const vw = window.innerWidth || 1024;
        const vh = window.innerHeight || 768;
        width = Math.min(296, vw - 16);
        const height = popoverEl?.getBoundingClientRect().height || 340;
        let x = rect.left;
        if (x + width > vw - 8) {
            x = vw - width - 8;
        }
        if (x < 8) {
            x = 8;
        }
        let y = rect.bottom + 4;
        if (y + height > vh - 8) {
            y = rect.top - height - 4;
            if (y < 8) {
                y = 8;
            }
        }
        left = x;
        top = y;
    }

    let initialFocus = false;

    async function focusDay(date: DateStr): Promise<void> {
        await tick();
        const el = popoverEl?.querySelector<HTMLButtonElement>(
            `.cal-day[data-date="${date}"]`
        );
        el?.focus({ preventScroll: true });
    }

    function initialDate(): DateStr {
        if (isDateStr(value)) {
            return value;
        }
        if (min !== "" && todayValue < min) {
            return min;
        }
        return todayValue;
    }

    function openCalendar(): void {
        if (open) {
            return;
        }
        const initial = initialDate();
        focusDate = initial;
        setViewFromDate(initial);
        hoverDate = null;
        open = true;
        claimPopover(closeFromRegistry);
        void tick().then(() => {
            position();
            initialFocus = true;
            void focusDay(focusDate).then(() => {
                initialFocus = false;
            });
        });
    }

    function close(refocus: boolean): void {
        if (!open) {
            return;
        }
        open = false;
        hoverDate = null;
        releasePopover(closeFromRegistry);
        if (refocus) {
            void tick().then(() => inputEl?.focus());
        }
    }

    function closeFromRegistry(): void {
        close(false);
    }

    onDestroy(() => releasePopover(closeFromRegistry));

    function applyValue(next: string, refocus: boolean): void {
        const input = inputEl;
        if (input) {
            input.value = next;
            input.dispatchEvent(new Event("change", { bubbles: true }));
        }
        close(refocus);
    }

    function selectDate(date: DateStr): void {
        if (min !== "" && date < min) {
            return;
        }
        applyValue(date, true);
    }

    function selectToday(): void {
        if (todayDisabled) {
            return;
        }
        applyValue(todayValue, true);
    }

    function clearValue(): void {
        if (!clearable) {
            return;
        }
        applyValue("", true);
    }

    function toggleOpen(): void {
        if (open) {
            close(false);
        } else {
            openCalendar();
        }
    }

    function handleInputChange(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        const next = input.value;
        const valid = isDateStr(next) || (clearable && next === "");
        if (!valid) {
            input.value = value;
            return;
        }
        onchange?.(event);
    }

    function handleInputKeydown(event: KeyboardEvent): void {
        if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
            event.preventDefault();
            openCalendar();
        }
    }

    function setFocusDate(next: DateStr): void {
        focusDate = next;
        setViewFromDate(next);
        void focusDay(next);
    }

    function moveFocus(deltaDays: number): void {
        if (focusDate === "") {
            return;
        }
        const candidate = addDays(focusDate, deltaDays);
        if (min !== "" && candidate < min) {
            return;
        }
        setFocusDate(candidate);
    }

    function changeMonth(delta: number): void {
        let year = viewYear;
        let month = viewMonth + delta;
        if (month < 1) {
            month = 12;
            year -= 1;
        } else if (month > 12) {
            month = 1;
            year += 1;
        }
        const day = Math.min(
            Number(focusDate.slice(8, 10)) || 1,
            daysInMonth(year, month)
        );
        let next = dateOf(year, month, day);
        if (min !== "" && next < min) {
            if (monthKey(year, month) < monthKey(Number(min.slice(0, 4)), Number(min.slice(5, 7)))) {
                return;
            }
            next = min;
        }
        focusDate = next;
        viewYear = year;
        viewMonth = month;
        void focusDay(next);
    }

    function handlePopoverKeydown(event: KeyboardEvent): void {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close(true);
            return;
        }
        const step: Record<string, number> = {
            ArrowLeft: -1,
            ArrowRight: 1,
            ArrowUp: -7,
            ArrowDown: 7
        };
        if (event.key in step) {
            event.preventDefault();
            event.stopPropagation();
            moveFocus(step[event.key]);
            return;
        }
        if (event.key === "PageUp" || event.key === "PageDown") {
            event.preventDefault();
            event.stopPropagation();
            changeMonth(event.key === "PageUp" ? -1 : 1);
            return;
        }
        if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            event.stopPropagation();
            if (focusDate === "") {
                return;
            }
            const weekday = new Date(
                Number(focusDate.slice(0, 4)),
                Number(focusDate.slice(5, 7)) - 1,
                Number(focusDate.slice(8, 10))
            ).getDay();
            const mondayOffset = (weekday + 6) % 7;
            const candidate =
                event.key === "Home"
                    ? addDays(focusDate, -mondayOffset)
                    : addDays(focusDate, 6 - mondayOffset);
            if (min !== "" && candidate < min) {
                return;
            }
            setFocusDate(candidate);
            return;
        }
        if (event.key === "Enter" || event.key === " ") {
            const target = event.target as HTMLElement | null;
            const dayButton = target?.closest<HTMLButtonElement>(".cal-day");
            if (dayButton !== null && dayButton !== undefined) {
                event.preventDefault();
                event.stopPropagation();
                const date = dayButton.dataset.date ?? "";
                if (date !== "") {
                    selectDate(date);
                }
            }
        }
    }

    $effect(() => {
        if (!open) {
            return;
        }
        const handleOutside = (event: Event): void => {
            const target = event.target as Node | null;
            if (target === null) {
                return;
            }
            if (rootEl?.contains(target) || popoverEl?.contains(target)) {
                return;
            }
            close(false);
        };
        const handleWindowKeydown = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close(true);
            }
        };
        const handleReposition = (): void => position();
        document.addEventListener("mousedown", handleOutside, true);
        document.addEventListener("click", handleOutside, true);
        window.addEventListener("keydown", handleWindowKeydown, true);
        window.addEventListener("resize", handleReposition);
        window.addEventListener("scroll", handleReposition, true);
        return () => {
            document.removeEventListener("mousedown", handleOutside, true);
            document.removeEventListener("click", handleOutside, true);
            window.removeEventListener("keydown", handleWindowKeydown, true);
            window.removeEventListener("resize", handleReposition);
            window.removeEventListener("scroll", handleReposition, true);
        };
    });

    function dayClasses(cell: DayCell): string {
        const classes = ["cal-day"];
        if (cell.info.kind === "holiday") {
            classes.push("is-holiday");
        } else if (cell.info.kind === "makeup") {
            classes.push("is-makeup");
        } else if (cell.info.weekday === 6) {
            classes.push("is-saturday");
        } else if (cell.info.weekday === 0) {
            classes.push("is-sunday");
        }
        if (cell.date === value) {
            classes.push("is-selected");
        }
        if (cell.date === todayValue) {
            classes.push("is-today");
        }
        if (cell.disabled) {
            classes.push("is-disabled");
        }
        return classes.join(" ");
    }
</script>

<div class="cal-field" class:is-touch={touch} bind:this={rootEl}>
    <input
        class="cal-input"
        type="text"
        readonly
        data-testid={testid}
        value={value}
        placeholder={t("calPlaceholder")}
        role="combobox"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="cal-popover-{testid}"
        bind:this={inputEl}
        onclick={openCalendar}
        onkeydown={handleInputKeydown}
        onchange={handleInputChange}
    />
    <button
        class="cal-trigger"
        type="button"
        data-testid="{testid}-btn"
        aria-label={t("calOpen")}
        aria-haspopup="dialog"
        aria-expanded={open}
        onclick={toggleOpen}
    >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="1.5" y="3" width="13" height="11.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"></rect>
            <path d="M1.5 6.2h13M5 1.5v3M11 1.5v3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"></path>
        </svg>
    </button>
</div>

{#if open}
    <div
        class="cal-popover"
        id="cal-popover-{testid}"
        data-testid="cal-popover"
        role="dialog"
        tabindex="-1"
        aria-label={monthTitle}
        style="left: {left}px; top: {top}px; width: {width}px;"
        bind:this={popoverEl}
        onkeydown={handlePopoverKeydown}
    >
        <div class="cal-head">
            <button
                class="cal-nav"
                type="button"
                data-testid="cal-prev"
                aria-label={t("calPrevMonth")}
                disabled={prevDisabled}
                onclick={() => changeMonth(-1)}
            >‹</button>
            <div class="cal-title" data-testid="cal-title" aria-live="polite">{monthTitle}</div>
            <button
                class="cal-nav"
                type="button"
                data-testid="cal-next"
                aria-label={t("calNextMonth")}
                onclick={() => changeMonth(1)}
            >›</button>
            <button
                class="cal-today"
                type="button"
                data-testid="cal-today"
                disabled={todayDisabled}
                onclick={selectToday}
            >{t("calToday")}</button>
        </div>

        <div class="cal-weekdays" aria-hidden="true">
            {#each weekdayLabels as label, index}
                <span class="cal-weekday" class:is-weekend={index >= 5}>{label}</span>
            {/each}
        </div>

        <div class="cal-grid" role="grid">
            {#each cells as cell, index (cell === null ? `blank-${index}` : cell.date)}
                {#if cell === null}
                    <span class="cal-blank" aria-hidden="true"></span>
                {:else}
                    <button
                        type="button"
                        role="gridcell"
                        class={dayClasses(cell)}
                        data-testid="cal-day-{cell.date}"
                        data-kind={cell.info.kind}
                        data-date={cell.date}
                        disabled={cell.disabled}
                        aria-label={dayLabel(cell.info)}
                        aria-selected={cell.date === value}
                        tabindex={cell.date === focusDate ? 0 : -1}
                        onclick={() => selectDate(cell.date)}
                        onmouseenter={() => (hoverDate = cell.date)}
                        onmouseleave={() => {
                            if (hoverDate === cell.date) {
                                hoverDate = null;
                            }
                        }}
                        onfocus={() => {
                            if (initialFocus) {
                                return;
                            }
                            hoverDate = cell.date;
                        }}
                        onblur={() => {
                            if (hoverDate === cell.date) {
                                hoverDate = null;
                            }
                        }}
                    >
                        <span class="cal-num">{cell.day}</span>
                        {#if cell.info.kind === "holiday"}
                            <span class="cal-badge cal-badge-off">{t("calOff")}</span>
                            <span class="cal-festival">{t(holidayShortNameKey(cell.date) ?? "")}</span>
                        {:else if cell.info.kind === "makeup"}
                            <span class="cal-badge cal-badge-work">{t("calWork")}</span>
                        {/if}
                    </button>
                {/if}
            {/each}
        </div>

        <div class="cal-foot" data-testid="cal-foot">
            {#if footInfo !== null}
                <span class="cal-foot-info">{footInfo}</span>
            {:else if viewHasData}
                <span class="cal-legend">
                    <span class="cal-badge cal-badge-off">{t("calOff")}</span>
                    <span>{t("calLegendOff")}</span>
                    <span class="cal-badge cal-badge-work">{t("calWork")}</span>
                    <span>{t("calLegendWork")}</span>
                </span>
            {/if}
        </div>

        {#if clearable}
            <div class="cal-actions">
                <button
                    class="cal-clear"
                    type="button"
                    data-testid="cal-clear"
                    onclick={clearValue}
                >{t("calClear")}</button>
            </div>
        {/if}
    </div>
{/if}

<style>
    .cal-field {
        display: flex;
        align-items: stretch;
        gap: 0;
        min-width: 0;
    }

    .cal-input {
        flex: 1 1 auto;
        min-width: 0;
        padding: 4px 8px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-right: 0;
        border-radius: 4px 0 0 4px;
        background: var(--b3-theme-background, #fff);
        color: inherit;
        font: inherit;
        font-size: 13px;
        cursor: pointer;
    }

    .cal-input:focus-visible {
        outline: 2px solid var(--daily-todo-accent, #409eba);
        outline-offset: -1px;
    }

    .cal-trigger {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
        width: 30px;
        padding: 0;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 0 4px 4px 0;
        background: var(--b3-theme-surface, #f2f3f5);
        color: var(--b3-theme-on-surface, #6b7280);
        cursor: pointer;
    }

    .cal-trigger:hover {
        color: var(--b3-theme-on-background, #1f2328);
    }

    .cal-field.is-touch .cal-input {
        min-height: 40px;
        padding: 0 10px;
        border-radius: 8px 0 0 8px;
        font-size: 14px;
    }

    .cal-field.is-touch .cal-trigger {
        width: 40px;
        border-radius: 0 8px 8px 0;
    }

    .cal-popover {
        position: fixed;
        z-index: 100;
        box-sizing: border-box;
        padding: 8px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 8px;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-background, #1f2328);
        box-shadow: 0 8px 24px rgb(0 0 0 / 18%);
        font-size: 12px;
        user-select: none;
    }

    .cal-head {
        display: flex;
        align-items: center;
        gap: 2px;
        margin-bottom: 4px;
    }

    .cal-nav {
        width: 28px;
        height: 28px;
        padding: 0;
        border: 0;
        border-radius: 4px;
        background: transparent;
        color: inherit;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
    }

    .cal-nav:hover:not(:disabled) {
        background: var(--b3-theme-surface, #f2f3f5);
    }

    .cal-nav:disabled,
    .cal-today:disabled {
        opacity: 0.4;
        cursor: default;
    }

    .cal-title {
        flex: 1 1 auto;
        text-align: center;
        font-size: 13px;
        font-weight: 600;
        white-space: nowrap;
    }

    .cal-today {
        height: 28px;
        padding: 0 8px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 4px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    .cal-today:hover:not(:disabled) {
        background: var(--b3-theme-surface, #f2f3f5);
    }

    .cal-weekdays {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
        margin-bottom: 2px;
    }

    .cal-weekday {
        padding: 2px 0;
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 11px;
        text-align: center;
    }

    .cal-weekday.is-weekend {
        color: var(--b3-theme-on-surface, #6b7280);
    }

    .cal-grid {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
        gap: 1px;
    }

    .cal-blank {
        min-height: 44px;
    }

    .cal-day {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 1px;
        min-width: 0;
        min-height: 44px;
        padding: 2px 0;
        border: 1px solid transparent;
        border-radius: 6px;
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
    }

    .cal-day:hover:not(:disabled) {
        background: var(--b3-theme-surface, #f2f3f5);
    }

    .cal-day:focus-visible {
        outline: 2px solid var(--daily-todo-accent, #409eba);
        outline-offset: -1px;
    }

    .cal-day.is-selected {
        background: var(--daily-todo-accent, #409eba);
        color: #fff;
    }

    .cal-day.is-selected .cal-num,
    .cal-day.is-selected .cal-festival,
    .cal-day.is-selected .cal-badge {
        color: #fff;
    }

    .cal-day.is-today {
        border-color: var(--daily-todo-accent, #409eba);
    }

    .cal-day.is-disabled {
        opacity: 0.35;
        cursor: default;
    }

    .cal-num {
        font-size: 13px;
        line-height: 1.2;
    }

    .cal-day.is-saturday .cal-num {
        color: #5b6b7a;
        font-weight: 700;
    }

    .cal-day.is-sunday .cal-num {
        color: var(--b3-theme-error, #c94b4b);
    }

    .cal-day.is-holiday .cal-num {
        color: var(--b3-theme-error, #c94b4b);
        font-weight: 700;
    }

    .cal-day.is-holiday.is-selected .cal-num,
    .cal-day.is-saturday.is-selected .cal-num,
    .cal-day.is-sunday.is-selected .cal-num {
        color: #fff;
    }

    .cal-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 14px;
        padding: 0 2px;
        border-radius: 3px;
        font-size: 9px;
        line-height: 1.35;
    }

    .cal-day > .cal-badge {
        position: absolute;
        top: 1px;
        right: 1px;
    }

    .cal-badge-off {
        background: var(--b3-theme-error, #c94b4b);
        color: #fff;
    }

    .cal-badge-work {
        background: var(--b3-theme-on-surface, #6b7280);
        color: var(--b3-theme-background, #fff);
    }

    .cal-day.is-selected .cal-badge-off,
    .cal-day.is-selected .cal-badge-work {
        background: #fff;
        color: var(--daily-todo-accent, #409eba);
    }

    .cal-festival {
        max-width: 100%;
        overflow: hidden;
        color: var(--b3-theme-error, #c94b4b);
        font-size: 9px;
        line-height: 1.1;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .cal-foot {
        min-height: 18px;
        margin-top: 6px;
        padding-top: 6px;
        border-top: 1px solid var(--b3-border-color, #e5e7eb);
        color: var(--b3-theme-on-surface, #6b7280);
        font-size: 11px;
        line-height: 1.4;
    }

    .cal-legend {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex-wrap: wrap;
    }

    .cal-actions {
        display: flex;
        justify-content: flex-end;
        margin-top: 6px;
    }

    .cal-clear {
        height: 26px;
        padding: 0 10px;
        border: 1px solid var(--b3-border-color, #d7dae0);
        border-radius: 4px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    .cal-clear:hover {
        background: var(--b3-theme-surface, #f2f3f5);
    }

    :global([data-theme-mode="dark"]) .cal-day.is-saturday .cal-num {
        color: #9fb4c7;
    }

    :global([data-theme-mode="dark"]) .cal-day.is-sunday .cal-num,
    :global([data-theme-mode="dark"]) .cal-day.is-holiday .cal-num,
    :global([data-theme-mode="dark"]) .cal-festival {
        color: var(--b3-theme-error, #f08a84);
    }
</style>
