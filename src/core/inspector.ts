import { analyzeDiff, binNames, lifecycleScriptNames } from "./diffAnalyzer.ts";
import { buildNpmExecCommand } from "./executor.ts";
import { parsePackageSpec } from "./packageSpec.ts";
import { fetchRegistryEvidence, getManifest } from "./registryClient.ts";
import { evaluateRisk } from "./riskEngine.ts";
import { findTyposquatCandidate } from "./typosquat.ts";
import { packageReportSchema, type PackageManifest, type PackageReport } from "../types/reportSchema.ts";
import { resolveVersions } from "./versionResolver.ts";

export interface InspectOptions {
  registry?: string;
  executionRequested?: boolean;
  targetArgs?: string[];
}

export async function inspectPackage(rawSpec: string, options: InspectOptions = {}): Promise<PackageReport> {
  const parsed = parsePackageSpec(rawSpec);
  const { packument, registry, fetchedAt, downloadsLastWeek } = await fetchRegistryEvidence(parsed, {
    registry: options.registry
  });
  const targetArgs = options.targetArgs ?? [];
  const { selectedVersion, latestVersion, previousVersion } = resolveVersions(packument, parsed);
  const selectedManifest = getManifest(packument, selectedVersion);
  const previousManifest = previousVersion ? getManifest(packument, previousVersion) : null;
  const selectedDist = selectedManifest.dist;
  const previousDist = previousManifest?.dist;
  const diff = await analyzeDiff({
    packageName: parsed.name,
    previousVersion,
    selectedVersion,
    previousManifest,
    selectedManifest,
    registry
  });

  const repository = stringifyRepository(selectedManifest.repository);
  const time = packument.time ?? {};
  const publishTime = time[selectedVersion] ?? "";
  const previousPublishTime = previousVersion ? time[previousVersion] ?? null : null;
  const signature = selectedDist?.signatures?.[0] ?? null;
  const signaturePresent = Boolean(signature);
  const delegatedCommand = buildNpmExecCommand({
    packageName: parsed.name,
    selectedVersion,
    selectedManifest,
    targetArgs,
    registry
  });
  const risk = evaluateRisk({
    packageName: parsed.name,
    typosquat: findTyposquatCandidate(parsed.name),
    selectedManifest,
    previousManifest,
    diff,
    downloadsLastWeek,
    publishTime,
    previousPublishTime,
    repository,
    signaturePresent
  });

  const report: PackageReport = {
    schemaVersion: 1,
    package: {
      name: parsed.name,
      requested: rawSpec,
      selectedVersion,
      latestVersion,
      previousVersion,
      distTags: packument["dist-tags"] ?? {}
    },
    registry: {
      source: registry,
      fetchedAt
    },
    metadata: {
      description: selectedManifest.description ?? packument.description ?? "",
      homepage: selectedManifest.homepage ?? "",
      repository,
      license: selectedManifest.license ?? "",
      deprecated: Boolean(selectedManifest.deprecated),
      maintainers: (selectedManifest.maintainers ?? packument.maintainers ?? [])
        .map(normalizePerson)
        .filter((person): person is string => Boolean(person)),
      publisher: normalizePerson(selectedManifest._npmUser ?? null),
      publishTime,
      previousPublishTime,
      downloadsLastWeek
    },
    artifact: {
      integrity: selectedDist?.integrity ?? "",
      tarball: selectedDist?.tarball ?? "",
      fileCount: selectedDist?.fileCount ?? null,
      unpackedSize: selectedDist?.unpackedSize ?? null,
      previousFileCount: previousDist?.fileCount ?? null,
      previousUnpackedSize: previousDist?.unpackedSize ?? null,
      bins: binNames(selectedManifest),
      lifecycleScripts: lifecycleScriptNames(selectedManifest),
      signature: {
        present: signaturePresent,
        keyId: signature?.keyid ?? null
      },
      provenance: {
        status: "unknown",
        summary: null
      }
    },
    diff,
    execution: {
      requested: options.executionRequested ?? false,
      allowed: false,
      delegatedCommand
    },
    risk
  };

  return packageReportSchema.parse(report);
}

function stringifyRepository(repository: PackageManifest["repository"]): string {
  return typeof repository === "string" ? repository : repository?.url ?? "";
}

function normalizePerson(person: PackageManifest["_npmUser"] | null): string | null {
  if (!person) {
    return null;
  }

  if (typeof person === "string") {
    return person;
  }

  if (person.name && person.email) {
    return `${person.name} <${person.email}>`;
  }

  return person.name ?? person.email ?? null;
}
