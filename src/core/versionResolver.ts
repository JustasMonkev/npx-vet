import semver from "semver";
import type { Packument, ParsedPackageSpec } from "../types/reportSchema.ts";

export interface ResolvedVersions {
  latestVersion: string | null;
  selectedVersion: string;
  previousVersion: string | null;
}

export function resolveVersions(packument: Packument, spec: ParsedPackageSpec): ResolvedVersions {
  const distTags = packument["dist-tags"] ?? {};
  const versions = new Map<string, semver.SemVer>();
  for (const key of Object.keys(packument.versions ?? {})) {
    const version = semver.parse(key);
    if (version) versions.set(key, version);
  }
  const latestVersion = Object.hasOwn(distTags, "latest")
    ? validateResolvedVersion(packument.name, distTags.latest, versions, "dist-tag latest")
    : null;
  const selectedVersion = resolveSelectedVersion(spec, distTags, versions, latestVersion);
  const previousVersion = resolvePreviousVersion(packument, selectedVersion, versions);

  return {
    latestVersion,
    selectedVersion,
    previousVersion
  };
}

function resolveSelectedVersion(
  spec: ParsedPackageSpec,
  distTags: Record<string, string>,
  versions: Map<string, semver.SemVer>,
  latestVersion: string | null
): string {
  if (versions.size === 0) {
    throw new Error(`Package has no semver versions: ${spec.name}`);
  }

  if (spec.type === "version" && spec.fetchSpec) {
    return resolveExactVersion(spec, versions);
  }

  if (spec.type === "tag" && spec.fetchSpec) {
    if (!Object.hasOwn(distTags, spec.fetchSpec)) {
      throw new Error(`Package ${spec.name} has no dist-tag named ${spec.fetchSpec}`);
    }
    const tagged = distTags[spec.fetchSpec];
    return validateResolvedVersion(spec.name, tagged, versions, `dist-tag ${spec.fetchSpec}`);
  }

  if (spec.type === "range" && spec.fetchSpec) {
    const matching = semver.maxSatisfying([...versions.keys()], spec.fetchSpec, { includePrerelease: false });
    if (!matching) {
      throw new Error(`Package ${spec.name} has no version matching ${spec.fetchSpec}`);
    }
    return matching;
  }

  return latestVersion ?? semver.rsort([...versions.keys()])[0];
}

function resolveExactVersion(spec: ParsedPackageSpec, versions: Map<string, semver.SemVer>): string {
  if (spec.fetchSpec && versions.has(spec.fetchSpec)) {
    return spec.fetchSpec;
  }

  const normalizedVersion = spec.fetchSpec && canNormalizeExactVersion(spec.fetchSpec)
    ? semver.clean(spec.fetchSpec)
    : null;
  if (normalizedVersion && versions.has(normalizedVersion)) {
    return normalizedVersion;
  }

  throw new Error(`Package ${spec.name} has no version ${spec.fetchSpec}`);
}

function validateResolvedVersion(packageName: string, version: string, versions: Map<string, semver.SemVer>, source: string): string {
  if (versions.has(version)) {
    return version;
  }

  if (!semver.valid(version)) {
    throw new Error(`Package ${packageName} ${source} points to invalid semver version ${version}`);
  }

  throw new Error(`Package ${packageName} ${source} points to unavailable version ${version}`);
}

function canNormalizeExactVersion(version: string): boolean {
  return /^[v=]\d/.test(version) && !version.includes("+");
}

function resolvePreviousVersion(
  packument: Packument,
  selectedVersion: string,
  versions: Map<string, semver.SemVer>
): string | null {
  const selected = new semver.SemVer(selectedVersion);
  const selectedPublishTime = packument.time?.[selectedVersion];
  let selectedTimestamp: number | undefined;
  const eligible: [string, semver.SemVer][] = [];
  for (const entry of versions) {
    const [key, version] = entry;
    if (version.compare(selected) >= 0 || (!selected.prerelease.length && version.prerelease.length)) continue;

    const published = packument.time?.[key];
    if (selectedPublishTime && published) {
      const timestamp = Date.parse(published);
      selectedTimestamp ??= Date.parse(selectedPublishTime);
      if (!(timestamp < selectedTimestamp)) continue;
    }
    eligible.push(entry);
  }
  eligible.sort(([, a], [, b]) => semver.compareBuild(b, a));
  return eligible[0]?.[0] ?? null;
}
