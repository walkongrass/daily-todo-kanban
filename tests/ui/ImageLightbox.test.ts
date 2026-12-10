import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import ImageLightbox from "@/ui/ImageLightbox.svelte";

const IMAGES = [
    { asset: "assets/a.png", alt: "" },
    { asset: "assets/b.png", alt: "白板" }
];

function props(overrides: Record<string, unknown> = {}) {
    return {
        images: IMAGES,
        sourceLabel: "描述",
        canDelete: false,
        onDelete: vi.fn(),
        onClose: vi.fn(),
        ...overrides
    };
}

describe("ImageLightbox", () => {
    it("shows the first image, its source and the page counter", () => {
        const { getByTestId, getByText } = render(ImageLightbox, { props: props() });

        expect(getByTestId("lightbox-image").getAttribute("src")).toBe("/assets/a.png");
        expect(getByText("描述")).toBeTruthy();
        expect(getByText("1 / 2")).toBeTruthy();
    });

    it("starts at the requested index", () => {
        const { getByTestId, getByText } = render(ImageLightbox, {
            props: props({ startIndex: 1 })
        });

        expect(getByTestId("lightbox-image").getAttribute("src")).toBe("/assets/b.png");
        expect(getByText("2 / 2")).toBeTruthy();
    });

    it("pages with the arrow keys and wraps", async () => {
        const { getByTestId, getByText } = render(ImageLightbox, { props: props() });

        await fireEvent.keyDown(window, { key: "ArrowRight" });
        expect(getByTestId("lightbox-image").getAttribute("src")).toBe("/assets/b.png");
        expect(getByText("2 / 2")).toBeTruthy();

        await fireEvent.keyDown(window, { key: "ArrowRight" });
        expect(getByTestId("lightbox-image").getAttribute("src")).toBe("/assets/a.png");

        await fireEvent.keyDown(window, { key: "ArrowLeft" });
        expect(getByTestId("lightbox-image").getAttribute("src")).toBe("/assets/b.png");
    });

    it("closes on Escape and on a backdrop click", async () => {
        const onClose = vi.fn();
        const { getByTestId } = render(ImageLightbox, { props: props({ onClose }) });

        await fireEvent.keyDown(window, { key: "Escape" });
        expect(onClose).toHaveBeenCalledTimes(1);

        await fireEvent.click(getByTestId("lightbox-backdrop"));
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("does not close when the image itself is clicked", async () => {
        const onClose = vi.fn();
        const { getByTestId } = render(ImageLightbox, { props: props({ onClose }) });

        await fireEvent.click(getByTestId("lightbox-image"));
        expect(onClose).not.toHaveBeenCalled();
    });

    it("deletes the current image when deletion is allowed", async () => {
        const onDelete = vi.fn();
        const { getByTestId } = render(ImageLightbox, {
            props: props({ canDelete: true, onDelete })
        });

        await fireEvent.keyDown(window, { key: "ArrowRight" });
        await fireEvent.click(getByTestId("lightbox-delete"));
        expect(onDelete).toHaveBeenCalledWith(1);
    });

    it("hides the delete action for read-only viewers", () => {
        const { queryByTestId } = render(ImageLightbox, { props: props() });
        expect(queryByTestId("lightbox-delete")).toBeNull();
    });
});
