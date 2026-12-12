import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface Manifest {
    version: string;
    kernels?: string[];
    backends: string[];
    frontends: string[];
}

function loadManifest(): Manifest {
    return JSON.parse(
        readFileSync(resolve(process.cwd(), "plugin.json"), "utf8")
    ) as Manifest;
}

// The marketplace hides a plugin on a frontend/backend it does not declare
// (kernel/bazaar/plugin.go IsIncompatiblePlugin), so mobile support starts with
// the manifest.
describe("plugin manifest platform support", () => {
    it("declares the mobile app and mobile browser frontends", () => {
        expect(loadManifest().frontends).toEqual(
            expect.arrayContaining(["mobile", "browser-mobile"])
        );
    });

    it("declares the android and ios backends", () => {
        expect(loadManifest().backends).toEqual(
            expect.arrayContaining(["android", "ios"])
        );
    });

    it("does not declare kernel plugins the package does not ship", () => {
        expect(loadManifest().kernels).toBeUndefined();
    });
});
