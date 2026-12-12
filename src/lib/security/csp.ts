// Content Security Policy, set at runtime by src/proxy.ts (same image in every environment; headers in
// next.config.ts are fixed at build time). No nonces: pages stay static-capable. The browser only talks to this
// app — storage is private and reached through it. When adding third-party scripts or resources, allow
// their origin here.

export function contentSecurityPolicy({ dev, https }: { dev: boolean; https: boolean }) {
    return [
        "default-src 'self'",
        `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
        // PDF.js (the Report viewer) parses PDFs in a worker this app serves
        "worker-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' blob: data:",
        "font-src 'self'",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        ...(https ? ["upgrade-insecure-requests"] : []),
    ].join("; ");
}
