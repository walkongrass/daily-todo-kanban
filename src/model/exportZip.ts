import { Zip, ZipPassThrough } from "fflate";

export interface ZipEntry {
    name: string;
    data: Uint8Array;
}

export interface BuildZipOptions {
    entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>;
    signal?: AbortSignal;
    onProgress?: (done: number) => void;
}

function abortError(): DOMException {
    return new DOMException("Export cancelled", "AbortError");
}

async function* toAsync(
    entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>
): AsyncGenerator<ZipEntry> {
    if (typeof (entries as AsyncIterable<ZipEntry>)[Symbol.asyncIterator] === "function") {
        yield* entries as AsyncIterable<ZipEntry>;
        return;
    }
    for (const entry of entries as Iterable<ZipEntry>) {
        yield entry;
    }
}

export async function buildZip(options: BuildZipOptions): Promise<Uint8Array> {
    const { signal, onProgress } = options;
    if (signal?.aborted) {
        throw abortError();
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    let zipError: unknown = null;
    let resolveDone!: () => void;
    let rejectDone!: (error: unknown) => void;
    const done = new Promise<void>((resolve, reject) => {
        resolveDone = resolve;
        rejectDone = reject;
    });

    const zip = new Zip((error, chunk, final) => {
        if (error) {
            zipError = error;
            rejectDone(error);
            return;
        }
        if (chunk.length > 0) {
            chunks.push(chunk);
            total += chunk.length;
        }
        if (final) {
            resolveDone();
        }
    });

    let count = 0;
    for await (const entry of toAsync(options.entries)) {
        if (signal?.aborted) {
            throw abortError();
        }
        const file = new ZipPassThrough(entry.name);
        zip.add(file);
        file.push(entry.data, true);
        count += 1;
        onProgress?.(count);
        if (zipError) {
            throw zipError;
        }
    }

    zip.end();
    await done;
    if (zipError) {
        throw zipError;
    }

    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
    }
    return out;
}
