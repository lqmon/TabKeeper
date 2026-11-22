// Writes fixtures/json/{valid,invalid}/<Def>.<name>.json from fixtures.ts so the Rust tests can read them.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { invalid, valid } from "./fixtures.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "json");
rmSync(root, { recursive: true, force: true });
for (const [kind, set] of [["valid", valid], ["invalid", invalid]] as const) {
  mkdirSync(join(root, kind), { recursive: true });
  for (const [name, value] of Object.entries(set)) {
    writeFileSync(join(root, kind, `${name}.json`), JSON.stringify(value, null, 2) + "\n");
  }
}
console.log(`wrote ${Object.keys(valid).length} valid and ${Object.keys(invalid).length} invalid fixtures`);
