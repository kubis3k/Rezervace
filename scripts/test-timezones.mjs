import { spawnSync } from "node:child_process";

const timezones = ["UTC", "Europe/Prague", "America/New_York"];
const pnpmEntry = process.env.npm_execpath;

if (!pnpmEntry) {
  throw new Error("pnpm must invoke the timezone test script.");
}

for (const timezone of timezones) {
  console.info(`\nRunning availability tests with TZ=${timezone}`);

  const result = spawnSync(
    process.execPath,
    [pnpmEntry, "vitest", "run", "src/lib/availability/compute.test.ts"],
    {
      env: {
        ...process.env,
        TZ: timezone,
      },
      stdio: "inherit",
    },
  );

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
