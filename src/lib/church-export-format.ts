import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * The Church export file (`.advenia`), written and read as streams, never whole in memory. It knows bytes, parts and
 * rows, not what a Church is.
 *
 *     header    magic (8) · version (u16) · scrypt N, r, p (u32 each) · salt (16) · nonce prefix (8) · key check (16)
 *               · SHA-256 of all the above (32)
 *     body      AES-256-GCM segments of 64 KiB of plaintext (the last one shorter), each followed by its tag (16)
 *     plaintext parts, each: name length (u16) · name · content length (u64) · content; `manifest.json` first
 *
 * Integers are big-endian. A segment's nonce is the prefix and its counter (u32), and its associated data the SHA-256
 * of the whole header and whether it is the last (1 or 0), so a reordered, cut or grafted file doesn't authenticate.
 * The key check and the header's digest only tell one refusal from another: what protects the file is the segments.
 */
export const FORMAT_VERSION = 1;

const MAGIC = Buffer.from("ADVENIA\x1a", "latin1");
const SALT_BYTES = 16;
const PREFIX_BYTES = 8;
const CHECK_BYTES = 16;
const DIGEST_BYTES = 32;
const KEY_BYTES = 32;
const TAG_BYTES = 16;
const SEGMENT_BYTES = 64 * 1024;
const FIELDS_BYTES = MAGIC.length + 2 + 3 * 4;
const HEADER_BYTES = FIELDS_BYTES + SALT_BYTES + PREFIX_BYTES + CHECK_BYTES + DIGEST_BYTES;
const MANIFEST = "manifest.json";
const ENTITY_SUFFIX = ".jsonl";
/** Far above any Church's: a manifest is read into memory. */
const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
const MAX_SCRYPT_MEMORY = 512 * 1024 * 1024;

export type FormatErrorCode =
    | "NOT_AN_EXPORT"
    | "FORMAT_TOO_NEW"
    | "HEADER_DAMAGED"
    | "WRONG_PASSWORD"
    /** A segment changed, or isn't where it was written */
    | "SEGMENT_DAMAGED"
    | "TRUNCATED"
    /** A part isn't the one its checksum was taken from */
    | "PART_DAMAGED"
    /** The parts or the rows aren't the ones the manifest lists */
    | "CONTENTS_MISMATCH";

/** Why a file is refused. */
export class ChurchExportFormatError extends Error {
    constructor(
        readonly code: FormatErrorCode,
        message: string,
    ) {
        super(message);
        this.name = "ChurchExportFormatError";
    }
}

/** What is being exported changed between its two readings: the export may start over from another instant. */
export class ExportSourceChangedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ExportSourceChangedError";
    }
}

const manifestSchema = z.object({
    formatVersion: z.number().int().positive(),
    adveniaVersion: z.string(),
    exportedAt: z.iso.datetime(),
    sourceChurch: z.object({ id: z.string(), name: z.string() }),
    /** Rows per entity */
    counts: z.record(z.string(), z.number().int().nonnegative()),
    /** Every part after the manifest, in order */
    parts: z.array(z.object({ name: z.string(), size: z.number().int().nonnegative(), sha256: z.string() })),
});

export type Manifest = z.infer<typeof manifestSchema>;

// ── Key ──────────────────────────────────────────────────────────────────────

/** scrypt's cost: its CPU and memory, block size and parallelism, under the names the algorithm gives them. */
type ScryptParameters = { N: number; r: number; p: number };

/** The file's key with what the header states to derive it again from the password. */
export type ExportKey = ScryptParameters & { secret: Buffer; salt: Buffer };

const SCRYPT: ScryptParameters = { N: 2 ** 17, r: 8, p: 1 };

const scryptMemory = ({ N, r, p }: ScryptParameters) => 128 * r * (N + p + 2);

function deriveKey(password: string, salt: Buffer, { N, r, p }: ScryptParameters): Promise<ExportKey> {
    return new Promise((resolve, reject) => {
        // Normalised: the same accented password may be typed composed on one system and decomposed on another
        scrypt(password.normalize("NFKC"), salt, KEY_BYTES, { N, r, p, maxmem: scryptMemory({ N, r, p }) }, (error, secret) =>
            error ? reject(error) : resolve({ secret, salt, N, r, p }),
        );
    });
}

/** Derives a new file's key from its password. */
export const createExportKey = (password: string) => deriveKey(password, randomBytes(SALT_BYTES), SCRYPT);

const keyCheck = ({ secret }: ExportKey) =>
    createHmac("sha256", secret).update("advenia church export key check").digest().subarray(0, CHECK_BYTES);

// ── Header and segments ──────────────────────────────────────────────────────

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest();

/** What encrypts or decrypts a file's segments. */
type SegmentCipher = { secret: Buffer; prefix: Buffer; headerDigest: Buffer };

function segmentParameters({ prefix, headerDigest }: SegmentCipher, index: number, final: boolean) {
    const nonce = Buffer.alloc(PREFIX_BYTES + 4);
    prefix.copy(nonce);
    nonce.writeUInt32BE(index, PREFIX_BYTES);
    return { nonce, associatedData: Buffer.concat([headerDigest, Buffer.from([final ? 1 : 0])]) };
}

function sealSegment(cipher: SegmentCipher, index: number, final: boolean, plain: Uint8Array) {
    const { nonce, associatedData } = segmentParameters(cipher, index, final);
    const gcm = createCipheriv("aes-256-gcm", cipher.secret, nonce, { authTagLength: TAG_BYTES }).setAAD(associatedData);
    return Buffer.concat([gcm.update(plain), gcm.final(), gcm.getAuthTag()]);
}

/** The segment's plaintext; null when it doesn't authenticate at that place. */
function openSegment(cipher: SegmentCipher, index: number, final: boolean, sealed: Buffer) {
    if (sealed.length <= TAG_BYTES) return null;
    const { nonce, associatedData } = segmentParameters(cipher, index, final);
    const gcm = createDecipheriv("aes-256-gcm", cipher.secret, nonce, { authTagLength: TAG_BYTES }).setAAD(associatedData);
    gcm.setAuthTag(sealed.subarray(-TAG_BYTES));
    const plain = gcm.update(sealed.subarray(0, -TAG_BYTES));
    try {
        gcm.final();
    } catch {
        return null;
    }
    return plain;
}

function buildHeader(key: ExportKey, prefix: Buffer) {
    const fields = Buffer.alloc(FIELDS_BYTES);
    MAGIC.copy(fields);
    let at = fields.writeUInt16BE(FORMAT_VERSION, MAGIC.length);
    for (const parameter of [key.N, key.r, key.p]) at = fields.writeUInt32BE(parameter, at);
    const clear = Buffer.concat([fields, key.salt, prefix, keyCheck(key)]);
    return Buffer.concat([clear, sha256(clear)]);
}

// ── Writing ──────────────────────────────────────────────────────────────────

/**
 * A part to write: the rows of an entity (a JSON Lines part) or a file's bytes. The manifest comes first and states
 * every part's size and checksum, so each is read twice and must give the same both times (one database snapshot).
 */
export type ExportPartSource =
    { entity: string; rows: () => AsyncIterable<object> } | { name: string; content: () => AsyncIterable<Uint8Array> };

async function* jsonLines(rows: AsyncIterable<object>) {
    for await (const row of rows) yield Buffer.from(`${JSON.stringify(row)}\n`);
}

const partName = (source: ExportPartSource) => ("entity" in source ? `${source.entity}${ENTITY_SUFFIX}` : source.name);
const partContent = (source: ExportPartSource) => ("entity" in source ? jsonLines(source.rows()) : source.content());

/** Passes a content on and, at its end, tells what went by (a line is a row). */
async function* measure(content: AsyncIterable<Uint8Array>, done: (measured: { size: number; lines: number; sha256: string }) => void) {
    const hash = createHash("sha256");
    let size = 0;
    let lines = 0;
    for await (const chunk of content) {
        hash.update(chunk);
        size += chunk.length;
        for (let at = chunk.indexOf(10); at !== -1; at = chunk.indexOf(10, at + 1)) lines++;
        yield chunk;
    }
    done({ size, lines, sha256: hash.digest("hex") });
}

function frameHeader(name: string, size: number) {
    const encoded = Buffer.from(name);
    const frame = Buffer.alloc(2 + encoded.length + 8);
    frame.writeUInt16BE(encoded.length, 0);
    encoded.copy(frame, 2);
    frame.writeBigUInt64BE(BigInt(size), 2 + encoded.length);
    return frame;
}

async function* frames(manifest: Manifest, sources: readonly ExportPartSource[]): AsyncGenerator<Uint8Array> {
    const first = Buffer.from(JSON.stringify(manifest));
    yield frameHeader(MANIFEST, first.length);
    yield first;
    for (const [index, source] of sources.entries()) {
        const stated = manifest.parts[index];
        yield frameHeader(stated.name, stated.size);
        yield* measure(partContent(source), ({ size, sha256 }) => {
            if (size !== stated.size || sha256 !== stated.sha256) {
                throw new ExportSourceChangedError(`Part "${stated.name}" changed while it was exported`);
            }
        });
    }
}

/** Writes a Church export: its bytes, in order, as `parts` are read. */
export async function* writeChurchExport({
    key,
    parts: sources,
    ...source
}: Pick<Manifest, "adveniaVersion" | "exportedAt" | "sourceChurch"> & {
    key: ExportKey;
    parts: readonly ExportPartSource[];
}): AsyncGenerator<Buffer> {
    const manifest: Manifest = { formatVersion: FORMAT_VERSION, ...source, counts: {}, parts: [] };
    for (const part of sources) {
        const passing = measure(partContent(part), ({ lines, ...measured }) => {
            manifest.parts.push({ name: partName(part), ...measured });
            if ("entity" in part) manifest.counts[part.entity] = lines;
        });
        for await (const _ of passing);
    }

    const prefix = randomBytes(PREFIX_BYTES);
    const header = buildHeader(key, prefix);
    yield header;

    const cipher = { secret: key.secret, prefix, headerDigest: sha256(header) };
    const segment = Buffer.alloc(SEGMENT_BYTES);
    let filled = 0;
    let index = 0;
    for await (const chunk of frames(manifest, sources)) {
        for (let at = 0; at < chunk.length;) {
            // Sealed only once more content arrives, so the last segment is always known to be the last
            if (filled === SEGMENT_BYTES) {
                yield sealSegment(cipher, index++, false, segment);
                filled = 0;
            }
            const taken = Math.min(SEGMENT_BYTES - filled, chunk.length - at);
            segment.set(chunk.subarray(at, at + taken), filled);
            filled += taken;
            at += taken;
        }
    }
    yield sealSegment(cipher, index, true, segment.subarray(0, filled));
}

// ── Reading ──────────────────────────────────────────────────────────────────

/** Takes exact numbers of bytes from a stream of chunks of any size. */
class ByteReader {
    private readonly chunks: AsyncIterator<Uint8Array>;
    private rest: Uint8Array = Buffer.alloc(0);

    constructor(stream: AsyncIterable<Uint8Array>) {
        this.chunks = stream[Symbol.asyncIterator]();
    }

    /** The next bytes, at most `max`; null at the end of the stream. */
    async next(max: number): Promise<Buffer | null> {
        while (this.rest.length === 0) {
            const { done, value } = await this.chunks.next();
            if (done) return null;
            this.rest = value;
        }
        const taken = this.rest.subarray(0, max);
        this.rest = this.rest.subarray(taken.length);
        return Buffer.from(taken.buffer, taken.byteOffset, taken.length);
    }

    /** The next `size` bytes, fewer when the stream ends before. */
    async take(size: number) {
        const taken: Buffer[] = [];
        for (let missing = size; missing > 0;) {
            const chunk = await this.next(missing);
            if (!chunk) break;
            taken.push(chunk);
            missing -= chunk.length;
        }
        return Buffer.concat(taken);
    }

    async close() {
        await this.chunks.return?.();
    }
}

/** A part as read. Its content is checked as it is read: an error at its end means it isn't the one exported. */
export type ExportPart = {
    name: string;
    /** The entity whose rows it holds (`readRows`); null for a file */
    entity: string | null;
    content: AsyncIterable<Uint8Array>;
};

/** Turns the parts of one format version into the next one's. */
export type UpgradeStep = (parts: AsyncIterable<ExportPart>) => AsyncIterable<ExportPart>;

/** By the version each reads: 1 turns a version 1 file into version 2. */
const UPGRADES: Record<number, UpgradeStep> = {};

const truncated = () => new ChurchExportFormatError("TRUNCATED", "The file ends before its last segment");
const headerDamaged = (message = "The header was changed") => new ChurchExportFormatError("HEADER_DAMAGED", message);
const mismatch = (message: string) => new ChurchExportFormatError("CONTENTS_MISMATCH", message);

async function readHeader(file: ByteReader, version: number) {
    const start = await file.take(MAGIC.length + 2);
    if (!start.subarray(0, MAGIC.length).equals(MAGIC)) throw new ChurchExportFormatError("NOT_AN_EXPORT", "Not a Church export");
    if (start.length < MAGIC.length + 2) throw truncated();
    // Before anything else: a newer version may lay out the rest of its header in another way
    const formatVersion = start.readUInt16BE(MAGIC.length);
    if (formatVersion > version)
        throw new ChurchExportFormatError("FORMAT_TOO_NEW", `Format version ${formatVersion} is newer than ${version}`);

    const rest = await file.take(HEADER_BYTES - start.length);
    if (start.length + rest.length < HEADER_BYTES) throw truncated();
    const header = Buffer.concat([start, rest]);
    const clear = header.subarray(0, -DIGEST_BYTES);
    if (formatVersion < 1 || !sha256(clear).equals(header.subarray(-DIGEST_BYTES))) throw headerDamaged();

    const [N, r, p] = [0, 4, 8].map((offset) => header.readUInt32BE(MAGIC.length + 2 + offset));
    // The file is untrusted: it doesn't get to choose how much memory or time its key takes
    const powerOfTwo = N > 1 && Number.isInteger(Math.log2(N));
    if (!powerOfTwo || r < 1 || p < 1 || p > 4 || scryptMemory({ N, r, p }) > MAX_SCRYPT_MEMORY) {
        throw headerDamaged("The header asks for key derivation parameters out of range");
    }
    const fields = [SALT_BYTES, PREFIX_BYTES, CHECK_BYTES];
    const [salt, prefix, check] = fields.map((size, index) => {
        const at = FIELDS_BYTES + fields.slice(0, index).reduce((sum, previous) => sum + previous, 0);
        return Buffer.from(header.subarray(at, at + size));
    });
    return { formatVersion, N, r, p, salt, prefix, check, digest: sha256(header) };
}

async function* decrypt(file: ByteReader, cipher: SegmentCipher): AsyncGenerator<Buffer> {
    const size = SEGMENT_BYTES + TAG_BYTES;
    let sealed = await file.take(size);
    if (sealed.length === 0) throw truncated();
    for (let index = 0; sealed.length > 0; index++) {
        const next = sealed.length === size ? await file.take(size) : Buffer.alloc(0);
        const final = next.length === 0;
        const plain = openSegment(cipher, index, final, sealed);
        if (!plain) {
            // Good, only not written as the last one: the rest of the file is missing
            if (final && openSegment(cipher, index, false, sealed)) throw truncated();
            throw new ChurchExportFormatError("SEGMENT_DAMAGED", `Segment ${index} was changed or moved`);
        }
        yield plain;
        sealed = next;
    }
}

/** The next part's name and size; null at the end of the file. */
async function readFrameHeader(plain: ByteReader) {
    const nameLength = await plain.take(2);
    if (nameLength.length === 0) return null;
    const name = nameLength.length === 2 ? await plain.take(nameLength.readUInt16BE()) : Buffer.alloc(0);
    const size = await plain.take(8);
    if (size.length < 8) throw mismatch("The file ends inside a part");
    return { name: name.toString(), size: Number(size.readBigUInt64BE()) };
}

async function readManifest(plain: ByteReader, formatVersion: number) {
    const frame = await readFrameHeader(plain);
    if (frame?.name !== MANIFEST || frame.size > MAX_MANIFEST_BYTES) throw mismatch("The file doesn't start with its manifest");
    const content = (await plain.take(frame.size)).toString();
    let parsed: unknown;
    try {
        parsed = JSON.parse(content);
    } catch {
        throw mismatch("The manifest is not JSON");
    }
    const manifest = manifestSchema.safeParse(parsed);
    if (!manifest.success || manifest.data.formatVersion !== formatVersion) throw mismatch("The manifest is not valid");
    return manifest.data;
}

async function* readContent(plain: ByteReader, size: number): AsyncGenerator<Buffer> {
    for (let missing = size; missing > 0;) {
        const chunk = await plain.next(missing);
        if (!chunk) throw mismatch("The file ends inside a part");
        missing -= chunk.length;
        yield chunk;
    }
}

/** Every part the manifest lists, in order, each checked against it. */
async function* verifiedParts(plain: ByteReader, manifest: Manifest): AsyncGenerator<ExportPart> {
    const uncounted = new Set(Object.keys(manifest.counts));
    for (const stated of manifest.parts) {
        const frame = await readFrameHeader(plain);
        if (frame?.name !== stated.name || frame.size !== stated.size) throw mismatch(`Part "${stated.name}" is missing`);
        const entity = stated.name.endsWith(ENTITY_SUFFIX) ? stated.name.slice(0, -ENTITY_SUFFIX.length) : null;
        if (entity !== null) uncounted.delete(entity);
        const content = measure(readContent(plain, stated.size), ({ sha256, lines }) => {
            if (sha256 !== stated.sha256)
                throw new ChurchExportFormatError("PART_DAMAGED", `Part "${stated.name}" doesn't match its checksum`);
            if (entity !== null && lines !== manifest.counts[entity]) throw mismatch(`Part "${stated.name}" has ${lines} rows`);
        });
        // Not a plain `for await` over `content`: leaving it half read would end it, and the next part starts after it
        yield { name: stated.name, entity, content: { [Symbol.asyncIterator]: () => ({ next: () => content.next() }) } };
        while (!(await content.next()).done);
    }
    if (uncounted.size > 0) throw mismatch(`The file has no ${[...uncounted].join(", ")}`);
    if (await readFrameHeader(plain)) throw mismatch("The file holds more than its manifest lists");
}

/** The rows of an entity's part, as written. */
export async function* readRows(part: ExportPart): AsyncGenerator<Record<string, unknown>> {
    let rest = Buffer.alloc(0);
    for await (const chunk of part.content) {
        const bytes = Buffer.concat([rest, chunk]);
        let from = 0;
        for (let end = bytes.indexOf(10); end !== -1; end = bytes.indexOf(10, from)) {
            yield JSON.parse(bytes.toString("utf8", from, end)) as Record<string, unknown>;
            from = end + 1;
        }
        rest = bytes.subarray(from);
    }
}

export type OpenedChurchExport = {
    manifest: Manifest;
    /** Opens the same file again without its password */
    key: ExportKey;
    /**
     * The parts after the manifest, once, in order, brought to the reader's version. A part is read before asking for
     * the next (or passed over); the file is whole and genuine only once this ends without an error.
     */
    parts: () => AsyncIterable<ExportPart>;
    /** Gives up on the rest of the file */
    close: () => Promise<void>;
};

/**
 * Opens a Church export with its password (or the key an earlier opening gave), reading only as far as its manifest.
 * Refusals are `ChurchExportFormatError`s.
 */
export async function openChurchExport(
    stream: AsyncIterable<Uint8Array>,
    unlock: { password: string } | { key: ExportKey },
    { version = FORMAT_VERSION, upgrades = UPGRADES }: { version?: number; upgrades?: Record<number, UpgradeStep> } = {},
): Promise<OpenedChurchExport> {
    const file = new ByteReader(stream);
    try {
        const { check, prefix, digest, formatVersion, ...header } = await readHeader(file, version);
        const key = "key" in unlock ? unlock.key : await deriveKey(unlock.password, header.salt, header);
        if (!timingSafeEqual(keyCheck(key), check))
            throw new ChurchExportFormatError("WRONG_PASSWORD", "The password doesn't open this file");

        const plain = new ByteReader(decrypt(file, { secret: key.secret, prefix, headerDigest: digest }));
        const manifest = await readManifest(plain, formatVersion);
        return {
            manifest,
            key,
            parts: () => {
                let parts: AsyncIterable<ExportPart> = verifiedParts(plain, manifest);
                for (let from = formatVersion; from < version; from++) parts = upgrades[from](parts);
                return parts;
            },
            close: () => file.close(),
        };
    } catch (error) {
        await file.close();
        throw error;
    }
}
