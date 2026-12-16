declare const __APP_VERSION__: string;

/** Installed plugin version, injected from package.json at build time. */
export const PLUGIN_VERSION: string =
    typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0";
