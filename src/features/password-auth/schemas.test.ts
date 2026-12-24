import { expect, it } from "vitest";
import { passwordChangeSchema } from "./schemas";

it("refuses the current password as the new one, and says so on the new one", () => {
    const schema = passwordChangeSchema(((key: string) => key) as Parameters<typeof passwordChangeSchema>[0]);
    const same = schema.safeParse({ currentPassword: "a-long-password", newPassword: "a-long-password" });

    expect(same.error?.issues).toMatchObject([{ path: ["newPassword"], message: "passwordReused" }]);
    expect(schema.safeParse({ currentPassword: "a-long-password", newPassword: "another-password" }).success).toBe(true);
});
