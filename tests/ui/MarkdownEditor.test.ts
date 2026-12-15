import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showMessage } from "siyuan";

vi.mock("siyuan", () => ({ showMessage: vi.fn() }));

import { configureAssetUpload } from "@/api";
import { setMessages } from "@/i18n";
import MarkdownEditor from "@/ui/MarkdownEditor.svelte";

setMessages(
    {
        close: "关闭",
        imageDelete: "删除图片",
        imageCount: "图片 {n}",
        imageUploading: "上传中…",
        imageUploadFailed: "上传失败",
        imageRetry: "重试",
        imageRemove: "移除",
        imageTypeError: "仅支持 PNG / JPG / WebP 图片，其他格式请先转换。",
        imageSizeError: "图片超过 5MB（当前 {size}MB），请压缩后再试。",
        imageMissing: "图片不存在：{asset}",
        meetingConclusionEdit: "编辑",
        meetingConclusionPreview: "预览",
        meetingConclusionPlaceholder: "记录会议结论、决定…",
        meetingConclusionPreviewEmpty: "还没有可预览的内容",
        meetingConclusionHint: "支持 Markdown；可直接粘贴或拖拽图片",
        meetingConclusionImagesNote: "点缩略图查看；可直接粘贴或拖拽图片",
        meetingConclusionDropImage: "松开上传图片",
        meetingToolbarHeading: "标题",
        meetingToolbarBold: "粗体",
        meetingToolbarItalic: "斜体",
        meetingToolbarBulletList: "无序列表",
        meetingToolbarOrderedList: "有序列表",
        meetingToolbarLink: "链接",
        meetingToolbarImage: "插入图片",
        meetingLinkText: "链接文字"
    },
    "zh-CN"
);

function props(overrides: Record<string, unknown> = {}) {
    return {
        value: "",
        heading: "结论",
        testId: "ed",
        placeholder: "记录会议结论、决定…",
        imageSourceLabel: "结论",
        ...overrides
    };
}

function imageFile(type = "image/png", name = "shot.png"): File {
    return new File([new Uint8Array(8)], name, { type });
}

function pasteFiles(element: Element, files: File[]): Event {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
        value: {
            items: files.map((file) => ({
                kind: "file",
                type: file.type,
                getAsFile: () => file
            }))
        }
    });
    element.dispatchEvent(event);
    return event;
}

function chooseFiles(input: HTMLInputElement, files: File[]): void {
    Object.defineProperty(input, "files", { value: files, configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
}

function dragEvent(type: string, files: File[]): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const dataTransfer = {
        types: ["Files"],
        files,
        dropEffect: ""
    };
    Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
    return event;
}

function flushPromises(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

async function settle(): Promise<void> {
    await flushPromises();
    await tick();
    await flushPromises();
    await tick();
}

async function select(
    textarea: HTMLTextAreaElement,
    start: number,
    end: number
): Promise<void> {
    textarea.focus();
    textarea.setSelectionRange(start, end);
    await tick();
}

async function typeValue(textarea: HTMLTextAreaElement, value: string): Promise<void> {
    await fireEvent.input(textarea, { target: { value } });
}

function stubLute(html: (markdown: string) => string): void {
    vi.stubGlobal("Lute", { New: () => ({ Md2HTML: html }) });
}

beforeEach(() => {
    vi.mocked(showMessage).mockClear();
    configureAssetUpload(null);
});

afterEach(() => {
    configureAssetUpload(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("MarkdownEditor toolbar", () => {
    it("renders the seven tool buttons, mode toggle and textarea", () => {
        const { getByTestId } = render(MarkdownEditor, { props: props() });
        expect(getByTestId("ed-toolbar").getAttribute("role")).toBe("toolbar");
        const labels: Array<[string, string]> = [
            ["heading", "标题"],
            ["bold", "粗体"],
            ["italic", "斜体"],
            ["ul", "无序列表"],
            ["ol", "有序列表"],
            ["link", "链接"],
            ["image", "插入图片"]
        ];
        for (const [suffix, label] of labels) {
            const button = getByTestId(`ed-tool-${suffix}`);
            expect(button.getAttribute("aria-label")).toBe(label);
            expect(button.getAttribute("title")).toBe(label);
        }
        expect(getByTestId("ed-mode-edit").getAttribute("aria-pressed")).toBe("true");
        expect(getByTestId("ed-mode-preview").getAttribute("aria-pressed")).toBe("false");
        expect(getByTestId("ed-input").getAttribute("placeholder")).toBe(
            "记录会议结论、决定…"
        );
    });

    it("wraps the selected text in bold, keeps it selected and returns focus", async () => {
        const { getByTestId } = render(MarkdownEditor, { props: props({ value: "hello world" }) });
        const textarea = getByTestId("ed-input") as HTMLTextAreaElement;
        await select(textarea, 0, 5);
        await fireEvent.click(getByTestId("ed-tool-bold"));
        await waitFor(() => expect(textarea.value).toBe("**hello** world"));
        await tick();
        expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([2, 7]);
        expect(document.activeElement).toBe(textarea);
    });

    it("toggles a heading and reverts it on a second click", async () => {
        const { getByTestId } = render(MarkdownEditor, { props: props({ value: "abc" }) });
        const textarea = getByTestId("ed-input") as HTMLTextAreaElement;
        await select(textarea, 1, 1);
        await fireEvent.click(getByTestId("ed-tool-heading"));
        await waitFor(() => expect(textarea.value).toBe("## abc"));
        await tick();
        expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([0, 6]);
        await fireEvent.click(getByTestId("ed-tool-heading"));
        await waitFor(() => expect(textarea.value).toBe("abc"));
        await tick();
        expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([0, 3]);
    });

    it("inserts a localized link placeholder and selects the https://", async () => {
        const { getByTestId } = render(MarkdownEditor, { props: props({ value: "see " }) });
        const textarea = getByTestId("ed-input") as HTMLTextAreaElement;
        await select(textarea, 4, 4);
        await fireEvent.click(getByTestId("ed-tool-link"));
        await waitFor(() => expect(textarea.value).toBe("see [链接文字](https://)"));
        await tick();
        expect(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)).toBe(
            "https://"
        );
    });

    it("falls back to a direct value assignment when execCommand is unavailable", async () => {
        const { getByTestId } = render(MarkdownEditor, { props: props({ value: "abc" }) });
        const textarea = getByTestId("ed-input") as HTMLTextAreaElement;
        await select(textarea, 0, 3);
        await fireEvent.click(getByTestId("ed-tool-italic"));
        await waitFor(() => expect(textarea.value).toBe("*abc*"));
        await tick();
        expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([1, 4]);
    });
});

describe("MarkdownEditor preview", () => {
    it("renders markdown through Lute, rewrites asset sources and keeps the draft", async () => {
        stubLute(
            (markdown) =>
                `<h2>${markdown}</h2><p><img src="assets/a.png" alt="图" /></p>`
        );
        const value = "## 标题\n\n![图](assets/a.png)";
        const { getByTestId } = render(MarkdownEditor, { props: props({ value }) });
        await fireEvent.click(getByTestId("ed-mode-preview"));
        await tick();
        const preview = getByTestId("ed-preview");
        expect(preview.hidden).toBe(false);
        expect(preview.innerHTML).toContain('<img src="/assets/a.png"');
        expect(getByTestId("ed-mode-preview").getAttribute("aria-pressed")).toBe("true");
        const textarea = getByTestId("ed-input") as HTMLTextAreaElement;
        expect(textarea.value).toBe(value);
        await fireEvent.click(getByTestId("ed-mode-edit"));
        await tick();
        expect(getByTestId("ed-preview").hidden).toBe(true);
        expect(getByTestId("ed-input").closest(".md-edit")?.hasAttribute("hidden")).toBe(false);
    });

    it("shows the empty message for a blank draft", async () => {
        stubLute(() => "<p>ignored</p>");
        const { getByTestId } = render(MarkdownEditor, { props: props({ value: "  \n " }) });
        await fireEvent.click(getByTestId("ed-mode-preview"));
        await tick();
        expect(getByTestId("ed-preview-empty").textContent).toContain("还没有可预览的内容");
    });

    it("opens external links in a new window instead of navigating the page", async () => {
        stubLute(() => '<p><a href="https://example.com/x">link</a></p>');
        const open = vi.spyOn(window, "open").mockImplementation(() => null);
        const { getByTestId } = render(MarkdownEditor, {
            props: props({ value: "[link](https://example.com/x)" })
        });
        await fireEvent.click(getByTestId("ed-mode-preview"));
        await tick();
        const anchor = getByTestId("ed-preview").querySelector("a") as HTMLAnchorElement;
        const notCanceled = await fireEvent.click(anchor);
        expect(notCanceled).toBe(false);
        expect(open).toHaveBeenCalledWith(
            "https://example.com/x",
            "_blank",
            "noopener,noreferrer"
        );
    });

    it("opens the lightbox from an image in the preview", async () => {
        stubLute(() => '<p><img src="/assets/a.png" alt="图" /></p>');
        const { getByTestId, queryByTestId } = render(MarkdownEditor, {
            props: props({ value: "![图](assets/a.png)" })
        });
        await fireEvent.click(getByTestId("ed-mode-preview"));
        await tick();
        const image = getByTestId("ed-preview").querySelector("img") as HTMLImageElement;
        await fireEvent.click(image);
        await tick();
        expect(queryByTestId("image-lightbox")).toBeTruthy();
        expect(getByTestId("image-lightbox").textContent).toContain("结论");
    });

    it("opens the lightbox when the rendered image src is percent-encoded (non-ASCII asset name)", async () => {
        const asset = "assets/微信图片_20261209143941.jpg";
        stubLute(
            () =>
                '<p><img src="/assets/%E5%BE%AE%E4%BF%A1%E5%9B%BE%E7%89%87_20261209143941.jpg" alt="旧图" /></p>'
        );
        const { getByTestId, queryByTestId } = render(MarkdownEditor, {
            props: props({ value: `![旧图](${asset})` })
        });
        await fireEvent.click(getByTestId("ed-mode-preview"));
        await tick();
        const image = getByTestId("ed-preview").querySelector("img") as HTMLImageElement;
        await fireEvent.click(image);
        await tick();
        expect(queryByTestId("image-lightbox")).toBeTruthy();
        expect(getByTestId("image-lightbox").textContent).toContain("结论");
    });

    it("opens the lightbox for a read-only rendered image with a non-ASCII asset name", async () => {
        const asset = "assets/核对图.png";
        stubLute(
            () => '<p><img src="/assets/%E6%A0%B8%E5%AF%B9%E5%9B%BE.png" alt="图" /></p>'
        );
        const { getByTestId } = render(MarkdownEditor, {
            props: props({
                value: `![图](${asset})`,
                readOnly: true,
                previewTestId: "ed-readonly"
            })
        });
        const image = getByTestId("ed-readonly").querySelector("img") as HTMLImageElement;
        await fireEvent.click(image);
        await tick();
        expect(getByTestId("image-lightbox")).toBeTruthy();
    });
});

describe("MarkdownEditor images", () => {
    it("uploads a file picked from the toolbar and inserts it at the captured caret", async () => {
        configureAssetUpload(async () => "assets/new.png");
        const { getByTestId } = render(MarkdownEditor, { props: props({ value: "abc" }) });
        const textarea = getByTestId("ed-input") as HTMLTextAreaElement;
        await select(textarea, 1, 1);
        const input = getByTestId("ed-file-input") as HTMLInputElement;
        const openPicker = vi.spyOn(input, "click").mockImplementation(() => {});
        await fireEvent.click(getByTestId("ed-tool-image"));
        expect(openPicker).toHaveBeenCalled();
        chooseFiles(input, [imageFile()]);
        await waitFor(() =>
            expect(textarea.value).toBe("a\n![](assets/new.png)\nbc")
        );
        await tick();
        expect(getByTestId("ed-images")).toBeTruthy();
        expect(getByTestId("ed-image-count").textContent).toBe("图片 1");
        expect(getByTestId("ed-thumb")).toBeTruthy();
    });

    it("shows an uploading chip while pending and removes it on success", async () => {
        let resolveUpload: (asset: string) => void = () => undefined;
        configureAssetUpload(
            () =>
                new Promise<string>((resolve) => {
                    resolveUpload = resolve;
                })
        );
        const { getByTestId, queryByTestId } = render(MarkdownEditor, {
            props: props({ value: "" })
        });
        const input = getByTestId("ed-file-input") as HTMLInputElement;
        chooseFiles(input, [imageFile()]);
        await tick();
        expect(getByTestId("ed-pending").textContent).toContain("上传中…");
        resolveUpload("assets/late.png");
        await settle();
        await waitFor(() => expect(queryByTestId("ed-pending")).toBeNull());
        expect((getByTestId("ed-input") as HTMLTextAreaElement).value).toBe(
            "![](assets/late.png)"
        );
    });

    it("inserts several files in trigger order", async () => {
        configureAssetUpload(async (file: File) =>
            file.name === "a.png" ? "assets/a.png" : "assets/b.png"
        );
        const { getByTestId } = render(MarkdownEditor, { props: props({ value: "" }) });
        const input = getByTestId("ed-file-input") as HTMLInputElement;
        chooseFiles(input, [imageFile("image/png", "a.png"), imageFile("image/png", "b.png")]);
        await settle();
        await waitFor(() =>
            expect((getByTestId("ed-input") as HTMLTextAreaElement).value).toBe(
                "![](assets/a.png)\n![](assets/b.png)"
            )
        );
    });

    it("rejects unsupported types and oversized files with the shared messages", async () => {
        const upload = vi.fn(async () => "assets/never.png");
        configureAssetUpload(upload);
        const { getByTestId, queryByTestId } = render(MarkdownEditor, {
            props: props({ value: "x" })
        });
        const input = getByTestId("ed-file-input") as HTMLInputElement;
        chooseFiles(input, [imageFile("image/gif", "x.gif")]);
        await tick();
        expect(showMessage).toHaveBeenCalledWith(
            "仅支持 PNG / JPG / WebP 图片，其他格式请先转换。",
            5000,
            "error"
        );
        const big = imageFile();
        Object.defineProperty(big, "size", { value: 6 * 1024 * 1024 });
        chooseFiles(input, [big]);
        await tick();
        expect(showMessage).toHaveBeenCalledWith(
            "图片超过 5MB（当前 6.0MB），请压缩后再试。",
            5000,
            "error"
        );
        expect(upload).not.toHaveBeenCalled();
        expect(queryByTestId("ed-pending")).toBeNull();
        expect((getByTestId("ed-input") as HTMLTextAreaElement).value).toBe("x");
    });

    it("offers retry and remove for a failed upload", async () => {
        const upload = vi
            .fn<(file: File) => Promise<string>>()
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce("assets/ok.png");
        configureAssetUpload(upload);
        const { getByTestId, queryByTestId } = render(MarkdownEditor, {
            props: props({ value: "" })
        });
        const input = getByTestId("ed-file-input") as HTMLInputElement;
        chooseFiles(input, [imageFile()]);
        await settle();
        await waitFor(() => expect(getByTestId("ed-pending").textContent).toContain("上传失败"));
        await fireEvent.click(getByTestId("ed-pending-retry"));
        await settle();
        await waitFor(() => expect(queryByTestId("ed-pending")).toBeNull());
        expect((getByTestId("ed-input") as HTMLTextAreaElement).value).toBe(
            "![](assets/ok.png)"
        );
    });

    it("discards a failed upload without inserting anything", async () => {
        configureAssetUpload(async () => {
            throw new Error("offline");
        });
        const { getByTestId, queryByTestId } = render(MarkdownEditor, {
            props: props({ value: "" })
        });
        const input = getByTestId("ed-file-input") as HTMLInputElement;
        chooseFiles(input, [imageFile()]);
        await settle();
        await waitFor(() => expect(getByTestId("ed-pending")).toBeTruthy());
        await fireEvent.click(getByTestId("ed-pending-remove"));
        await tick();
        expect(queryByTestId("ed-pending")).toBeNull();
        expect((getByTestId("ed-input") as HTMLTextAreaElement).value).toBe("");
    });

    it("uploads pasted images at the caret and prevents the default paste", async () => {
        configureAssetUpload(async () => "assets/paste.png");
        const { getByTestId } = render(MarkdownEditor, { props: props({ value: "第一行" }) });
        const textarea = getByTestId("ed-input") as HTMLTextAreaElement;
        await select(textarea, 3, 3);
        const event = pasteFiles(textarea, [imageFile()]);
        expect(event.defaultPrevented).toBe(true);
        await settle();
        await waitFor(() => expect(textarea.value).toBe("第一行\n![](assets/paste.png)"));
    });

    it("ignores a clipboard without image files", async () => {
        const upload = vi.fn(async () => "assets/x.png");
        configureAssetUpload(upload);
        const { getByTestId } = render(MarkdownEditor, { props: props({ value: "" }) });
        const textarea = getByTestId("ed-input");
        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", {
            value: { items: [{ kind: "string", type: "text/plain" }] }
        });
        textarea.dispatchEvent(event);
        await settle();
        expect(event.defaultPrevented).toBe(false);
        expect(upload).not.toHaveBeenCalled();
    });

    it("highlights the drop zone on dragover and uploads dropped images", async () => {
        configureAssetUpload(async () => "assets/drop.png");
        const { container, getByTestId, queryByTestId } = render(MarkdownEditor, {
            props: props({ value: "文字" })
        });
        const root = container.querySelector(".md-editor") as HTMLElement;
        root.dispatchEvent(dragEvent("dragover", []));
        await tick();
        expect(getByTestId("ed-drop-hint").textContent).toBe("松开上传图片");
        root.dispatchEvent(dragEvent("drop", [imageFile()]));
        await tick();
        expect(queryByTestId("ed-drop-hint")).toBeNull();
        await settle();
        await waitFor(() =>
            expect((getByTestId("ed-input") as HTMLTextAreaElement).value).toBe(
                "文字\n![](assets/drop.png)"
            )
        );
    });

    it("removes a thumbnail reference from the draft", async () => {
        const { getByTestId, getAllByTestId } = render(MarkdownEditor, {
            props: props({ value: "![](assets/a.png)\n![二](assets/b.png)" })
        });
        expect(getByTestId("ed-image-count").textContent).toBe("图片 2");
        expect(getAllByTestId("ed-thumb")).toHaveLength(2);
        await fireEvent.click(getAllByTestId("ed-thumb-remove")[0]);
        await tick();
        expect((getByTestId("ed-input") as HTMLTextAreaElement).value).toBe(
            "![二](assets/b.png)"
        );
        expect(getByTestId("ed-image-count").textContent).toBe("图片 1");
    });

    it("removes an inline reference but keeps the surrounding text", async () => {
        const { getByTestId } = render(MarkdownEditor, {
            props: props({ value: "说明 ![](assets/a.png) 结尾" })
        });
        await fireEvent.click(getByTestId("ed-thumb-remove"));
        await tick();
        expect((getByTestId("ed-input") as HTMLTextAreaElement).value).toBe("说明 结尾");
    });

    it("shows the missing-image note when a thumbnail fails to load", async () => {
        const { container, getByTestId } = render(MarkdownEditor, {
            props: props({ value: "![](assets/gone.png)" })
        });
        const img = container.querySelector(".md-thumb-open img") as HTMLImageElement;
        await fireEvent.error(img);
        await tick();
        expect(getByTestId("ed-thumb").textContent).toContain("图片不存在：assets/gone.png");
    });

    it("opens the lightbox on a thumbnail with the shared source label", async () => {
        const { getByTestId, getAllByTestId } = render(MarkdownEditor, {
            props: props({ value: "![图](assets/a.png)\n![二](assets/b.png)" })
        });
        await fireEvent.click(getAllByTestId("ed-thumb")[1]);
        await tick();
        const lightbox = getByTestId("image-lightbox");
        expect(lightbox.textContent).toContain("结论");
        expect(lightbox.textContent).toContain("2 / 2");
    });
});
