import { createServer, type IncomingHttpHeaders } from "node:http";
import { once } from "node:events";
import { version } from "../../../package.json";

const segments = { en: "en", "pt-BR": "pt", "es-419": "es" } as const;
const guides = {
    en: {
        title: "Record unavailability",
        description: "Tell your Church when you cannot serve",
        steps: "Steps",
        body: "Open My unavailability, choose the dates and save.",
    },
    "pt-BR": {
        title: "Registrar indisponibilidade",
        description: "Como avisar quando você não pode servir",
        steps: "Passos",
        body: "Abra Minha indisponibilidade, escolha as datas e salve.",
    },
    "es-419": {
        title: "Registrar indisponibilidad",
        description: "Cómo avisar cuando no puedes servir",
        steps: "Pasos",
        body: "Abre Mi indisponibilidad, elige las fechas y guarda.",
    },
};

/**
 * The official documentation site on loopback, documenting the installed release in every
 * language with one guide (`ASSISTANT_DOCS_URL` in tests/e2e/server.env points at it). Keeps every request it gets.
 */
export async function startFakeDocs(port = 4594) {
    const origin = `http://127.0.0.1:${port}`;
    const files = new Map<string, string>();
    for (const [locale, segment] of Object.entries(segments)) {
        const guide = guides[locale as keyof typeof guides];
        files.set(
            `/${segment}/llms.txt`,
            `# Advenia · ${locale} · ${version}\n\n## Docs\n- [${guide.title}](${origin}/${segment}/markdown/unavailability.md) — ${guide.description}\n`,
        );
        files.set(
            `/${segment}/markdown/unavailability.md`,
            `# ${guide.title}\n\n${guide.description}\n\n<${origin}/${segment}/docs/unavailability> · ${locale} · ${version}\n\n## ${guide.steps}\n\n${guide.body}\n`,
        );
    }
    const requests: { path: string; headers: IncomingHttpHeaders }[] = [];
    const server = createServer((req, res) => {
        requests.push({ path: req.url ?? "", headers: req.headers });
        const file = files.get(req.url ?? "");
        if (file === undefined) return res.writeHead(404).end();
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(file);
    });
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    return { origin, requests, close: () => server.close() };
}
