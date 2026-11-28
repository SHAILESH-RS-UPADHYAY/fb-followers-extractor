import fs from "node:fs";
import path from "node:path";
import { getPacingConfig, type FollowSelection, type PacingMode, type StartUrlEntry } from "@fb-extractor/core";
import { runExtraction } from "./runner";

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

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const callerCwd = process.env.INIT_CWD ?? process.cwd();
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

  const startUrls = cliUrls.length > 0 ? cliUrls : fileConfig.startUrls ?? [];
  if (startUrls.length === 0) {
    console.error(
      "Usage: npm run extract -- --url <facebook-url-or-username> [--type followers|following|both] [--pacing gentle|standard] [--chunk-size 500] [--limit 0] [--headless] [--out dir]"
    );
    process.exit(1);
  }

  const pacingArg = getArg(args, "--pacing");
  if (pacingArg && pacingArg !== "standard" && pacingArg !== "gentle") {
    console.error(`Invalid --pacing value "${pacingArg}". Expected "standard" or "gentle".`);
    process.exit(1);
  }
  const pacingMode = (pacingArg as PacingMode | undefined) ?? fileConfig.pacingMode;
  const pacingDefaults = pacingMode ? getPacingConfig(pacingMode) : null;

  const followType = (getArg(args, "--type") as FollowSelection | undefined) ?? fileConfig.followType ?? "followers";
  const chunkSize = Number(getArg(args, "--chunk-size") ?? fileConfig.chunkSize ?? 500);
  const resultsLimit = Number(getArg(args, "--limit") ?? fileConfig.resultsLimit ?? 0);
  const headless = args.includes("--headless");
  const flatJson = args.includes("--flat");
  const merge = !args.includes("--no-merge");
  const browserChannel = args.includes("--chrome") ? "chrome" : undefined;

  const repoRoot = path.resolve(import.meta.dirname, "../../..");
  const outArg = getArg(args, "--out");
  const profileArg = getArg(args, "--profile");
  const outputDir = outArg
    ? path.resolve(callerCwd, outArg)
    : path.resolve(repoRoot, "storage/datasets", `run_${Date.now()}`);
  const userDataDir = profileArg
    ? path.resolve(callerCwd, profileArg)
    : path.resolve(repoRoot, "storage/browser-profile");

  console.log(`Starting zero-token extraction -> ${outputDir}`);
  const result = await runExtraction({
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
  });

  console.log(JSON.stringify(result, null, 2));
}

void main();
