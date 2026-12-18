const limit = 3800;

export function replyPage(text: string, footer: string) {
    const parts: string[] = [];
    let rest = text.trim();
    for (let i = 0; i < 3 && rest; i++) {
        if (rest.length <= limit) {
            parts.push(rest);
            rest = "";
            break;
        }
        const suffix = i === 2 ? "\n\n" + footer : "";
        let end = limit - suffix.length;
        const line = rest.lastIndexOf("\n", end);
        if (line > 0) end = line;
        else if (/[\uD800-\uDBFF]/.test(rest[end - 1]!)) end--;
        parts.push(rest.slice(0, end).trimEnd() + suffix);
        rest = rest.slice(end).trimStart();
    }
    return { parts, rest };
}
