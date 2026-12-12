/**
 * Dependency-injected transport over the SiYuan kernel HTTP API.
 *
 * This module never imports the `siyuan` package: the plugin entry calls
 * `configureApi(fetchSyncPost)` once, and tests inject a fake transport.
 */

import { toBase64Utf8 } from "@/model/calendar/base64";

export type KernelTransport = (url: string, body?: Record<string, unknown>) => Promise<any>;

export interface Notebook {
    id: string;
    name: string;
    closed?: boolean;
}

export interface NotebookConf {
    dailyNoteSavePath?: string;
    dailyNoteTemplatePath?: string;
    [key: string]: unknown;
}

export interface BlockRow {
    id: string;
    parent_id: string;
    root_id: string;
    box: string;
    path: string;
    type: string;
    content: string;
    markdown: string;
    created: string;
    updated?: string;
}

export interface ChildBlock {
    id: string;
    type: string;
    content?: string;
    markdown?: string;
    created?: string;
}

export class ApiError extends Error {
    readonly code: number;

    constructor(message: string, code: number) {
        super(message);
        this.name = "ApiError";
        this.code = code;
    }
}

/**
 * Explicit LIMIT for every multi-row SQL statement.
 *
 * The kernel's `/api/query/sql` appends `LIMIT <search limit>` (default 64) to
 * any SELECT without an explicit LIMIT and returns no truncation flag, so an
 * unbounded query silently loses rows. Plugin data is small enough that this
 * bound can never be reached in practice; it exists to disable the kernel's
 * implicit cap.
 */
export const SQL_ROW_LIMIT = 1000000;

let transport: KernelTransport | null = null;

export function configureApi(nextTransport: KernelTransport): void {
    transport = nextTransport;
}

export async function post<T>(url: string, body?: Record<string, unknown>): Promise<T> {
    if (!transport) {
        throw new Error("API transport is not configured; call configureApi() first");
    }
    const response = await transport(url, body);
    if (response?.code !== 0) {
        throw new ApiError(response?.msg ?? "Kernel API request failed", response?.code ?? -1);
    }
    return response.data as T;
}

export interface ForwardProxyOptions {
    url: string;
    method?: string;
    timeoutMs?: number;
    headers?: Record<string, string>;
    contentType?: string;
    payload?: string;
    redirect?: boolean;
}

export interface ForwardProxyResult {
    status: number;
    contentType: string;
    body: string;
    headers: Record<string, string[]>;
    elapsed: number;
}

/**
 * Sends one request through the kernel's `/api/network/forwardProxy`.
 *
 * Request bodies travel as base64: the kernel's `payloadEncoding: "text"`
 * path drops the body entirely (verified on SiYuan 3.9.0), while base64
 * reaches the destination byte-for-byte. Redirects are disabled by default
 * because the kernel's automatic redirect turns non-GET methods into GET and
 * drops Authorization across hosts; CalDAV callers replay them explicitly.
 */
export async function forwardProxy(options: ForwardProxyOptions): Promise<ForwardProxyResult> {
    const body: Record<string, unknown> = {
        url: options.url,
        redirect: options.redirect ?? false
    };
    if (options.method !== undefined) {
        body.method = options.method;
    }
    if (options.timeoutMs !== undefined) {
        body.timeout = options.timeoutMs;
    }
    if (options.contentType !== undefined) {
        body.contentType = options.contentType;
    }
    if (options.headers !== undefined) {
        body.headers = Object.entries(options.headers).map(([key, value]) => ({ [key]: value }));
    }
    if (options.payload !== undefined) {
        body.payloadEncoding = "base64";
        body.payload = toBase64Utf8(options.payload);
    }
    const data = await post<{
        status: number;
        contentType: string;
        body: string;
        headers: Record<string, string[]> | null;
        elapsed: number;
    }>("/api/network/forwardProxy", body);
    return {
        status: data.status,
        contentType: data.contentType ?? "",
        body: data.body ?? "",
        headers: data.headers ?? {},
        elapsed: data.elapsed ?? 0
    };
}

export async function sql<T = any>(stmt: string): Promise<T[]> {
    // The kernel sends `data: null` when a statement matches no rows; callers
    // always expect an array, so normalize null to an empty result set.
    const rows = await post<T[] | null>("/api/query/sql", { stmt });
    return rows ?? [];
}

/**
 * Resolves the document id of a block (read-only). The mobile app opens
 * documents by root id via `openMobileFileById`; an unknown block yields "".
 */
export async function getBlockRootId(id: string): Promise<string> {
    const escaped = id.replace(/'/g, "''");
    const rows = await sql<{ root_id: string }>(
        `select root_id from blocks where id = '${escaped}'`
    );
    return rows[0]?.root_id ?? "";
}

export async function lsNotebooks(): Promise<Notebook[]> {
    const data = await post<{ notebooks: Notebook[] }>("/api/notebook/lsNotebooks", {});
    return data.notebooks;
}

export function getNotebookConf(notebook: string): Promise<{ box: string; name: string; conf: NotebookConf }> {
    return post("/api/notebook/getNotebookConf", { notebook });
}

export async function createDailyNote(notebook: string): Promise<string> {
    const data = await post<{ id: string }>("/api/filetree/createDailyNote", { notebook });
    return data.id;
}

export function createDocWithMd(notebook: string, path: string, markdown: string): Promise<string> {
    return post<string>("/api/filetree/createDocWithMd", { notebook, path, markdown });
}

export function getIDsByHPath(notebook: string, path: string): Promise<string[]> {
    return post<string[]>("/api/filetree/getIDsByHPath", { notebook, path });
}

/** Human-readable path of a document (not the notebook-relative storage path). */
export function getHPathByID(id: string): Promise<string> {
    return post<string>("/api/filetree/getHPathByID", { id });
}

export async function appendBlock(
    parentID: string,
    markdown: string,
    previousID?: string
): Promise<string> {
    const body: Record<string, unknown> = {
        parentID,
        dataType: "markdown",
        data: markdown
    };
    // Insert right after an existing block instead of at the parent's end.
    if (previousID !== undefined) {
        body.previousID = previousID;
    }
    const data = await post<Array<{ doOperations?: Array<{ id?: string }> }>>(
        "/api/block/appendBlock",
        body
    );
    const id = data?.[0]?.doOperations?.[0]?.id;
    if (!id) {
        throw new ApiError("appendBlock did not return a block id", -1);
    }
    return id;
}

export async function moveBlock(id: string, parentID: string, previousID?: string): Promise<void> {
    const body: Record<string, unknown> = { id, parentID };
    if (previousID !== undefined) {
        body.previousID = previousID;
    }
    await post("/api/block/moveBlock", body);
}

export async function deleteBlock(id: string): Promise<void> {
    await post("/api/block/deleteBlock", { id });
}

export async function updateBlockMarkdown(id: string, markdown: string): Promise<void> {
    await post("/api/block/updateBlock", { id, dataType: "markdown", data: markdown });
}

export async function getBlockDOM(id: string): Promise<string> {
    const data = await post<{ dom: string }>("/api/block/getBlockDOM", { id });
    return data?.dom ?? "";
}

/**
 * Replaces a block's DOM (used to set the callout icon). The kernel pins
 * descendant block ids while updating, so children survive (verified on
 * SiYuan 3.9.0).
 */
export async function updateBlockDom(id: string, dom: string): Promise<void> {
    await post("/api/block/updateBlock", { id, dataType: "dom", data: dom });
}

export async function setTaskMarker(id: string, marker: " " | "x"): Promise<void> {
    await post("/api/block/updateTaskListItemMarker", { id, marker });
}

export async function batchSetTaskMarker(items: { id: string; marker: " " | "x" }[]): Promise<void> {
    await post("/api/block/batchUpdateTaskListItemMarker", { items });
}

export function getChildBlocks(id: string): Promise<ChildBlock[]> {
    return post<ChildBlock[]>("/api/block/getChildBlocks", { id });
}

export async function setBlockAttrs(id: string, attrs: Record<string, string | null>): Promise<void> {
    await post("/api/attr/setBlockAttrs", { id, attrs });
}

export async function batchSetBlockAttrs(items: { id: string; attrs: Record<string, string | null> }[]): Promise<void> {
    await post("/api/attr/batchSetBlockAttrs", { blockAttrs: items });
}

export function getBlockAttrs(id: string): Promise<Record<string, string>> {
    return post<Record<string, string>>("/api/attr/getBlockAttrs", { id });
}

export async function transferBlockRef(fromID: string, toID: string): Promise<void> {
    await post("/api/block/transferBlockRef", { fromID, toID, reloadUI: false });
}

/**
 * Uploads one image file to the kernel asset store and resolves to its asset
 * path (`assets/xxx.png`).
 *
 * The kernel endpoint is multipart, which the JSON transport above cannot
 * carry, so the actual request is injected once by the plugin entry. Tests
 * inject a fake uploader.
 */
export type AssetUploader = (file: File) => Promise<string>;

let assetUploader: AssetUploader | null = null;

export function configureAssetUpload(next: AssetUploader | null): void {
    assetUploader = next;
}

export async function uploadAsset(file: File): Promise<string> {
    if (!assetUploader) {
        throw new ApiError("asset uploader is not configured; call configureAssetUpload() first", -1);
    }
    return assetUploader(file);
}

/**
 * Pulls the asset path out of a `/api/asset/upload` response.
 *
 * SiYuan 3.x answers with `data.succMap` (`{ originalName: "assets/xxx.png" }`)
 * plus `data.succFiles` / `data.failedFiles` / `data.errFiles`; older shapes
 * (`data.succ` + `data.name`) are kept as a backstop. The envelope code stays 0
 * even when a file fails, so both layers are checked and mapped to one error.
 */
export function parseAssetUploadResponse(payload: any): string {
    if (payload?.code !== 0) {
        throw new ApiError(payload?.msg ?? "Asset upload failed", payload?.code ?? -1);
    }
    const data = payload?.data ?? {};

    const succMap: Record<string, unknown> =
        data.succMap !== null && typeof data.succMap === "object" ? data.succMap : {};
    const mapped = Object.values(succMap).find(
        (value): value is string => typeof value === "string" && value !== ""
    );
    const succFile =
        Array.isArray(data.succFiles) &&
        typeof data.succFiles[0]?.path === "string" &&
        data.succFiles[0].path !== ""
            ? (data.succFiles[0].path as string)
            : "";
    const legacy = typeof data.name === "string" ? data.name : "";
    const path = mapped || succFile || legacy;
    if (path !== "") {
        if (!path.startsWith("assets/")) {
            throw new ApiError("Asset upload returned an unexpected path", -1);
        }
        return path;
    }

    const failed = [
        ...(Array.isArray(data.failedFiles) ? data.failedFiles : []),
        ...(Array.isArray(data.errFiles) ? data.errFiles : [])
    ].filter((value: unknown): value is string => typeof value === "string" && value !== "");
    if (failed.length > 0) {
        throw new ApiError(`Asset upload failed: ${failed[0]}`, -1);
    }
    if (data.succ === false) {
        throw new ApiError(data.err || "Asset upload failed", -1);
    }
    throw new ApiError("Asset upload did not return an asset path", -1);
}
