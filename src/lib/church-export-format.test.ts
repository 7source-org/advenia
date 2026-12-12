// @vitest-environment node
import { createCipheriv, createHash, createHmac, randomBytes, scryptSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import {
    type ExportKey,
    type ExportPart,
    type ExportPartSource,
    type UpgradeStep,
    createExportKey,
    openChurchExport,
    readRows,
    writeChurchExport,
} from "./church-export-format";

const PASSWORD = "Coração-de-Estudante";
const SOURCE = { adveniaVersion: "0.1.0", exportedAt: "2026-12-11T12:00:00.000Z", sourceChurch: { id: "c1", name: "Central de São José" } };
const HEADER = 94;
const SEGMENT = 64 * 1024 + 16;

let key: ExportKey;
beforeAll(async () => {
    key = await createExportKey(PASSWORD);
});

async function* from<T>(items: readonly T[]) {
    yield* items;
}

const rows = (entity: string, items: readonly object[]): ExportPartSource => ({ entity, rows: () => from(items) });
const file = (name: string, bytes: Uint8Array): ExportPartSource => ({ name, content: () => from([bytes]) });

async function collect(stream: AsyncIterable<Uint8Array>) {
    return Buffer.concat(await Array.fromAsync(stream));
}

const write = (parts: ExportPartSource[]) => collect(writeChurchExport({ key, ...SOURCE, parts }));

/** The file as storage delivers it: in chunks that line up with nothing in the format. */
async function* chunked(bytes: Uint8Array, size = 10_007) {
    for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}

type Options = Parameters<typeof openChurchExport>[2];

/** Reads the whole file: the manifest, and what every part holds (rows for an entity, bytes for a file). */
async function readAll(bytes: Uint8Array, unlock: Parameters<typeof openChurchExport>[1] = { key }, options?: Options) {
    const opened = await openChurchExport(chunked(bytes), unlock, options);
    const parts: Record<string, unknown> = {};
    for await (const part of opened.parts())
        parts[part.name] = part.entity ? await Array.fromAsync(readRows(part)) : await collect(part.content);
    return { manifest: opened.manifest, parts };
}

const failure = (read: Promise<unknown>) =>
    read.then(
        () => "read",
        (error: { code?: string }) => error.code ?? String(error),
    );

/** A file of exactly three segments: 64 KiB, 64 KiB and the rest. */
const threeSegments = () => write([rows("persons", [{ id: "p1" }]), file("photos/p1", randomBytes(150_000))]);

const flipped = (bytes: Buffer, at: number) => {
    const copy = Buffer.from(bytes);
    copy[at] ^= 1;
    return copy;
};

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * An encoder written from the format's description, apart from the one under test: it can state a checksum, a count or
 * a version that isn't true, and uses a cheaper key derivation.
 */
function forge(
    parts: [name: string, bytes: Buffer][],
    { manifest = {}, version = 1, N = 1024 }: { manifest?: object; version?: number; N?: number } = {},
) {
    const [r, p, salt, prefix] = [8, 1, randomBytes(16), randomBytes(8)];
    const secret = scryptSync(PASSWORD, salt, 32, { N, r, p });
    const fields = Buffer.alloc(14);
    fields.writeUInt16BE(version, 0);
    fields.writeUInt32BE(N, 2);
    fields.writeUInt32BE(r, 6);
    fields.writeUInt32BE(p, 10);
    const check = createHmac("sha256", secret).update("advenia church export key check").digest().subarray(0, 16);
    const clear = Buffer.concat([Buffer.from("ADVENIA\x1a", "latin1"), fields, salt, prefix, check]);
    const header = Buffer.concat([clear, createHash("sha256").update(clear).digest()]);

    const stated = {
        formatVersion: version,
        ...SOURCE,
        counts: Object.fromEntries(
            parts
                .filter(([name]) => name.endsWith(".jsonl"))
                .map(([name, bytes]) => [name.slice(0, -6), bytes.filter((b) => b === 10).length]),
        ),
        parts: parts.map(([name, bytes]) => ({ name, size: bytes.length, sha256: sha256(bytes) })),
        ...manifest,
    };
    const frame = ([name, bytes]: [string, Buffer]) => {
        const lengths = Buffer.alloc(10);
        lengths.writeUInt16BE(Buffer.byteLength(name), 0);
        lengths.writeBigUInt64BE(BigInt(bytes.length), 2);
        return Buffer.concat([lengths.subarray(0, 2), Buffer.from(name), lengths.subarray(2), bytes]);
    };
    const plain = Buffer.concat([["manifest.json", Buffer.from(JSON.stringify(stated))] as [string, Buffer], ...parts].map(frame));

    const segments: Buffer[] = [];
    for (let at = 0, counter = 0; at < plain.length; at += 65_536, counter++) {
        const nonce = Buffer.alloc(12);
        prefix.copy(nonce);
        nonce.writeUInt32BE(counter, 8);
        const cipher = createCipheriv("aes-256-gcm", secret, nonce, { authTagLength: 16 });
        cipher.setAAD(Buffer.concat([createHash("sha256").update(header).digest(), Buffer.from([at + 65_536 >= plain.length ? 1 : 0])]));
        segments.push(cipher.update(plain.subarray(at, at + 65_536)), cipher.final(), cipher.getAuthTag());
    }
    return Buffer.concat([header, ...segments]);
}

const PERSONS: [string, Buffer] = ["persons.jsonl", Buffer.from('{"id":"p1"}\n{"id":"p2"}\n')];

describe("writing and reading a Church export", () => {
    it("gives back every part, accented text and a part larger than a segment included", async () => {
        const people = [
            { id: "p1", name: "Conceição Araújo", notes: "Não pode aos sábados à noite\nligar antes 🎵" },
            { id: "p2", name: "Íris Muñoz", birthDate: "2014-02-28", email: null },
        ];
        const photo = randomBytes(200_000);

        const read = await readAll(await write([rows("persons", people), rows("links", []), file("photos/p1", photo)]), {
            password: PASSWORD,
        });

        expect(read.parts).toEqual({ "persons.jsonl": people, "links.jsonl": [], "photos/p1": photo });
        expect(read.manifest).toEqual({
            formatVersion: 1,
            ...SOURCE,
            counts: { persons: 2, links: 0 },
            parts: [
                { name: "persons.jsonl", size: expect.any(Number), sha256: expect.stringMatching(/^[0-9a-f]{64}$/) },
                { name: "links.jsonl", size: 0, sha256: sha256(Buffer.alloc(0)) },
                { name: "photos/p1", size: 200_000, sha256: sha256(photo) },
            ],
        });
    });

    it("reads a file another encoder wrote from the format's description, with its own key derivation cost", async () => {
        expect((await readAll(forge([PERSONS]), { password: PASSWORD })).parts).toEqual({ "persons.jsonl": [{ id: "p1" }, { id: "p2" }] });
    });

    it("states version 1 and the scrypt parameters in the clear, and nothing of the Church", async () => {
        const bytes = await write([rows("persons", [{ name: "Conceição" }])]);

        expect([bytes.readUInt16BE(8), bytes.readUInt32BE(10), bytes.readUInt32BE(14), bytes.readUInt32BE(18)]).toEqual([1, 2 ** 17, 8, 1]);
        for (const secret of ["manifest", "persons", "Central", "Conceição", PASSWORD]) expect(bytes.includes(secret)).toBe(false);
    });

    it("never repeats its bytes, the same key and content written again", async () => {
        const parts = [rows("persons", [{ id: "p1" }])];
        const [first, second] = [await write(parts), await write(parts)];

        expect(first.subarray(HEADER).equals(second.subarray(HEADER))).toBe(false);
    });

    it("opens with the password typed with decomposed accents", async () => {
        const bytes = forge([PERSONS]);
        expect(await failure(openChurchExport(chunked(bytes), { password: PASSWORD.normalize("NFD") }))).toBe("read");
    });

    it("shows the manifest after reading the first segments only", async () => {
        const bytes = await write([file("photos/p1", randomBytes(2_000_000))]);
        let consumed = 0;
        async function* counting() {
            for await (const chunk of chunked(bytes)) {
                consumed += chunk.length;
                yield chunk;
            }
        }

        const opened = await openChurchExport(counting(), { key });
        await opened.close();

        expect(opened.manifest.sourceChurch.name).toBe("Central de São José");
        expect(consumed).toBeLessThan(3 * SEGMENT);
    });

    it("streams: a large part is written without waiting for its end", async () => {
        const chunk = Buffer.alloc(64 * 1024);
        let produced = 0;
        const large: ExportPartSource = {
            name: "photos/p1",
            async *content() {
                for (produced = 0; produced < 500; produced++) yield chunk;
            },
        };

        let producedAtFirstSegment = 0;
        for await (const bytes of writeChurchExport({ key, ...SOURCE, parts: [large] })) {
            if (bytes.length < SEGMENT) continue;
            producedAtFirstSegment = produced;
            break;
        }
        expect(producedAtFirstSegment).toBeLessThan(5);
    });

    it("passes over the parts nobody reads, still checking them", async () => {
        const opened = await openChurchExport(chunked(await threeSegments()), { key });
        const names: string[] = [];
        for await (const part of opened.parts()) names.push(part.name);
        expect(names).toEqual(["persons.jsonl", "photos/p1"]);
    });

    it("refuses to write a part that changed between its checksum and its content", async () => {
        let reads = 0;
        const changing: ExportPartSource = { entity: "persons", rows: () => from([{ read: ++reads }]) };
        await expect(write([changing])).rejects.toThrow(/changed/);
    });
});

describe("refusing a file", () => {
    it("a wrong password", async () => {
        expect(await failure(readAll(forge([PERSONS]), { password: "another password" }))).toBe("WRONG_PASSWORD");
    });

    it("a file that is not an export", async () => {
        expect(await failure(readAll(Buffer.from("PK\x03\x04 a spreadsheet, not an export")))).toBe("NOT_AN_EXPORT");
        expect(await failure(readAll(Buffer.alloc(0)))).toBe("NOT_AN_EXPORT");
    });

    it.each([
        ["first", HEADER + 100],
        ["second", HEADER + SEGMENT + 100],
        ["last", HEADER + 2 * SEGMENT + 100],
    ])("one flipped byte in the %s segment", async (_segment, at) => {
        expect(await failure(readAll(flipped(await threeSegments(), at)))).toBe("SEGMENT_DAMAGED");
    });

    it("two segments swapped", async () => {
        const bytes = await threeSegments();
        const [first, second] = [bytes.subarray(HEADER, HEADER + SEGMENT), bytes.subarray(HEADER + SEGMENT, HEADER + 2 * SEGMENT)];
        const swapped = Buffer.concat([bytes.subarray(0, HEADER), second, first, bytes.subarray(HEADER + 2 * SEGMENT)]);
        expect(await failure(readAll(swapped))).toBe("SEGMENT_DAMAGED");
    });

    it.each([0, 1, 2])("cut after %i segments", async (segments) => {
        const cut = (await threeSegments()).subarray(0, HEADER + segments * SEGMENT);
        expect(await failure(readAll(cut))).toBe("TRUNCATED");
    });

    it("cut inside the header", async () => {
        expect(await failure(readAll((await threeSegments()).subarray(0, 50)))).toBe("TRUNCATED");
    });

    it.each([
        ["scrypt parameters", 12],
        ["salt", 25],
        ["nonce prefix", 40],
        ["key check", 50],
        ["digest", 80],
    ])("a changed header byte in its %s, whatever the password", async (_field, at) => {
        expect(await failure(readAll(flipped(forge([PERSONS]), at), { password: PASSWORD }))).toBe("HEADER_DAMAGED");
    });

    it("a header rewritten with a digest of its own", async () => {
        const bytes = flipped(await threeSegments(), 40);
        createHash("sha256").update(bytes.subarray(0, 62)).digest().copy(bytes, 62);
        expect(await failure(readAll(bytes))).toBe("SEGMENT_DAMAGED");
    });

    it("a key derivation that would exhaust the memory", async () => {
        const bytes = forge([PERSONS]);
        bytes.writeUInt32BE(2 ** 30, 10);
        createHash("sha256").update(bytes.subarray(0, 62)).digest().copy(bytes, 62);
        expect(await failure(readAll(bytes, { password: PASSWORD }))).toBe("HEADER_DAMAGED");
    });

    it("a part whose checksum does not match", async () => {
        const parts = [{ name: "persons.jsonl", size: PERSONS[1].length, sha256: sha256(Buffer.from("something else")) }];
        expect(await failure(readAll(forge([PERSONS], { manifest: { parts } }), { password: PASSWORD }))).toBe("PART_DAMAGED");
    });

    it("an entity whose count does not match", async () => {
        expect(await failure(readAll(forge([PERSONS], { manifest: { counts: { persons: 3 } } }), { password: PASSWORD }))).toBe(
            "CONTENTS_MISMATCH",
        );
    });

    it("parts other than the manifest's", async () => {
        const stated = { name: "persons.jsonl", size: PERSONS[1].length, sha256: sha256(PERSONS[1]) };
        for (const parts of [[], [{ ...stated, name: "links.jsonl" }], [stated, { ...stated, name: "photos/p1" }]]) {
            const forged = forge([PERSONS], { manifest: { parts } });
            expect(await failure(readAll(forged, { password: PASSWORD }))).toBe("CONTENTS_MISMATCH");
        }
    });

    it("format version 2, read by a version 1 reader", async () => {
        expect(await failure(readAll(forge([PERSONS], { version: 2 }), { password: PASSWORD }))).toBe("FORMAT_TOO_NEW");
    });
});

describe("a file of an older version", () => {
    // Written by version 1 and never regenerated: every later version must still read it
    const fixture = () => readFile("tests/fixtures/church-export-v1.advenia");
    const FIXTURE_PASSWORD = "fixture-password";

    it("is read as it was written", async () => {
        const { manifest, parts } = await readAll(await fixture(), { password: FIXTURE_PASSWORD });
        expect(manifest).toMatchObject({
            formatVersion: 1,
            sourceChurch: { id: "c1", name: "Central de São José" },
            counts: { persons: 2 },
        });
        expect(parts).toEqual({
            "persons.jsonl": [
                { id: "p1", name: "Conceição" },
                { id: "p2", name: "Íris" },
            ],
            "photos/p1": Buffer.from("photo of p1"),
        });
    });

    it("goes through every upgrade step in order", async () => {
        const eachPerson = (change: (row: Record<string, unknown>) => object): UpgradeStep =>
            async function* (parts) {
                for await (const part of parts) {
                    if (part.entity !== "persons") {
                        yield part;
                        continue;
                    }
                    const lines = async function* () {
                        for await (const row of readRows(part)) yield Buffer.from(`${JSON.stringify(change(row))}\n`);
                    };
                    yield { ...part, content: lines() } satisfies ExportPart;
                }
            };
        const upgrades = {
            1: eachPerson(({ id, name }) => ({ id, fullName: name })),
            2: eachPerson(({ id, fullName }) => ({ id, fullName: `${String(fullName)}!` })),
        };

        const { parts } = await readAll(await fixture(), { password: FIXTURE_PASSWORD }, { version: 3, upgrades });

        expect(parts).toEqual({
            "persons.jsonl": [
                { id: "p1", fullName: "Conceição!" },
                { id: "p2", fullName: "Íris!" },
            ],
            "photos/p1": Buffer.from("photo of p1"),
        });
    });
});
