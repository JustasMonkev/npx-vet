import { execa } from "execa";
import type { PackageManifest } from "../types/reportSchema.ts";
import { unscopedPackageName } from "./packageName.ts";

export interface BuildNpmExecCommandOptions {
  packageName: string;
  selectedVersion: string;
  selectedManifest: PackageManifest;
  targetArgs: string[];
  registry?: string;
}

export function buildNpmExecCommand(options: BuildNpmExecCommandOptions): string[] {
  const binName = selectBinName(options.packageName, options.selectedManifest);
  const command = ["npm", "exec"];

  if (options.registry) {
    command.push("--registry", options.registry);
  }

  command.push(
    "--yes",
    "--package",
    `${options.packageName}@${options.selectedVersion}`
  );

  if (binName) {
    command.push("--", binName, ...options.targetArgs);
  }
  return command;
}

export async function runDelegatedCommand(command: string[]): Promise<number> {
  const [binary, ...args] = command;
  if (!binary) {
    throw new Error("Cannot execute an empty delegated command");
  }

  const result = await execa(binary, args, {
    stdio: "inherit",
    reject: false
  });
  return result.exitCode ?? 1;
}

function selectBinName(packageName: string, manifest: PackageManifest): string | null {
  const { bin } = manifest;
  if (!bin) {
    return null;
  }

  if (typeof bin === "string") {
    return unscopedPackageName(manifest.name);
  }

  const unscoped = unscopedPackageName(packageName);
  if (Object.hasOwn(bin, packageName) && bin[packageName]) {
    return packageName;
  }

  if (Object.hasOwn(bin, unscoped) && bin[unscoped]) {
    return unscoped;
  }

  const binNames = Object.keys(bin);
  return binNames.length === 1 ? binNames[0] : null;
}
