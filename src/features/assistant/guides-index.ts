import type { Locale } from "@/i18n/config";

// The official documentation site's machine-readable formats and the release
// rules for using them: pure, so the matching is tested apart from fetching and storing.
//
// An index (`<site>/<language>/llms.txt`) starts with `# Advenia · <language tag> · <release label>`, a frozen archive's
// with ` · discontinued` after it, and lists each guide as `- [Title](<Markdown URL>) — Description`. A guide page
// starts with `# Title`, its description and `<page URL> · <language tag> · <release label>`, then its body.

export type Release = { major: number; minor: number; patch: number };
export type Candidate = { release: string; discontinued: boolean };
export type IndexEntry = { title: string; url: string; description: string };
export type GuideIndex = { language: string; release: string; discontinued: boolean; guides: IndexEntry[] };
export type GuideSection = { heading: string | null; content: string };
export type GuidePage = { title: string; url: string; language: string; release: string; sections: GuideSection[] };

/** The site's language segment for each Advenia language. */
const segments: Record<Locale, string> = { en: "en", "pt-BR": "pt", "es-419": "es" };

/** The semantic version a release label starts with ("0.1.0-pre (baseline …)" is 0.1.0), or null. */
export function parseRelease(label: string): Release | null {
    const match = /(\d+)\.(\d+)\.(\d+)/.exec(label);
    return match ? { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) } : null;
}
const version = ({ major, minor, patch }: Release) => `${major}.${minor}.${patch}`;
const sameLine = (a: Release, b: Release) => a.major === b.major && a.minor === b.minor;

/** Whether guides documented for `cached` apply to the `installed` release: only within the same major.minor. */
export function compatible(installed: string, cached: string) {
    const a = parseRelease(installed);
    const b = parseRelease(cached);
    return !!a && !!b && sameLine(a, b);
}

/**
 * The documentation that applies to the installed release: the exact release first, then the closest patch of the same
 * major.minor (earlier patches before later ones), never another minor or major. A discontinued release's frozen
 * archive is used only when its line has no supported documentation.
 */
export function matchRelease<C extends Candidate>(installed: string, candidates: C[]): C | null {
    const target = parseRelease(installed);
    if (!target) return null;
    const line = candidates
        .map((candidate) => ({ candidate, release: parseRelease(candidate.release) }))
        .filter((c): c is { candidate: C; release: Release } => !!c.release && sameLine(c.release, target));
    // Earlier patches first, the closest first; then later ones, the closest first.
    const order = (a: Release, b: Release) => {
        const earlierA = a.patch <= target.patch;
        const earlierB = b.patch <= target.patch;
        if (earlierA !== earlierB) return earlierA ? -1 : 1;
        return earlierA ? b.patch - a.patch : a.patch - b.patch;
    };
    const best = (list: typeof line) => list.toSorted((a, b) => order(a.release, b.release))[0]?.candidate;
    return best(line.filter((c) => !c.candidate.discontinued)) ?? best(line) ?? null;
}

/** Where the Person's language keeps its current index, then the frozen archive of the installed major.minor. */
export function indexUrls(site: string, locale: Locale, installed: string) {
    const base = `${site.replace(/\/+$/, "")}/${segments[locale]}`;
    const release = parseRelease(installed);
    return [`${base}/llms.txt`, ...(release ? [`${base}/v${release.major}.${release.minor}/llms.txt`] : [])];
}

/** An index, its guides limited to the documentation site itself; null when the text is not an index. */
export function parseIndex(text: string, site: string): GuideIndex | null {
    const header = /^# Advenia · (\S+) · (.+?)( · discontinued)?\s*$/m.exec(text.split("\n", 1)[0] ?? "");
    const release = header && parseRelease(header[2]!);
    if (!header || !release) return null;
    const origin = new URL(site).origin;
    const guides = [...text.matchAll(/^- \[([^\]]+)\]\((\S+?)\)(?: — (.*))?$/gm)]
        .map(([, title, url, description]) => ({ title: title!.trim(), url: url!, description: description?.trim() ?? "" }))
        .filter(({ url }) => URL.canParse(url) && new URL(url).origin === origin);
    return { language: header[1]!, release: version(release), discontinued: !!header[3], guides };
}

/** A guide page split into its `##` sections (the first, untitled, carries the description); null when it is not one. */
export function parsePage(markdown: string): GuidePage | null {
    const title = /^# (.+)$/m.exec(markdown.split("\n", 1)[0] ?? "")?.[1]?.trim();
    const meta = /^<(https?:\/\/[^>\s]+)> · (\S+) · (.+)$/m.exec(markdown);
    const release = meta && parseRelease(meta[3]!);
    if (!title || !meta || !release) return null;
    const description = markdown.slice(markdown.indexOf("\n") + 1, meta.index).trim();
    const [lead = "", ...rest] = markdown.slice(meta.index + meta[0].length).split(/^## /m);
    const sections: GuideSection[] = [{ heading: null, content: [description, lead.trim()].filter(Boolean).join("\n\n") }];
    for (const part of rest) {
        const end = part.indexOf("\n");
        const heading = (end < 0 ? part : part.slice(0, end)).trim();
        sections.push({ heading, content: end < 0 ? "" : part.slice(end + 1).trim() });
    }
    return {
        title,
        url: meta[1]!,
        language: meta[2]!,
        release: version(release),
        sections: sections.filter((s) => s.content || s.heading),
    };
}
