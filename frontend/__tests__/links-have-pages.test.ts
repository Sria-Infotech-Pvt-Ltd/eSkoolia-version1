/** Every address written in the website must open a page. */
import { readdirSync, readFileSync, statSync } from "fs";
import { join, sep } from "path";

const root = join(__dirname, "..");
const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => {
  const path = join(dir, name);
  return statSync(join(root, path)).isDirectory() ? files(path) : [path];
});

it("has no link without a page", async () => {
  const app = files("app");
  const pages = app.filter((file) => file.endsWith(`${sep}page.tsx`))
    .map((file) => "/" + file.split(sep).slice(1, -1).filter((part) => !part.startsWith("(")).join("/"));
  const patterns = pages.map((page) => new RegExp(`^${page.replace(/\[[^\]]+\]/g, "[^/]+")}$`));
  const moved = readFileSync(join(root, "next.config.mjs"), "utf8");
  const missing = new Set<string>();
  for (const file of [...app, ...files("components"), ...files("lib"), ...files("hooks")]) {
    if (!/\.tsx?$/.test(file)) continue;
    for (const [, address] of readFileSync(join(root, file), "utf8").matchAll(/(?:href=\{?|href:\s*|path:\s*|push\(|replace\(|route:\s*|link:\s*)["'](\/[a-z][^"'?#]*)/g)) {
      const clean = address.replace(/\/$/, "");
      if (/^\/(api|media|brand|icons|images)\b/.test(clean) || moved.includes(`"${clean}"`) || patterns.some((page) => page.test(clean))) continue;
      missing.add(`${clean} in ${file}`);
    }
  }
  expect([...missing]).toEqual([]);
});
