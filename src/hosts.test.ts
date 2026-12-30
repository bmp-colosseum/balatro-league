import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { DEFAULT_WEB_BASE_URL } from "./hosts.js";

const srcRoot = path.dirname(fileURLToPath(import.meta.url));

// The old production domain must not survive in non-test bot source. Hosts that
// legitimately stay on it are listed here, explicitly and exhaustively.
const OLD_DOMAIN = /[a-z0-9.-]*balatroleague\.com/gi;
const ALLOWED_OLD_HOSTS: ReadonlySet<string> = new Set(["dev.balatroleague.com"]);

function findOldHosts(text: string): string[] {
  return (text.match(OLD_DOMAIN) ?? []).filter((h) => !ALLOWED_OLD_HOSTS.has(h.toLowerCase()));
}

const SOURCE_EXT = /\.(ts|tsx|js|mjs|cjs)$/;
const TEST_FILE = /\.(test|spec)\.[a-z]+$/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== "node_modules") out.push(...sourceFiles(full));
    } else if (SOURCE_EXT.test(name) && !TEST_FILE.test(name)) {
      out.push(full);
    }
  }
  return out;
}

// The agreement with web/lib/hosts.ts is pinned in web/lib/hosts.test.ts (the bot
// package's tsconfig rootDir cannot import across into web/).
describe("bot League origin constant", () => {
  test("no trailing slash and no www variant", () => {
    expect(DEFAULT_WEB_BASE_URL.endsWith("/")).toBe(false);
    expect(DEFAULT_WEB_BASE_URL.startsWith("https://www.")).toBe(false);
  });
});

describe("old-host guard helper", () => {
  test.each([
    ["apex", "see https://balatroleague.com/x", ["balatroleague.com"]],
    ["www", "https://www.balatroleague.com", ["www.balatroleague.com"]],
    ["dev is allowlisted", "https://dev.balatroleague.com", []],
    ["new host is clean", "https://league.bmpcolosseum.com", []],
  ])("%s", (_name, text, expected) => {
    expect(findOldHosts(text)).toEqual(expected);
  });
});

describe("no leftover old-domain literals in non-test bot source", () => {
  const files = sourceFiles(srcRoot);

  test("the scan actually sees the source tree", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((f) => path.basename(f) === "hosts.ts")).toBe(true);
  });

  test("none found", () => {
    const hits = files.flatMap((f) =>
      findOldHosts(readFileSync(f, "utf8")).map((h) => `${path.relative(srcRoot, f)}: ${h}`),
    );
    expect(hits).toEqual([]);
  });
});
