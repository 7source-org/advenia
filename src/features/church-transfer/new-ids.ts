import { randomBytes } from "node:crypto";
import { IMPLICIT_POSITION_PREFIX } from "@/features/services/plan";

/** Ids in creation order: version 7 UUIDs that keep growing within one millisecond, where `uuid(7)` alone doesn't. */
function* ascendingIds(): Generator<string, never> {
    let last = 0n;
    for (;;) {
        // 48 bits of time and 12 of counter: past 4096 ids in a millisecond the counter runs into the next one
        const now = BigInt(Date.now()) << 12n;
        last = now > last ? now : last + 1n;
        const bytes = Buffer.concat([Buffer.alloc(8), randomBytes(8)]);
        bytes.writeBigUInt64BE(((last >> 12n) << 16n) | 0x7000n | (last & 0xfffn));
        bytes[8] = (bytes[8]! & 0x3f) | 0x80;
        yield bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
    }
}

/**
 * The new id of every row an import brings, by the id it had at the source. New on every import, so importing a file
 * twice never collides, and given in the file's order, so rows sorted by id stay in the order they had.
 */
export class NewIds {
    private readonly ids = ascendingIds();
    private readonly byEntity = new Map<string, Map<string, string>>();
    private readonly all = new Map<string, string>();

    /** The new id of an entity's own row, given the first time it is met. */
    of(entity: string, id: string): string {
        const known = this.get(entity, id);
        if (known) return known;
        const created = this.ids.next().value;
        if (!this.byEntity.has(entity)) this.byEntity.set(entity, new Map());
        this.byEntity.get(entity)!.set(id, created);
        this.all.set(id, created);
        return created;
    }

    /** The new id of a row already met; undefined when the file holds no such row. */
    get = (entity: string, id: string): string | undefined => this.byEntity.get(entity)?.get(id);

    /** The new id of what an audit entry names, whatever it is; the id as it was when it isn't in the file. */
    named = (id: string): string => this.all.get(id) ?? id;

    /**
     * The new id of a Position named outside the database's references, the implicit one of a Ministry included. One
     * that is gone since keeps being the same Position wherever it is named, under an id of its own.
     */
    position(id: string): string {
        if (!id.startsWith(IMPLICIT_POSITION_PREFIX)) return this.get("positions", id) ?? this.of("gonePositions", id);
        const ministryId = id.slice(IMPLICIT_POSITION_PREFIX.length);
        return `${IMPLICIT_POSITION_PREFIX}${this.get("ministries", ministryId) ?? this.of("gonePositions", ministryId)}`;
    }
}
