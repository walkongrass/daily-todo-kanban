<script lang="ts">
    import { tick } from "svelte";
    import { showMessage } from "siyuan";
    import { uploadAsset } from "@/api";
    import { t, tf } from "@/i18n";
    import {
        formatImageSize,
        imageAssetUrl,
        insertImageRef,
        parseImageRefs,
        removeImageRef,
        validateImageFile
    } from "@/model/images";
    import { applyMarkdownCommand } from "@/model/markdownEditing";
    import type { MarkdownCommand } from "@/model/markdownEditing";
    import { renderMarkdownHtml } from "@/model/markdownPreview";
    import ImageLightbox from "@/ui/ImageLightbox.svelte";

    let {
        value = $bindable(""),
        heading = "",
        testId,
        inputTestId = "",
        previewTestId = "",
        previewEmptyTestId = "",
        previewImageTestId = "",
        thumbTestId = "",
        dropHintTestId = "",
        placeholder = "",
        imageSourceLabel,
        readOnly = false,
        mobile = false,
        onPendingChange
    }: {
        /** Draft markdown; the owner of the editor keeps the saved baseline. */
        value: string;
        /** Optional heading shown left of the edit/preview toggle. */
        heading?: string;
        /** Prefix for every `data-testid` the editor renders. */
        testId: string;
        /** Overrides for callers with existing test ids. */
        inputTestId?: string;
        previewTestId?: string;
        previewEmptyTestId?: string;
        previewImageTestId?: string;
        thumbTestId?: string;
        dropHintTestId?: string;
        placeholder?: string;
        /** Lightbox source label, e.g. "结论". */
        imageSourceLabel: string;
        /** Read-only rendered preview (no toolbar, toggle or editing). */
        readOnly?: boolean;
        mobile?: boolean;
        /** Reports pending upload counts so a saver can block while uploading. */
        onPendingChange?(counts: { uploading: number; failed: number }): void;
    } = $props();

    type EditorMode = "edit" | "preview";
    type ToolbarCommand = MarkdownCommand | "image";
    type PendingStatus = "uploading" | "failed";

    interface PendingUpload {
        key: number;
        file: File;
        status: PendingStatus;
    }

    interface ToolbarButton {
        command: ToolbarCommand;
        suffix: string;
        labelKey: string;
        labelDefault: string;
    }

    const TOOLBAR: ToolbarButton[] = [
        { command: "heading", suffix: "heading", labelKey: "meetingToolbarHeading", labelDefault: "标题" },
        { command: "bold", suffix: "bold", labelKey: "meetingToolbarBold", labelDefault: "粗体" },
        { command: "italic", suffix: "italic", labelKey: "meetingToolbarItalic", labelDefault: "斜体" },
        { command: "ul", suffix: "ul", labelKey: "meetingToolbarBulletList", labelDefault: "无序列表" },
        { command: "ol", suffix: "ol", labelKey: "meetingToolbarOrderedList", labelDefault: "有序列表" },
        { command: "link", suffix: "link", labelKey: "meetingToolbarLink", labelDefault: "链接" },
        { command: "image", suffix: "image", labelKey: "meetingToolbarImage", labelDefault: "插入图片" }
    ];
    // Visual groups: heading | bold italic | lists | link image.
    const SEPARATOR_BEFORE = new Set<ToolbarCommand>(["bold", "ul", "link"]);

    let mode = $state<EditorMode>("edit");
    let textareaEl = $state<HTMLTextAreaElement | null>(null);
    let fileInputEl = $state<HTMLInputElement | null>(null);
    let pending = $state<PendingUpload[]>([]);
    let uploadSeq = 0;
    let uploadChain: Promise<void> = Promise.resolve();
    let missingAssets = $state<Set<string>>(new Set());
    let lightboxIndex = $state<number | null>(null);
    let dropActive = $state(false);
    // Caret captured when the image picker opens, so a slow pick still inserts
    // where the user was typing before the file dialog stole focus.
    let imageCaret: number | null = null;

    const imageRefs = $derived(parseImageRefs(value));
    const previewHtml = $derived(
        readOnly || mode === "preview" ? renderMarkdownHtml(value) : ""
    );
    const displayHtml = $derived(
        previewImageTestId === "" || previewHtml === ""
            ? previewHtml
            : previewHtml.replace(/<img /g, `<img data-testid="${previewImageTestId}" `)
    );
    const previewEmpty = $derived(value.trim() === "");
    const inputId = $derived(inputTestId !== "" ? inputTestId : `${testId}-input`);
    const previewId = $derived(previewTestId !== "" ? previewTestId : `${testId}-preview`);
    const previewEmptyId = $derived(
        previewEmptyTestId !== "" ? previewEmptyTestId : `${testId}-preview-empty`
    );
    const thumbId = $derived(thumbTestId !== "" ? thumbTestId : `${testId}-thumb`);
    const dropHintId = $derived(
        dropHintTestId !== "" ? dropHintTestId : `${testId}-drop-hint`
    );

    $effect(() => {
        if (onPendingChange === undefined) {
            return;
        }
        const uploading = pending.filter((entry) => entry.status === "uploading").length;
        const failed = pending.filter((entry) => entry.status === "failed").length;
        onPendingChange({ uploading, failed });
    });

    function setMode(next: EditorMode): void {
        if (mode === next) {
            return;
        }
        mode = next;
    }

    /**
     * Applies a full-text rewrite while trying to keep the native undo stack:
     * select only the changed span and let `execCommand("insertText")` replace
     * it. Falls back to assigning the value and restoring the caret.
     */
    async function applyTextEdit(
        nextText: string,
        selectionStart: number,
        selectionEnd: number
    ): Promise<void> {
        const element = textareaEl;
        if (element === null) {
            value = nextText;
            return;
        }
        if (nextText !== value) {
            let applied = false;
            try {
                const oldLen = value.length;
                const newLen = nextText.length;
                let prefix = 0;
                const maxPrefix = Math.min(oldLen, newLen);
                while (
                    prefix < maxPrefix &&
                    value.charCodeAt(prefix) === nextText.charCodeAt(prefix)
                ) {
                    prefix += 1;
                }
                let suffix = 0;
                const maxSuffix = Math.min(oldLen - prefix, newLen - prefix);
                while (
                    suffix < maxSuffix &&
                    value.charCodeAt(oldLen - 1 - suffix) ===
                        nextText.charCodeAt(newLen - 1 - suffix)
                ) {
                    suffix += 1;
                }
                const inserted = nextText.slice(prefix, newLen - suffix);
                element.focus();
                element.setSelectionRange(prefix, oldLen - suffix);
                if (inserted !== "" && typeof document.execCommand === "function") {
                    applied = document.execCommand("insertText", false, inserted);
                }
                if (applied && element.value !== nextText) {
                    applied = false;
                }
            } catch {
                applied = false;
            }
            if (!applied) {
                value = nextText;
                await tick();
                element.focus();
            }
        } else {
            element.focus();
        }
        await tick();
        const start = Math.max(0, Math.min(selectionStart, nextText.length));
        const end = Math.max(start, Math.min(selectionEnd, nextText.length));
        element.setSelectionRange(start, end);
    }

    function runToolbar(command: ToolbarCommand): void {
        if (command === "image") {
            imageCaret = textareaEl !== null ? textareaEl.selectionStart : value.length;
            fileInputEl?.click();
            return;
        }
        const element = textareaEl;
        if (element === null) {
            return;
        }
        const start = element.selectionStart ?? value.length;
        const end = element.selectionEnd ?? start;
        const result = applyMarkdownCommand(command, value, start, end, {
            linkText: t("meetingLinkText", "链接文字")
        });
        void applyTextEdit(result.text, result.start, result.end);
    }

    function imageErrorMessage(key: "imageTypeError" | "imageSizeError", file: File): string {
        if (key === "imageSizeError") {
            return tf("imageSizeError", { size: formatImageSize(file.size) });
        }
        return t("imageTypeError", "仅支持 PNG / JPG / WebP 图片，其他格式请先转换。");
    }

    function clipboardImageFiles(event: ClipboardEvent): File[] {
        const items = event.clipboardData?.items;
        if (!items) {
            return [];
        }
        const files: File[] = [];
        for (let index = 0; index < items.length; index += 1) {
            const item = items[index];
            if (item.kind === "file" && item.type.startsWith("image/")) {
                const file = item.getAsFile();
                if (file !== null) {
                    files.push(file);
                }
            }
        }
        return files;
    }

    /**
     * Validates files, queues them in trigger order and uploads them one at a
     * time; each success inserts its reference at the captured caret, then
     * advances the caret so a multi-file batch lands in order.
     */
    function enqueueFiles(files: File[], caret: number): void {
        if (readOnly) {
            return;
        }
        const valid: File[] = [];
        for (const file of files) {
            const invalid = validateImageFile(file);
            if (invalid !== null) {
                showMessage(imageErrorMessage(invalid, file), 5000, "error");
                continue;
            }
            valid.push(file);
        }
        if (valid.length === 0) {
            return;
        }
        const queue: PendingUpload[] = valid.map((file) => ({
            key: ++uploadSeq,
            file,
            status: "uploading"
        }));
        pending = [...pending, ...queue];
        let cursor = Math.max(0, Math.min(caret, value.length));
        for (const item of queue) {
            uploadChain = uploadChain.then(async () => {
                if (!pending.some((entry) => entry.key === item.key)) {
                    return;
                }
                try {
                    const asset = await uploadAsset(item.file);
                    if (!pending.some((entry) => entry.key === item.key)) {
                        return;
                    }
                    pending = pending.filter((entry) => entry.key !== item.key);
                    const inserted = insertImageRef(value, Math.min(cursor, value.length), asset);
                    cursor = inserted.cursor;
                    value = inserted.text;
                    await tick();
                    if (textareaEl !== null) {
                        textareaEl.setSelectionRange(inserted.cursor, inserted.cursor);
                    }
                } catch {
                    pending = pending.map((entry) =>
                        entry.key === item.key ? { ...entry, status: "failed" } : entry
                    );
                }
            });
        }
    }

    function retryPending(key: number): void {
        const item = pending.find((entry) => entry.key === key);
        if (item === undefined || item.status !== "failed") {
            return;
        }
        pending = pending.map((entry) =>
            entry.key === key ? { ...entry, status: "uploading" } : entry
        );
        const caret = textareaEl !== null ? textareaEl.selectionStart : value.length;
        uploadChain = uploadChain.then(async () => {
            if (!pending.some((entry) => entry.key === key)) {
                return;
            }
            try {
                const asset = await uploadAsset(item.file);
                if (!pending.some((entry) => entry.key === key)) {
                    return;
                }
                pending = pending.filter((entry) => entry.key !== key);
                const inserted = insertImageRef(value, Math.min(caret, value.length), asset);
                value = inserted.text;
                await tick();
                if (textareaEl !== null) {
                    textareaEl.setSelectionRange(inserted.cursor, inserted.cursor);
                }
            } catch {
                pending = pending.map((entry) =>
                    entry.key === key ? { ...entry, status: "failed" } : entry
                );
            }
        });
    }

    function discardPending(key: number): void {
        pending = pending.filter((entry) => entry.key !== key);
    }

    function handleFileChange(event: Event): void {
        const input = event.currentTarget as HTMLInputElement;
        const files = Array.from(input.files ?? []);
        input.value = "";
        const caret =
            imageCaret ?? (textareaEl !== null ? textareaEl.selectionStart : value.length);
        imageCaret = null;
        enqueueFiles(files, caret);
    }

    function handlePaste(event: ClipboardEvent): void {
        const files = clipboardImageFiles(event);
        if (files.length === 0) {
            return;
        }
        event.preventDefault();
        const caret = textareaEl !== null ? textareaEl.selectionStart : value.length;
        enqueueFiles(files, caret);
    }

    function dragHandlers(node: HTMLElement) {
        function handleDragOver(event: DragEvent): void {
            const types = event.dataTransfer?.types;
            if (types === undefined || !Array.from(types).includes("Files")) {
                return;
            }
            event.preventDefault();
            if (event.dataTransfer !== null) {
                event.dataTransfer.dropEffect = "copy";
            }
            dropActive = true;
        }
        function handleDragLeave(event: DragEvent): void {
            const related = event.relatedTarget;
            if (related instanceof Node && node.contains(related)) {
                return;
            }
            dropActive = false;
        }
        function handleDrop(event: DragEvent): void {
            event.preventDefault();
            dropActive = false;
            const files = event.dataTransfer?.files
                ? Array.from(event.dataTransfer.files)
                : [];
            if (files.length === 0) {
                return;
            }
            const caret =
                textareaEl !== null && document.activeElement === textareaEl
                    ? textareaEl.selectionStart
                    : value.length;
            enqueueFiles(files, caret);
        }
        node.addEventListener("dragover", handleDragOver);
        node.addEventListener("dragleave", handleDragLeave);
        node.addEventListener("drop", handleDrop);
        return {
            destroy() {
                node.removeEventListener("dragover", handleDragOver);
                node.removeEventListener("dragleave", handleDragLeave);
                node.removeEventListener("drop", handleDrop);
            }
        };
    }

    function markMissing(asset: string): void {
        if (missingAssets.has(asset)) {
            return;
        }
        missingAssets = new Set([...missingAssets, asset]);
    }

    function removeImage(asset: string): void {
        const result = removeImageRef(value, asset);
        if (result.removed) {
            value = result.text;
        }
    }

    function openLightbox(index: number): void {
        if (imageRefs.length === 0) {
            return;
        }
        lightboxIndex = Math.max(0, Math.min(index, imageRefs.length - 1));
    }

    /** Decodes a percent-encoded asset path; malformed escapes stay as-is. */
    function decodeAssetPath(value: string): string {
        try {
            return decodeURIComponent(value);
        } catch {
            return value;
        }
    }

    function previewClick(node: HTMLElement) {
        function handleClick(event: MouseEvent): void {
            const target = event.target instanceof Element ? event.target : null;
            if (target === null) {
                return;
            }
            const anchor = target.closest("a");
            if (anchor !== null) {
                event.preventDefault();
                const href = anchor.getAttribute("href") ?? "";
                if (/^(https?:|mailto:)/i.test(href)) {
                    try {
                        window.open(href, "_blank", "noopener,noreferrer");
                    } catch {
                        // Opening the system browser is best-effort.
                    }
                }
                return;
            }
            const image = target.closest("img");
            if (image !== null) {
                const src = image.getAttribute("src") ?? "";
                // Rendered HTML percent-encodes non-ASCII asset names (e.g.
                // `assets/微信图片.jpg`), so compare decoded paths.
                const rawAsset = src.startsWith("/") ? src.slice(1) : src;
                const asset = decodeAssetPath(rawAsset);
                const index = imageRefs.findIndex(
                    (ref) => decodeAssetPath(ref.asset) === asset
                );
                if (index !== -1) {
                    event.preventDefault();
                    openLightbox(index);
                }
            }
        }
        node.addEventListener("click", handleClick);
        return {
            destroy() {
                node.removeEventListener("click", handleClick);
            }
        };
    }
</script>

<section
    class="md-editor"
    class:is-mobile={mobile}
    class:is-drop-active={dropActive}
    use:dragHandlers
>
    {#if !readOnly}
        <div class="md-editor-head" class:is-bare={heading === ""}>
            {#if heading !== ""}
                <h3 class="md-editor-heading">{heading}</h3>
            {/if}
            <div class="md-mode">
                <button
                    class="md-mode-btn"
                    type="button"
                    data-testid="{testId}-mode-edit"
                    aria-pressed={mode === "edit"}
                    onclick={() => setMode("edit")}
                >{t("meetingConclusionEdit", "编辑")}</button>
                <button
                    class="md-mode-btn"
                    type="button"
                    data-testid="{testId}-mode-preview"
                    aria-pressed={mode === "preview"}
                    onclick={() => setMode("preview")}
                >{t("meetingConclusionPreview", "预览")}</button>
            </div>
        </div>

        <div class="md-edit" hidden={mode !== "edit"}>
            <div class="md-toolbar" role="toolbar" data-testid="{testId}-toolbar">
                {#each TOOLBAR as button (button.command)}
                    {#if SEPARATOR_BEFORE.has(button.command)}
                        <span class="md-tool-sep" aria-hidden="true"></span>
                    {/if}
                    <button
                        class="md-tool"
                        type="button"
                        data-testid="{testId}-tool-{button.suffix}"
                        aria-label={t(button.labelKey, button.labelDefault)}
                        title={t(button.labelKey, button.labelDefault)}
                        onmousedown={(event) => event.preventDefault()}
                        onclick={() => runToolbar(button.command)}
                    >
                        {#if button.command === "heading"}
                            <span class="md-tb-h">H<sub>2</sub></span>
                        {:else if button.command === "bold"}
                            <span class="md-tb-b">B</span>
                        {:else if button.command === "italic"}
                            <span class="md-tb-i">I</span>
                        {:else if button.command === "ul"}
                            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                                <circle cx="2.5" cy="4" r="1.2" fill="currentColor" />
                                <circle cx="2.5" cy="8" r="1.2" fill="currentColor" />
                                <circle cx="2.5" cy="12" r="1.2" fill="currentColor" />
                                <path
                                    d="M6 4h8M6 8h8M6 12h8"
                                    stroke="currentColor"
                                    stroke-width="1.5"
                                    stroke-linecap="round"
                                />
                            </svg>
                        {:else if button.command === "ol"}
                            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                                <text x="0" y="5.2" font-size="4.6" fill="currentColor">1</text>
                                <text x="0" y="9.8" font-size="4.6" fill="currentColor">2</text>
                                <text x="0" y="14.4" font-size="4.6" fill="currentColor">3</text>
                                <path
                                    d="M6 4h8M6 8h8M6 12h8"
                                    stroke="currentColor"
                                    stroke-width="1.5"
                                    stroke-linecap="round"
                                />
                            </svg>
                        {:else if button.command === "link"}
                            <svg
                                viewBox="0 0 16 16"
                                width="15"
                                height="15"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.4"
                                stroke-linecap="round"
                                aria-hidden="true"
                            >
                                <path d="M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-1 1" />
                                <path d="M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l1-1" />
                            </svg>
                        {:else}
                            <svg
                                viewBox="0 0 16 16"
                                width="15"
                                height="15"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.4"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                aria-hidden="true"
                            >
                                <rect x="2" y="3" width="12" height="10" rx="1.6" />
                                <circle cx="5.6" cy="6.4" r="1.1" />
                                <path d="M2.5 11.2 6 8l2.4 2.2L10.5 8l3 3" />
                            </svg>
                        {/if}
                    </button>
                {/each}
            </div>

            <textarea
                class="md-textarea"
                data-testid={inputId}
                placeholder={placeholder}
                bind:this={textareaEl}
                bind:value={value}
                onpaste={handlePaste}
            ></textarea>
            <input
                class="md-file-input"
                data-testid="{testId}-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                bind:this={fileInputEl}
                onchange={handleFileChange}
            />
            <div class="md-hint"
                >{t("meetingConclusionHint", "支持 Markdown；可直接粘贴或拖拽图片")}</div
            >

            {#if imageRefs.length > 0}
                <div class="md-images" data-testid="{testId}-images">
                    <div class="md-images-head">
                        <span class="md-images-title" data-testid="{testId}-image-count"
                            >{tf("imageCount", { n: imageRefs.length })}</span
                        >
                        <span class="md-images-note"
                            >{t("meetingConclusionImagesNote", "点缩略图查看；可直接粘贴或拖拽图片")}</span
                        >
                    </div>
                    <div class="md-thumbs">
                        {#each imageRefs as ref, index (index)}
                            <div class="md-thumb">
                                <button
                                    class="md-thumb-open"
                                    type="button"
                                    data-testid={thumbId}
                                    aria-label={ref.alt !== ""
                                        ? ref.alt
                                        : tf("imageCount", { n: index + 1 })}
                                    onclick={() => openLightbox(index)}
                                >
                                    {#if missingAssets.has(ref.asset)}
                                        <span class="md-thumb-missing"
                                            >{tf("imageMissing", { asset: ref.asset })}</span
                                        >
                                    {:else}
                                        <img
                                            src={imageAssetUrl(ref.asset)}
                                            alt={ref.alt}
                                            onerror={() => markMissing(ref.asset)}
                                        />
                                    {/if}
                                </button>
                                <button
                                    class="md-thumb-remove"
                                    type="button"
                                    data-testid="{thumbId}-remove"
                                    aria-label={t("imageRemove", "移除")}
                                    onclick={() => removeImage(ref.asset)}
                                >×</button>
                            </div>
                        {/each}
                    </div>
                </div>
            {/if}
        </div>
    {/if}

    <div
        class="md-preview"
        class:is-readonly={readOnly}
        data-testid={previewId}
        hidden={readOnly ? false : mode !== "preview"}
        use:previewClick
    >
        {#if readOnly || mode === "preview"}
            {#if previewEmpty}
                <div class="md-preview-empty" data-testid={previewEmptyId}
                    >{t("meetingConclusionPreviewEmpty", "还没有可预览的内容")}</div
                >
            {:else if displayHtml !== ""}
                {@html displayHtml}
            {:else}
                <pre class="md-preview-plain">{value}</pre>
            {/if}
        {/if}
    </div>

    {#if pending.length > 0}
        <div class="md-pending-row">
            {#each pending as item (item.key)}
                {#if item.status === "uploading"}
                    <div class="md-pending" data-testid="{testId}-pending">
                        <span>{t("imageUploading", "上传中…")}</span>
                    </div>
                {:else}
                    <div class="md-pending is-failed" data-testid="{testId}-pending">
                        <span>{t("imageUploadFailed", "上传失败")}</span>
                        <button
                            type="button"
                            data-testid="{testId}-pending-retry"
                            onclick={() => retryPending(item.key)}
                        >{t("imageRetry", "重试")}</button>
                        <button
                            type="button"
                            data-testid="{testId}-pending-remove"
                            onclick={() => discardPending(item.key)}
                        >{t("imageRemove", "移除")}</button>
                    </div>
                {/if}
            {/each}
        </div>
    {/if}

    {#if dropActive}
        <div class="md-drop-hint" data-testid={dropHintId}
            >{t("meetingConclusionDropImage", "松开上传图片")}</div
        >
    {/if}

    {#if lightboxIndex !== null}
        <ImageLightbox
            images={imageRefs}
            startIndex={lightboxIndex}
            sourceLabel={imageSourceLabel}
            onClose={() => (lightboxIndex = null)}
        />
    {/if}
</section>

<style>
    .md-editor {
        display: block;
    }

    .md-editor.is-drop-active {
        outline: 1px dashed var(--b3-theme-primary, #3b82f6);
        outline-offset: 4px;
        border-radius: 6px;
    }

    .md-editor-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 6px;
    }

    .md-editor-head.is-bare {
        justify-content: flex-end;
    }

    .md-editor-heading {
        margin: 0;
        font-size: 0.9rem;
    }

    .md-mode {
        display: inline-flex;
        border: 1px solid var(--b3-border-color, #e5e7eb);
        border-radius: 6px;
        overflow: hidden;
    }

    .md-mode-btn {
        border: none;
        background: transparent;
        color: var(--b3-theme-on-surface, #5f6368);
        font-size: 12px;
        padding: 3px 10px;
        cursor: pointer;
    }

    .md-mode-btn[aria-pressed="true"] {
        background: var(--b3-theme-primary, #3b82f6);
        color: #fff;
    }

    .md-toolbar {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-wrap: nowrap;
        overflow-x: auto;
        margin-bottom: 6px;
        padding: 2px 0;
    }

    .md-tool {
        width: 28px;
        height: 28px;
        flex: 0 0 auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        border: 1px solid var(--b3-border-color, #e5e7eb);
        border-radius: 5px;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-background, #222);
        font-size: 12px;
        cursor: pointer;
    }

    .md-tool:hover {
        background: var(--b3-theme-surface, rgba(0, 0, 0, 0.05));
    }

    .md-tool-sep {
        width: 1px;
        height: 18px;
        flex: 0 0 auto;
        margin: 0 2px;
        background: var(--b3-border-color, #e5e7eb);
    }

    .md-tb-b {
        font-weight: 700;
    }

    .md-tb-i {
        font-style: italic;
    }

    .md-tb-h sub {
        font-size: 8px;
        vertical-align: sub;
    }

    .md-textarea {
        width: 100%;
        box-sizing: border-box;
        min-height: 150px;
        resize: vertical;
        padding: 8px;
        border: 1px solid var(--b3-border-color, #e5e7eb);
        border-radius: 6px;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-background, #222);
        font: inherit;
    }

    .md-hint {
        margin-top: 6px;
        font-size: 12px;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .md-images {
        margin-top: 10px;
    }

    .md-images-head {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 4px;
        font-size: 12px;
    }

    .md-images-title {
        font-weight: 600;
        color: var(--b3-theme-on-surface, #5f6368);
    }

    .md-images-note {
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .md-thumbs {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }

    .md-thumb {
        position: relative;
        width: 62px;
        height: 62px;
    }

    .md-thumb-open {
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        overflow: hidden;
        border: 1px solid var(--b3-border-color, #e5e7eb);
        border-radius: 6px;
        background: var(--b3-theme-surface, #f5f5f5);
        cursor: pointer;
    }

    .md-thumb-open img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
    }

    .md-thumb-missing {
        padding: 2px;
        font-size: 10px;
        line-height: 1.2;
        word-break: break-all;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .md-thumb-remove {
        position: absolute;
        top: -6px;
        right: -6px;
        width: 18px;
        height: 18px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        border: 1px solid var(--b3-border-color, #e5e7eb);
        border-radius: 50%;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-background, #222);
        font-size: 11px;
        line-height: 1;
        cursor: pointer;
    }

    .md-preview {
        box-sizing: border-box;
        min-height: 150px;
        padding: 8px;
        border: 1px solid var(--b3-border-color, #e5e7eb);
        border-radius: 6px;
        background: var(--b3-theme-background, #fff);
        color: var(--b3-theme-on-background, #222);
        overflow-wrap: anywhere;
    }

    /* Read-only previews (progress logs, finished descriptions) size to their
       content instead of reserving the editor's 150px minimum height. */
    .md-preview.is-readonly {
        min-height: 0;
    }

    .md-preview-empty {
        font-size: 13px;
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .md-preview :global(p) {
        margin: 0 0 8px;
    }

    .md-preview :global(h1),
    .md-preview :global(h2),
    .md-preview :global(h3) {
        margin: 10px 0 6px;
        font-weight: 600;
    }

    .md-preview :global(h1) {
        font-size: 1.25em;
    }

    .md-preview :global(h2) {
        font-size: 1.12em;
    }

    .md-preview :global(ul),
    .md-preview :global(ol) {
        margin: 0 0 8px;
        padding-left: 22px;
    }

    .md-preview :global(blockquote) {
        margin: 0 0 8px;
        padding-left: 8px;
        border-left: 3px solid var(--b3-border-color, #e5e7eb);
        color: var(--b3-theme-on-surface-light, #6b7280);
    }

    .md-preview :global(code) {
        padding: 1px 4px;
        border-radius: 3px;
        background: var(--b3-protyle-code-background, rgba(0, 0, 0, 0.06));
        font-family: monospace;
        font-size: 0.9em;
    }

    .md-preview :global(pre) {
        margin: 0 0 8px;
        padding: 8px;
        border-radius: 6px;
        background: var(--b3-protyle-code-background, rgba(0, 0, 0, 0.06));
        overflow-x: auto;
    }

    .md-preview :global(pre code) {
        padding: 0;
        background: transparent;
    }

    .md-preview :global(a) {
        color: var(--b3-theme-primary, #3b82f6);
    }

    .md-preview :global(img) {
        max-width: 100%;
        height: auto;
        border-radius: 4px;
        cursor: zoom-in;
    }

    .md-preview :global(table) {
        border-collapse: collapse;
        margin: 0 0 8px;
    }

    .md-preview :global(th),
    .md-preview :global(td) {
        border: 1px solid var(--b3-border-color, #e5e7eb);
        padding: 4px 6px;
    }

    .md-preview-plain {
        margin: 0;
        white-space: pre-wrap;
        font: inherit;
    }

    .md-pending-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 8px;
    }

    .md-pending {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 8px;
        border-radius: 10px;
        background: var(--b3-theme-surface, #f5f5f5);
        color: var(--b3-theme-on-surface, #5f6368);
        font-size: 12px;
    }

    .md-pending.is-failed {
        color: var(--b3-theme-error, #d93025);
    }

    .md-pending button {
        padding: 0 2px;
        border: none;
        background: transparent;
        color: var(--b3-theme-primary, #3b82f6);
        font-size: 12px;
        cursor: pointer;
    }

    .md-drop-hint {
        margin-top: 8px;
        padding: 6px 8px;
        border: 1px dashed var(--b3-theme-primary, #3b82f6);
        border-radius: 6px;
        color: var(--b3-theme-primary, #3b82f6);
        font-size: 12px;
        text-align: center;
    }

    .md-editor.is-mobile .md-toolbar {
        gap: 6px;
    }

    .md-editor.is-mobile .md-tool {
        width: 36px;
        height: 36px;
    }

    .md-editor.is-mobile .md-textarea {
        min-height: 160px;
        font-size: 16px;
    }

    .md-editor.is-mobile .md-preview {
        min-height: 160px;
        font-size: 16px;
    }

    .md-editor.is-mobile .md-preview.is-readonly {
        min-height: 0;
    }

    .md-editor.is-mobile .md-thumbs {
        flex-wrap: nowrap;
        overflow-x: auto;
    }
</style>
