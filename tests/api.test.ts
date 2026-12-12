import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    ApiError, configureApi, appendBlock, createDocWithMd, createDailyNote,
    getHPathByID, getNotebookConf, getBlockRootId, lsNotebooks, setTaskMarker, batchSetTaskMarker, sql,
    forwardProxy
} from "@/api";

let calls: { url: string; body: any }[] = [];
let responder: (url: string, body: any) => any;

beforeEach(() => {
    calls = [];
    configureApi(async (url, body) => {
        calls.push({ url, body });
        return responder(url, body);
    });
});

it("throws ApiError when the kernel returns a non-zero code", async () => {
    responder = () => ({ code: -1, msg: "boom", data: null });
    await expect(sql("SELECT 1")).rejects.toBeInstanceOf(ApiError);
});

it("returns data for sql and reads transaction id for appendBlock", async () => {
    responder = (url) => {
        if (url === "/api/query/sql") return { code: 0, msg: "", data: [{ id: "x" }] };
        if (url === "/api/block/appendBlock") return {
            code: 0, msg: "", data: [{ doOperations: [{ id: "l1" }] }]
        };
        return { code: 0, msg: "", data: null };
    };
    expect(await sql("SELECT 1")).toEqual([{ id: "x" }]);
    expect(await appendBlock("d1", "- [ ] x")).toBe("l1");
});

it("returns an empty array when sql receives null data", async () => {
    responder = () => ({ code: 0, msg: "", data: null });
    await expect(sql("SELECT 1")).resolves.toEqual([]);
});

it("maps response shapes", async () => {
    responder = (url) => {
        if (url === "/api/filetree/createDailyNote") return { code: 0, data: { id: "d1" } };
        if (url === "/api/filetree/createDocWithMd") return { code: 0, data: "d2" };
        if (url === "/api/notebook/getNotebookConf") return { code: 0, data: { box: "nb", name: "N", conf: { dailyNoteSavePath: "/x" } } };
        if (url === "/api/notebook/lsNotebooks") return { code: 0, data: { notebooks: [{ id: "nb", name: "N" }] } };
        return { code: 0, data: null };
    };
    expect(await createDailyNote("nb")).toBe("d1");
    expect(await createDocWithMd("nb", "/x", "")).toBe("d2");
    expect((await getNotebookConf("nb")).conf.dailyNoteSavePath).toBe("/x");
    expect(await lsNotebooks()).toEqual([{ id: "nb", name: "N" }]);
});

it("requests the human-readable path by block id", async () => {
    responder = (url) =>
        url === "/api/filetree/getHPathByID"
            ? { code: 0, msg: "", data: "/daily note/2026/12/2026-12" }
            : { code: 0, msg: "", data: null };

    expect(await getHPathByID("m1")).toBe("/daily note/2026/12/2026-12");
    expect(calls).toEqual([
        { url: "/api/filetree/getHPathByID", body: { id: "m1" } }
    ]);
});

it("sends marker payloads to the right endpoints", async () => {
    responder = () => ({ code: 0, msg: "", data: null });
    await setTaskMarker("t1", "x");
    await batchSetTaskMarker([{ id: "t1", marker: " " }]);
    expect(calls).toEqual([
        { url: "/api/block/updateTaskListItemMarker", body: { id: "t1", marker: "x" } },
        { url: "/api/block/batchUpdateTaskListItemMarker", body: { items: [{ id: "t1", marker: " " }] } }
    ]);
});

it("forwards CalDAV bodies as base64 and passes headers", async () => {
    responder = () => ({
        code: 0,
        data: {
            status: 207,
            contentType: "application/xml",
            body: "<xml/>",
            headers: { Dav: ["1"] },
            elapsed: 3
        }
    });
    const res = await forwardProxy({
        url: "https://cal.example/dav/",
        method: "PROPFIND",
        headers: { Depth: "0", Authorization: "Basic x" },
        payload: "<?xml version=\"1.0\"?><propfind/>",
        contentType: "application/xml"
    });
    const body = calls[0].body;
    expect(calls[0].url).toBe("/api/network/forwardProxy");
    expect(body.method).toBe("PROPFIND");
    expect(body.payloadEncoding).toBe("base64");
    expect(Buffer.from(body.payload, "base64").toString()).toBe(
        "<?xml version=\"1.0\"?><propfind/>"
    );
    expect(body.headers).toEqual([{ Depth: "0" }, { Authorization: "Basic x" }]);
    expect(body.redirect).toBe(false);
    expect(res.status).toBe(207);
    expect(res.headers.Dav).toEqual(["1"]);
});

it("resolves a task block to its document root with an explicit field", async () => {
    responder = (url) =>
        url === "/api/query/sql"
            ? { code: 0, msg: "", data: [{ root_id: "doc-9" }] }
            : { code: 0, msg: "", data: null };

    expect(await getBlockRootId("b1")).toBe("doc-9");
    expect(calls[0].body.stmt).toContain("select root_id");
    expect(calls[0].body.stmt).not.toContain("*");
});

it("escapes quotes in the block id and returns an empty root when unknown", async () => {
    responder = () => ({ code: 0, msg: "", data: null });

    expect(await getBlockRootId("a'b")).toBe("");
    expect(calls[0].body.stmt).toContain("a''b");
});
