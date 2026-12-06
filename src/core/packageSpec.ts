import npa from "npm-package-arg";
import type { ParsedPackageSpec } from "../types/reportSchema.ts";

export function parsePackageSpec(raw: string): ParsedPackageSpec {
  const { name, registry, type, fetchSpec, escapedName } = npa(raw);

  if (!name) {
    throw new Error(`Package spec must resolve to a package name: ${raw}`);
  }

  if (!registry || (type !== "range" && type !== "tag" && type !== "version")) {
    throw new Error(`Only npm registry package names, tags, versions, and ranges are supported: ${raw}`);
  }

  const barePackageRequest = type === "range" && fetchSpec === "*";

  return {
    raw,
    name,
    type: barePackageRequest ? "tag" : type,
    fetchSpec: barePackageRequest ? "latest" : typeof fetchSpec === "string" ? fetchSpec : null,
    escapedName: escapedName ?? name.replace("/", "%2f")
  };
}
