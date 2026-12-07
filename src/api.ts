/**
 * Dependency-injected transport over the SiYuan kernel HTTP API.
 *
 * This module never imports the `siyuan` package: the plugin entry calls
 * `configureApi(fetchSyncPost)` once, and tests inject a fake transport.
 */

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

export function sql<T = any>(stmt: string): Promise<T[]> {
    return post<T[]>("/api/query/sql", { stmt });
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

export async function appendBlock(parentID: string, markdown: string): Promise<string> {
    const data = await post<Array<{ doOperations?: Array<{ id?: string }> }>>("/api/block/appendBlock", {
        parentID,
        dataType: "markdown",
        data: markdown
    });
    const id = data?.[0]?.doOperations?.[0]?.id;
    if (!id) {
        throw new ApiError("appendBlock did not return a block id", -1);
    }
    return id;
}

export async function moveBlock(id: string, parentID: string): Promise<void> {
    await post("/api/block/moveBlock", { id, parentID });
}

export async function deleteBlock(id: string): Promise<void> {
    await post("/api/block/deleteBlock", { id });
}

export async function updateBlockMarkdown(id: string, markdown: string): Promise<void> {
    await post("/api/block/updateBlock", { id, dataType: "markdown", data: markdown });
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
