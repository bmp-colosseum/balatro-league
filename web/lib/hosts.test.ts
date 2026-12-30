import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { DEFAULT_WEB_BASE_URL } from "../../src/hosts";
import { LEAGUE_HOST, LEAGUE_ORIGIN, TOUR_HOST, TOUR_ORIGIN } from "./hosts";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The old production domain must not survive in non-test web source. Hosts that
// legitimately stay on it are listed here, explicitly and exhaustively.
const OLD_DOMAIN = /[a-z0-9.-]*balatroleague\.com/gi;
const ALLOWED_OLD_HOSTS: ReadonlySet<string> = new Set(["dev.balatroleague.com"]);

function findOldHosts(text: string): string[] {
  return (text.match(OLD_DOMAIN) ?? []).filter((h) => !ALLOWED_OLD_HOSTS.has(h.toLowerCase()));
}

const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "e2e", "public", "generated", "test-results"]);
const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const TEST_FILE = /\.(test|spec)\.[a-z]+$/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(name)) out.push(...sourceFiles(full));
    } else if (SOURCE_EXT.test(name) && !TEST_FILE.test(name)) {
      out.push(full);
    }
  }
  return out;
}

describe("web hosts module", () => {
  test("canonical League host has no www variant and the origins are https", () => {
    expect(LEAGUE_HOST).toBe("league.bmpcolosseum.com");
    expect(TOUR_HOST).toBe("teamtour.bmpcolosseum.com");
    expect(LEAGUE_ORIGIN).toBe("https://league.bmpcolosseum.com");
    expect(TOUR_ORIGIN).toBe("https://teamtour.bmpcolosseum.com");
    expect(LEAGUE_HOST.startsWith("www.")).toBe(false);
  });

  test("the bot's WEB_BASE_URL default agrees with LEAGUE_ORIGIN", () => {
    expect(DEFAULT_WEB_BASE_URL).toBe(LEAGUE_ORIGIN);
  });
});

describe("old-host guard helper", () => {
  test.each([
    ["apex", "see https://balatroleague.com/x", ["balatroleague.com"]],
    ["www", "https://www.balatroleague.com", ["www.balatroleague.com"]],
    ["tour", "https://tour.balatroleague.com/", ["tour.balatroleague.com"]],
    ["dev is allowlisted", "https://dev.balatroleague.com", []],
    ["new host is clean", "https://league.bmpcolosseum.com", []],
  ])("%s", (_name, text, expected) => {
    expect(findOldHosts(text)).toEqual(expected);
  });
});

describe("no leftover old-domain literals in non-test web source", () => {
  const files = sourceFiles(webRoot);

  test("the scan actually sees the source tree", () => {
    expect(files.length).toBeGreaterThan(50);
    expect(files.some((f) => f.endsWith(path.join("lib", "hosts.ts")))).toBe(true);
  });

  test("none found", () => {
    const hits = files.flatMap((f) =>
      findOldHosts(readFileSync(f, "utf8")).map((h) => `${path.relative(webRoot, f)}: ${h}`),
    );
    expect(hits).toEqual([]);
  });
});
