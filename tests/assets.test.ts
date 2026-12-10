import { beforeEach, describe, expect, it } from "vitest";
import {
    ApiError,
    appendBlock,
    configureApi,
    configureAssetUpload,
    parseAssetUploadResponse,
    uploadAsset
} from "@/api";

beforeEach(() => {
    configureApi(async () => {
        throw new Error("unexpected kernel call");
    });
    configureAssetUpload(null);
});

describe("uploadAsset", () => {
    it("delegates to the configured uploader and returns the asset path", async () => {
        const seen: string[] = [];
        configureAssetUpload(async (file) => {
            seen.push(file.name);
            return `assets/${file.name}`;
        });
        const file = { name: "a.png" } as unknown as File;

        await expect(uploadAsset(file)).resolves.toBe("assets/a.png");
        expect(seen).toEqual(["a.png"]);
    });

    it("fails when no uploader is configured", async () => {
        const file = { name: "a.png" } as unknown as File;
        await expect(uploadAsset(file)).rejects.toBeInstanceOf(ApiError);
    });
});

describe("parseAssetUploadResponse", () => {
    it("returns the asset name on success", () => {
        expect(
            parseAssetUploadResponse({
                code: 0,
                data: { succ: true, name: "assets/a.png", err: "" }
            })
        ).toBe("assets/a.png");
    });

    it("throws the kernel message on a non-zero code", () => {
        expect(() =>
            parseAssetUploadResponse({ code: -1, msg: "boom", data: null })
        ).toThrow(/boom/);
    });

    it("throws the kernel error when succ is false", () => {
        expect(() =>
            parseAssetUploadResponse({ code: 0, data: { succ: false, err: "bad upload" } })
        ).toThrow(/bad upload/);
    });

    it("throws when the success payload has no asset name", () => {
        expect(() =>
            parseAssetUploadResponse({ code: 0, data: { succ: true } })
        ).toThrow(/asset/i);
    });
});

describe("appendBlock previousID", () => {
    it("inserts after previousID when provided", async () => {
        let seen: Record<string, unknown> | undefined;
        configureApi(async (_url, body) => {
            seen = body;
            return { code: 0, msg: "", data: [{ doOperations: [{ id: "b2" }] }] };
        });

        await expect(appendBlock("t1", "![](assets/x.png)", "b1")).resolves.toBe("b2");
        expect(seen).toEqual({
            parentID: "t1",
            previousID: "b1",
            dataType: "markdown",
            data: "![](assets/x.png)"
        });
    });

    it("omits previousID when not provided", async () => {
        let seen: Record<string, unknown> | undefined;
        configureApi(async (_url, body) => {
            seen = body;
            return { code: 0, msg: "", data: [{ doOperations: [{ id: "b2" }] }] };
        });

        await appendBlock("t1", "x");
        expect(seen).toEqual({ parentID: "t1", dataType: "markdown", data: "x" });
    });
});
