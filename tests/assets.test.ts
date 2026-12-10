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
    // Real SiYuan 3.9.0 response captured from /api/asset/upload.
    const success = () => ({
        code: 0,
        msg: "",
        data: {
            errFiles: null,
            failedFiles: [] as string[],
            succFiles: [
                { index: 0, name: "probe.png", path: "assets/probe-20261210151929-01qy7u4.png" }
            ],
            succMap: { "probe.png": "assets/probe-20261210151929-01qy7u4.png" }
        }
    });

    it("returns the uploaded asset path from the kernel succMap", () => {
        expect(parseAssetUploadResponse(success())).toBe(
            "assets/probe-20261210151929-01qy7u4.png"
        );
    });

    it("falls back to succFiles[0].path when succMap is missing", () => {
        const payload = success();
        delete (payload.data as Record<string, unknown>).succMap;
        expect(parseAssetUploadResponse(payload)).toBe(
            "assets/probe-20261210151929-01qy7u4.png"
        );
    });

    it("throws when the kernel reports the file in failedFiles", () => {
        expect(() =>
            parseAssetUploadResponse({
                code: 0,
                data: {
                    errFiles: ["bad.png"],
                    failedFiles: ["bad.png"],
                    succFiles: [],
                    succMap: {}
                }
            })
        ).toThrow(/bad\.png/);
    });

    it("throws when only errFiles carries the failure", () => {
        expect(() =>
            parseAssetUploadResponse({
                code: 0,
                data: { errFiles: ["x.png"], failedFiles: [], succMap: {} }
            })
        ).toThrow(/x\.png/);
    });

    it("throws the kernel message on a non-zero code", () => {
        expect(() =>
            parseAssetUploadResponse({ code: -1, msg: "boom", data: null })
        ).toThrow(/boom/);
    });

    it("keeps the legacy succ/name shape as a backstop", () => {
        expect(
            parseAssetUploadResponse({
                code: 0,
                data: { succ: true, name: "assets/a.png", err: "" }
            })
        ).toBe("assets/a.png");
        expect(() =>
            parseAssetUploadResponse({ code: 0, data: { succ: false, err: "bad upload" } })
        ).toThrow(/bad upload/);
    });

    it("throws when the success payload has no asset path", () => {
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
