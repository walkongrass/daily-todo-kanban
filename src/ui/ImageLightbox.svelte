<script lang="ts">
    import { untrack } from "svelte";
    import { t } from "@/i18n";
    import { imageAssetUrl } from "@/model/images";

    let {
        images,
        startIndex = 0,
        sourceLabel,
        canDelete = false,
        onDelete,
        onClose
    }: {
        images: ReadonlyArray<{ asset: string; alt?: string }>;
        startIndex?: number;
        sourceLabel: string;
        canDelete?: boolean;
        onDelete?(index: number): void;
        onClose(): void;
    } = $props();

    // The start position is captured once on open; paging then owns `index`.
    let index = $state(
        Math.min(
            Math.max(untrack(() => startIndex), 0),
            Math.max(untrack(() => images.length) - 1, 0)
        )
    );

    const current = $derived(images[index]);

    function page(delta: number): void {
        if (images.length === 0) {
            return;
        }
        index = (index + delta + images.length) % images.length;
    }

    function handleKeydown(event: KeyboardEvent): void {
        if (event.key === "Escape") {
            onClose();
            return;
        }
        if (event.key === "ArrowLeft") {
            event.preventDefault();
            page(-1);
            return;
        }
        if (event.key === "ArrowRight") {
            event.preventDefault();
            page(1);
        }
    }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="image-lightbox" data-testid="image-lightbox" role="dialog" aria-modal="true">
    <button
        class="image-lightbox-backdrop"
        data-testid="lightbox-backdrop"
        type="button"
        aria-label={t("close", "关闭")}
        onclick={onClose}
    ></button>
    {#if current}
        <figure class="image-lightbox-figure">
            <img
                class="image-lightbox-image"
                data-testid="lightbox-image"
                src={imageAssetUrl(current.asset)}
                alt={current.alt || ""}
            />
            <figcaption class="image-lightbox-caption">
                <span class="image-lightbox-source">{sourceLabel}</span>
                <span class="image-lightbox-page">{index + 1} / {images.length}</span>
                {#if canDelete}
                    <button
                        class="image-lightbox-button"
                        data-testid="lightbox-delete"
                        type="button"
                        onclick={() => onDelete?.(index)}
                    >{t("imageDelete", "删除图片")}</button>
                {/if}
                <button
                    class="image-lightbox-button"
                    data-testid="lightbox-close"
                    type="button"
                    onclick={onClose}
                >{t("close", "关闭")}</button>
            </figcaption>
        </figure>
    {/if}
</div>

<style>
    .image-lightbox {
        position: fixed;
        inset: 0;
        z-index: 10;
        display: flex;
        align-items: center;
        justify-content: center;
    }

    .image-lightbox-backdrop {
        position: absolute;
        inset: 0;
        padding: 0;
        border: 0;
        background: rgba(0, 0, 0, 0.6);
        cursor: default;
    }

    .image-lightbox-figure {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        max-width: 88vw;
        margin: 0;
    }

    .image-lightbox-image {
        max-width: 88vw;
        max-height: 64vh;
        border-radius: 8px;
        background: #111;
    }

    .image-lightbox-caption {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 6px 12px;
        border-radius: 8px;
        background: rgba(0, 0, 0, 0.65);
        color: #fff;
        font-size: 12px;
    }

    .image-lightbox-source {
        max-width: 44vw;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .image-lightbox-button {
        padding: 2px 8px;
        border: 1px solid rgba(255, 255, 255, 0.5);
        border-radius: 4px;
        background: transparent;
        color: #fff;
        font-size: 12px;
        cursor: pointer;
    }
</style>
