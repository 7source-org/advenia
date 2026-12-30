import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// Content-Security-Policy and Strict-Transport-Security are set at runtime by src/proxy.ts: they depend on runtime
// configuration (NEXT_PUBLIC_APP_URL), while headers here are fixed at build time.
const securityHeaders = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // The microphone only for this origin: the assistant takes voice notes (recorded only when the person asks).
    { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
];

const nextConfig: NextConfig = {
    // Emits .next/standalone with only what is needed to run in a container (Docker/Kubernetes).
    output: "standalone",
    poweredByHeader: false,
    // pdfmake (Report PDFs) runs as plain Node: pdfkit and fontkit read files at runtime, which bundling breaks
    serverExternalPackages: ["pdfmake", "pdfjs-dist"],
    // src/lib/pdf.ts reads the static Outfit TTFs from the project root at runtime: copy them into the standalone build
    outputFileTracingIncludes: {
        "/api/v1/churches/*/reports/*": [
            "./src/fonts/Outfit-Regular.ttf",
            "./src/fonts/Outfit-SemiBold.ttf",
            "./src/fonts/Outfit-Oblique.ttf",
        ],
        // PDF.js finds its worker by a path it builds at runtime, which tracing misses: without it no PDF source is read
        "/api/v1/churches/*/assistant/knowledge/sources": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
    },
    // The opt-out URL and its confirmation carry the same signed capability.
    logging: { incomingRequests: { ignore: [/^\/(?:api\/v1\/)?whatsapp-opt-out(?:\/|\?|$)/] } },
    // `next build` checks the app's types only: a test still red never blocks a production build (`npm run typecheck`
    // checks the tests).
    typescript: { tsconfigPath: "tsconfig.build.json" },
    // `next dev` only: serve dev assets and the HMR socket to any host, so it works behind a remote proxy (code-server's
    // port domains, a tunnel). Next.js has no "allow all" switch and rejects a bare `*`/`**`; `**.*` matches any host
    // with a dot (localhost is always allowed). Production builds ignore this option.
    allowedDevOrigins: ["**.*"],
    experimental: {
        // Server Actions accept 1 MB by default; avatars go up to 2 MB (src/features/avatars) + multipart overhead
        serverActions: { bodySizeLimit: "3mb" },
        // Both `next dev` and `next build` start from scratch. Turbopack's on-disk cache (default since 16.1/16.4) is
        // never garbage-collected (`turbopackGc` is off): `.next/dev/cache` grew ~1 GB per e2e run (degrading first
        // response from 10 s to 113 s), and `.next/cache/turbopack` grew `.next` to 6.3 GB across repeated
        // `test:e2e:prod` builds (degrading `next build` from ~3 min to 16–20+ min and thrashing swap). CI Docker
        // builds discard `.next/cache` anyway.
        turbopackFileSystemCacheForDev: false,
        turbopackFileSystemCacheForBuild: false,
    },
    async headers() {
        return [{ source: "/(.*)", headers: securityHeaders }];
    },
};

// i18n: resolves the locale per request in src/i18n/request.ts
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

export default withNextIntl(nextConfig);
