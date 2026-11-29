import { z } from "zod";
import { SOCIAL_PROVIDERS } from "@/lib/auth/constants";

// Contract of the instance feature: which Instance a client is talking to (ADR 0006). Public: one store app connects
// to any Instance by its address and reads this before signing in.

/** The API versions an Instance serves; a client warns when the one it needs is missing. */
export const API_VERSIONS = ["v1"] as const;

export const instanceSchema = z
    .object({
        name: z.string().meta({ description: "The Instance's name, as its operator set it", example: "Advenia" }),
        logoUrl: z.url().meta({ description: "Absolute URL of the Advenia logo (SVG), served by the Instance" }),
        version: z.string().meta({ description: "Advenia version the Instance runs (semver)", example: "0.1.0" }),
        apiVersions: z.array(z.enum(API_VERSIONS)).meta({ description: "API versions served, as in `/api/<version>`" }),
        signIn: z
            .object({
                emailAndPassword: z.boolean().meta({ description: "Signing in with e-mail and password" }),
                signUp: z.boolean().meta({ description: "Anyone may create a login; false = only through an Invitation" }),
                socialProviders: z.array(z.enum(SOCIAL_PROVIDERS)).meta({ description: "Social sign-in providers configured" }),
            })
            .meta({ description: "The sign-in methods enabled" }),
    })
    .meta({ id: "Instance" });

export type Instance = z.infer<typeof instanceSchema>;
