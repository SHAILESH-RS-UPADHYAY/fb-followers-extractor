import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getPacingConfig, type FollowSelection, type PacingMode, type StartUrlEntry } from "@fb-extractor/core";
import { runExtraction, type RunnerOptions } from "./runner";

interface InputFileShape {
  startUrls?: StartUrlEntry[];
  followType?: FollowSelection;
  pacingMode?: PacingMode;
  resultsLimit?: number;
  chunkSize?: number;
  scrollDelayMinMs?: number;
  scrollDelayMaxMs?: number;
  restEveryRecords?: number;
  restDurationMs?: number;
  interTargetDelayMs?: number;
  maxIdleScrolls?: number;
  skipPrivacy?: boolean;
  authorizingAccount?: string;
  importMetaFiles?: string[];
  baselinePath?: string;
  coverageOut?: string;
}

function getArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

function getAllArgs(args: string[], flag: string): string[] {
  const values: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && args[i + 1]) {
      values.push(args[i + 1]!);
    }
  }
  return values;
}

function readUrlFileEntries(filePath: string): StartUrlEntry[] {
  const content = fs.readFileSync(filePath, "utf8");
  return content
    .split(/\r?\n|,/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((url) => ({ url }));
}

export function resolveRunnerOptionsFromArgs(
  args: string[],
  callerCwd: string,
  repoRoot: string
): RunnerOptions {
  const inputPath = getArg(args, "--input");
  let fileConfig: InputFileShape = {};

  if (inputPath) {
    const resolved = path.resolve(callerCwd, inputPath);
    fileConfig = JSON.parse(fs.readFileSync(resolved, "utf8")) as InputFileShape;
  }

  const cliUrls = getAllArgs(args, "--url").flatMap((item) =>
    item
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((url) => ({ url }))
  );

  const fileUrls = getAllArgs(args, "--url-file").flatMap((fileArg) =>
    readUrlFileEntries(path.resolve(callerCwd, fileArg))
  );

  const combinedUrls = [...cliUrls, ...fileUrls];
  const startUrls = combinedUrls.length > 0 ? combinedUrls : fileConfig.startUrls ?? [];

  const cliImportMeta = getAllArgs(args, "--import-meta").flatMap((item) =>
    item
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((p) => path.resolve(callerCwd, p))
  );
  const importMetaFiles =
    cliImportMeta.length > 0
      ? cliImportMeta
      : (fileConfig.importMetaFiles ?? []).map((p) => path.resolve(callerCwd, p));

  if (startUrls.length === 0 && importMetaFiles.length === 0) {
    throw new Error(
      "Usage: npm run extract -- [--url <fb-url-or-handle> | --url-file <targets.txt>] [--type followers|following|both] [--pacing gentle|standard] [--chunk-size 500] [--limit 0] [--skip-privacy] [--auth-account <label>] [--import-meta <file1,file2>] [--baseline <canonical.json>] [--coverage-out <dir-or-file>] [--headless] [--out dir]"
    );
  }

  const pacingArg = getArg(args, "--pacing");
  if (pacingArg && pacingArg !== "standard" && pacingArg !== "gentle") {
    throw new Error(`Invalid --pacing value "${pacingArg}". Expected "standard" or "gentle".`);
  }
  const pacingMode = (pacingArg as PacingMode | undefined) ?? fileConfig.pacingMode;
  const pacingDefaults = pacingMode ? getPacingConfig(pacingMode) : null;

  const followType = (getArg(args, "--type") as FollowSelection | undefined) ?? fileConfig.followType ?? "followers";
  const chunkSize = Number(getArg(args, "--chunk-size") ?? fileConfig.chunkSize ?? 500);
  const resultsLimit = Number(getArg(args, "--limit") ?? fileConfig.resultsLimit ?? 0);
  const headless = args.includes("--headless");
  const flatJson = args.includes("--flat");
  const merge = !args.includes("--no-merge");
  const skipPrivacy = args.includes("--skip-privacy") || Boolean(fileConfig.skipPrivacy);
  const authorizingAccount =
    getArg(args, "--auth-account") ?? fileConfig.authorizingAccount ?? "";
  const baselineArg = getArg(args, "--baseline") ?? fileConfig.baselinePath;
  const baselinePath = baselineArg ? path.resolve(callerCwd, baselineArg) : undefined;
  const coverageArg = getArg(args, "--coverage-out") ?? fileConfig.coverageOut;
  const coverageOut = coverageArg ? path.resolve(callerCwd, coverageArg) : undefined;
  const browserChannel = args.includes("--chrome") ? "chrome" : undefined;

  const outArg = getArg(args, "--out");
  const profileArg = getArg(args, "--profile");
  const outputDir = outArg
    ? path.resolve(callerCwd, outArg)
    : path.resolve(repoRoot, "storage/datasets", `run_${Date.now()}`);
  const userDataDir = profileArg
    ? path.resolve(callerCwd, profileArg)
    : path.resolve(repoRoot, "storage/browser-profile");

  return {
    startUrls,
    followType,
    resultsLimit,
    chunkSize,
    scrollDelayMinMs: fileConfig.scrollDelayMinMs ?? pacingDefaults?.scrollDelayMinMs ?? 1200,
    scrollDelayMaxMs: fileConfig.scrollDelayMaxMs ?? pacingDefaults?.scrollDelayMaxMs ?? 2500,
    maxIdleScrolls: fileConfig.maxIdleScrolls ?? (pacingMode === "gentle" ? 5 : 4),
    restEveryRecords: fileConfig.restEveryRecords ?? pacingDefaults?.restEveryRecords ?? 0,
    restDurationMs: fileConfig.restDurationMs ?? pacingDefaults?.restDurationMs ?? 0,
    interTargetDelayMs: fileConfig.interTargetDelayMs ?? pacingDefaults?.interTargetDelayMs ?? 0,
    headless,
    userDataDir,
    outputDir,
    merge,
    flatJson,
    allowLocalhost: args.includes("--allow-localhost"),
    nonInteractive: args.includes("--non-interactive"),
    browserChannel,
    skipPrivacy,
    authorizingAccount,
    importMetaFiles,
    baselinePath,
    coverageOut,
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const callerCwd = process.env.INIT_CWD ?? process.cwd();
  const repoRoot = path.resolve(import.meta.dirname, "../../..");

  let options: RunnerOptions;
  try {
    options = resolveRunnerOptionsFromArgs(args, callerCwd, repoRoot);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  console.log(`Starting zero-token extraction -> ${options.outputDir}`);
  const result = await runExtraction(options);
  console.log(JSON.stringify(result, null, 2));
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]!) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  void main();
}
