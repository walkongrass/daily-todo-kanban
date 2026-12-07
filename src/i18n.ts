let messages: Record<string, string> = {};

export function setMessages(next: Record<string, string>): void {
    messages = next ?? {};
}

export function t(key: string, fallback?: string): string {
    return messages[key] ?? fallback ?? key;
}
