import { execa } from "execa";
import type { DependencyChange, DiffSummary, PackageManifest } from "../types/reportSchema.ts";
import { unscopedPackageName } from "./packageName.ts";

const LIFECYCLE_SCRIPT_NAMES = new Set([
  "preinstall",
  "install",
  "postinstall",
  "prepublish",
  "prepack",
  "prepare",
  "postpack",
  "preprepare",
  "postprepare"
]);

const NATIVE_OR_BINARY_EXTENSIONS = [".node", ".dll", ".dylib", ".so", ".exe", ".wasm", ".jar", ".bin"];

export interface DiffInput {
  packageName: string;
  previousVersion: string | null;
  selectedVersion: string;
  previousManifest: PackageManifest | null;
  selectedManifest: PackageManifest;
  registry?: string;
}

export async function analyzeDiff(input: DiffInput): Promise<DiffSummary> {
  const { packageName, previousVersion, selectedVersion, previousManifest, selectedManifest, registry } = input;
  const summary: DiffSummary = {
    comparedFrom: previousVersion && previousManifest ? previousVersion : null,
    comparedTo: selectedVersion,
    filesAdded: [],
    filesRemoved: [],
    filesChanged: [],
    binaryFiles: [],
    ...compareManifests(previousManifest, selectedManifest),
    unavailableReason: null
  };

  if (!summary.comparedFrom) {
    summary.unavailableReason = "No previous version exists for comparison";
    return summary;
  }

  try {
    const args = [
      "diff",
      `--diff=${packageName}@${summary.comparedFrom}`,
      `--diff=${packageName}@${selectedVersion}`
    ];

    if (registry) {
      args.push("--registry", registry);
    }

    const result = await execa("npm", args, {
      reject: false,
      timeout: 120_000
    });

    if (result.exitCode === 0) {
      Object.assign(summary, parseNpmDiffOutput(result.stdout));
    } else {
      summary.unavailableReason = result.stderr || result.stdout || "npm diff failed";
    }
  } catch (error) {
    summary.unavailableReason = error instanceof Error ? error.message : String(error);
  }
  return summary;
}

export function hasNativeOrBinaryFile(diff: DiffSummary): boolean {
  if ((diff.binaryFiles ?? []).length > 0) {
    return true;
  }

  return [...diff.filesAdded, ...diff.filesChanged].some((file) => {
    const lowerCaseFile = file.toLowerCase();
    return NATIVE_OR_BINARY_EXTENSIONS.some((extension) => lowerCaseFile.endsWith(extension));
  });
}

function parseNpmDiffOutput(output: string) {
  const filesAdded = new Set<string>();
  const filesRemoved = new Set<string>();
  const filesChanged = new Set<string>();
  const binaryFiles = new Set<string>();
  let currentPath = "";
  let currentGroup = filesChanged;

  for (const line of output.split("\n")) {
    const path = parseDiffGitLine(line);
    if (path !== null) {
      if (currentPath) {
        currentGroup.add(currentPath);
      }
      currentPath = path;
      currentGroup = filesChanged;
      continue;
    }

    const binaryPath = parseBinaryFilesLine(line);
    if (binaryPath) {
      binaryFiles.add(binaryPath);
    } else if (line.startsWith("new file mode")) {
      currentGroup = filesAdded;
    } else if (line.startsWith("deleted file mode")) {
      currentGroup = filesRemoved;
    }
  }

  if (currentPath) {
    currentGroup.add(currentPath);
  }

  return {
    filesAdded: [...filesAdded].sort(),
    filesRemoved: [...filesRemoved].sort(),
    filesChanged: [...filesChanged].sort(),
    binaryFiles: [...binaryFiles].sort()
  };
}

function parseDiffGitLine(line: string): string | null {
  const unquoted = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
  if (unquoted) {
    return unquoted[2];
  }

  const quoted = /^diff --git ("(?:\\.|[^"])+") ("(?:\\.|[^"])+")$/.exec(line);
  return quoted ? parseDiffPath(quoted[2]) : null;
}

function parseBinaryFilesLine(line: string): string | null {
  const match = /^Binary files (.+) and (.+) differ$/.exec(line);
  if (!match) {
    return null;
  }

  const after = parseDiffPath(match[2]);
  return after === "/dev/null" ? parseDiffPath(match[1]) : after;
}

function parseDiffPath(value: string): string {
  const path = value.startsWith("\"") ? decodeGitPath(value) : value;
  return path.replace(/^[ab]\//, "");
}

function decodeGitPath(value: string): string {
  try {
    return JSON.parse(value) as string;
  } catch {
    return value.replace(/^"|"$/g, "").replaceAll("\\\"", "\"").replaceAll("\\\\", "\\");
  }
}

function compareManifests(previousManifest: PackageManifest | null, selectedManifest: PackageManifest) {
  const previousBins = new Set(binNames(previousManifest));
  const previousScripts = previousManifest?.scripts ?? {};
  const selectedScripts = selectedManifest.scripts ?? {};

  return {
    newBins: binNames(selectedManifest).filter((bin) => !previousBins.has(bin)),
    newLifecycleScripts: Object.keys(selectedScripts).filter((name) =>
      LIFECYCLE_SCRIPT_NAMES.has(name) && previousScripts[name] !== selectedScripts[name]),
    dependencyChanges: compareDependencies(previousManifest, selectedManifest)
  };
}

function compareDependencies(
  previousManifest: PackageManifest | null,
  selectedManifest: PackageManifest
): DependencyChange[] {
  const previous = collectDependencies(previousManifest);
  const selected = collectDependencies(selectedManifest);
  const names = new Set([...Object.keys(previous), ...Object.keys(selected)]);
  const changes: DependencyChange[] = [];

  for (const name of [...names].sort()) {
    const previousRange = Object.hasOwn(previous, name) ? previous[name] ?? null : null;
    const selectedRange = Object.hasOwn(selected, name) ? selected[name] ?? null : null;
    if (previousRange === selectedRange) {
      continue;
    }

    changes.push({
      name,
      previous: previousRange,
      selected: selectedRange,
      type: previousRange === null ? "added" : selectedRange === null ? "removed" : "changed"
    });
  }

  return changes;
}

function collectDependencies(manifest: PackageManifest | null): Record<string, string> {
  return {
    ...manifest?.dependencies,
    ...manifest?.optionalDependencies,
    ...manifest?.peerDependencies
  };
}

export function binNames(manifest: PackageManifest | null): string[] {
  if (!manifest?.bin) {
    return [];
  }

  if (typeof manifest.bin === "string") {
    return [unscopedPackageName(manifest.name)];
  }

  return Object.keys(manifest.bin).sort();
}

export function lifecycleScriptNames(manifest: PackageManifest): string[] {
  return Object.keys(manifest.scripts ?? {})
    .filter((scriptName) => LIFECYCLE_SCRIPT_NAMES.has(scriptName))
    .sort();
}
