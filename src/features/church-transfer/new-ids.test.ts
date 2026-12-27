import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NewIds } from "./new-ids";
import { IMPLICIT_POSITION_PREFIX } from "@/features/services/plan";

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("NewIds properties", () => {
    it("generates strictly ascending valid UUIDv7 values even across the 12-bit counter rollover", () => {
        const ids = new NewIds();
        const generated: string[] = [];
        for (let i = 0; i < 4500; i++) {
            generated.push(ids.of("rows", `src-${i}`));
        }
        for (const id of generated) {
            expect(id).toMatch(UUID_V7_PATTERN);
        }
        for (let i = 1; i < generated.length; i++) {
            expect(generated[i]! > generated[i - 1]!).toBe(true);
        }
    });

    it("is idempotent per (entity, id), collision-free across distinct ids, and preserves implicit position prefixes", () => {
        const idArb = fc.string({ minLength: 1, maxLength: 32 }).filter((s) => !s.startsWith(IMPLICIT_POSITION_PREFIX));

        fc.assert(
            fc.property(
                fc.uniqueArray(idArb, { minLength: 1, maxLength: 20 }),
                fc.uniqueArray(idArb, { minLength: 1, maxLength: 20 }),
                (ministryIds, positionIds) => {
                    const ids = new NewIds();
                    const mappedMinistries = ministryIds.map((id) => ids.of("ministries", id));
                    const mappedPositions = positionIds.map((id) => ids.of("positions", id));

                    // Idempotent on repeated lookups and exposed via get/named
                    for (let i = 0; i < ministryIds.length; i++) {
                        expect(ids.of("ministries", ministryIds[i]!)).toBe(mappedMinistries[i]);
                        expect(ids.get("ministries", ministryIds[i]!)).toBe(mappedMinistries[i]);
                        expect(ids.named(ministryIds[i]!)).toBe(mappedMinistries[i]);
                        expect(ids.position(`${IMPLICIT_POSITION_PREFIX}${ministryIds[i]!}`)).toBe(
                            `${IMPLICIT_POSITION_PREFIX}${mappedMinistries[i]!}`,
                        );
                    }

                    // Distinct inputs never collide
                    const allMapped = [...mappedMinistries, ...mappedPositions];
                    expect(new Set(allMapped).size).toBe(allMapped.length);

                    // Strictly ascending in creation order
                    for (let i = 1; i < allMapped.length; i++) {
                        expect(allMapped[i]! > allMapped[i - 1]!).toBe(true);
                    }
                },
            ),
            { numRuns: 50 },
        );
    });
});
