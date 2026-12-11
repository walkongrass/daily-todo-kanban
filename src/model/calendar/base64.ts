/** UTF-8 safe base64 encoding for HTTP Basic credentials and proxy payloads. */
export function toBase64Utf8(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) {
        binary += String.fromCharCode(bytes[index]);
    }
    return btoa(binary);
}
