// Leaves package.json with the Prisma CLI alone, for the migrate image (Dockerfile): `npm install` then drops the rest
// of package-lock.json and keeps the locked version of what remains.
import { readFileSync, writeFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const { name, version, devDependencies, overrides } = manifest;
// An override that points to a dependency of the project (`$eslint`) has nothing to point to here
const kept = Object.entries(overrides).filter(([, value]) => typeof value === "string");
writeFileSync(
    "package.json",
    JSON.stringify({ name, version, private: true, dependencies: { prisma: devDependencies.prisma }, overrides: Object.fromEntries(kept) }),
);
