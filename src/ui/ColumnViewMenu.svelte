<script lang="ts">
    import { tick } from "svelte";
    import { t } from "@/i18n";
    import type { ColumnViewMode } from "@/model/tasks";

    interface Props {
        mode: ColumnViewMode;
        onChange: (mode: ColumnViewMode) => void;
    }

    let { mode, onChange }: Props = $props();

    const MODES: ColumnViewMode[] = ["flat", "priority", "start", "due"];

    let open = $state(false);
    let rootEl = $state<HTMLDivElement | null>(null);
    let buttonEl = $state<HTMLButtonElement | null>(null);
    let menuEl = $state<HTMLDivElement | null>(null);

    function label(value: ColumnViewMode): string {
        switch (value) {
            case "priority":
                return t("columnViewPriority", "按优先级");
            case "start":
                return t("columnViewStart", "按开始日期");
            case "due":
                return t("columnViewDue", "按到期日期");
            default:
                return t("columnViewAll", "全部展示");
        }
    }

    function menuItems(): HTMLElement[] {
        if (menuEl === null) {
            return [];
        }
        return [...menuEl.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    }

    async function toggle(): Promise<void> {
        if (open) {
            open = false;
            return;
        }
        open = true;
        await tick();
        const items = menuItems();
        items[Math.max(0, MODES.indexOf(mode))]?.focus();
    }

    function choose(value: ColumnViewMode): void {
        open = false;
        onChange(value);
        void tick().then(() => buttonEl?.focus());
    }

    function handleKeydown(event: KeyboardEvent): void {
        if (!open) {
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            open = false;
            void tick().then(() => buttonEl?.focus());
            return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
            return;
        }
        event.preventDefault();
        const items = menuItems();
        if (items.length === 0) {
            return;
        }
        const current = items.indexOf(document.activeElement as HTMLElement);
        const delta = event.key === "ArrowDown" ? 1 : -1;
        items[(current + delta + items.length) % items.length].focus();
    }

    $effect(() => {
        if (!open) {
            return;
        }
        function onPointerDown(event: PointerEvent): void {
            if (rootEl !== null && !rootEl.contains(event.target as Node)) {
                open = false;
            }
        }
        document.addEventListener("pointerdown", onPointerDown, true);
        return () => document.removeEventListener("pointerdown", onPointerDown, true);
    });
</script>

<div class="column-view" bind:this={rootEl}>
    <button
        class="column-view-button"
        type="button"
        data-testid="column-view-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("columnViewAria", "显示方式")}
        onclick={() => void toggle()}
        bind:this={buttonEl}
    >
        <span>{label(mode)}</span>
        <span class="column-view-caret" aria-hidden="true">▾</span>
    </button>
    {#if open}
        <div
            class="column-view-menu"
            role="menu"
            tabindex="-1"
            data-testid="column-view-menu"
            aria-label={t("columnViewAria", "显示方式")}
            bind:this={menuEl}
            onkeydown={handleKeydown}
        >
            {#each MODES as value (value)}
                <button
                    class="column-view-item"
                    type="button"
                    role="menuitemradio"
                    data-testid="column-view-{value}"
                    aria-checked={mode === value}
                    onclick={() => choose(value)}
                >
                    <span class="column-view-check" aria-hidden="true"
                        >{mode === value ? "✓" : ""}</span
                    >
                    <span>{label(value)}</span>
                </button>
            {/each}
        </div>
    {/if}
</div>

<style>
    .column-view {
        position: relative;
        display: inline-flex;
        flex: 0 0 auto;
    }

    .column-view-button {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 2px 6px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 4px;
        background: transparent;
        color: var(--b3-theme-on-surface, #5f6368);
        font-size: 12px;
        line-height: 18px;
        cursor: pointer;
    }

    .column-view-button:hover {
        background: var(--b3-list-hover, rgb(0 0 0 / 5%));
    }

    .column-view-caret {
        font-size: 10px;
        opacity: 0.7;
    }

    .column-view-menu {
        position: absolute;
        top: calc(100% + 4px);
        right: 0;
        z-index: 50;
        display: flex;
        min-width: 132px;
        flex-direction: column;
        gap: 1px;
        padding: 4px;
        border: 1px solid var(--b3-border-color, #d0d0d0);
        border-radius: 6px;
        background: var(--b3-theme-background, #fff);
        box-shadow: 0 4px 16px rgb(0 0 0 / 15%);
    }

    .column-view-item {
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
        padding: 4px 8px;
        border: none;
        border-radius: 4px;
        background: none;
        color: var(--b3-theme-on-background, #1f2328);
        font-size: 12px;
        text-align: left;
        cursor: pointer;
    }

    .column-view-item:hover,
    .column-view-item:focus-visible {
        background: var(--b3-theme-primary-lightest, rgb(59 130 246 / 12%));
        outline: none;
    }

    .column-view-check {
        display: inline-block;
        width: 12px;
        color: var(--b3-theme-primary, #3b82f6);
    }
</style>
