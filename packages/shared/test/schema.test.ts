import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import schema from "../schema/protocol.schema.json";
import { invalid, valid } from "../fixtures/fixtures.ts";
import * as limits from "../src/limits.ts";

const ajv = new Ajv2020({ strict: true, allErrors: true });
ajv.addSchema(schema);
const validatorFor = (fixtureName: string) => {
  const def = fixtureName.split(".")[0]!;
  const v = ajv.getSchema(`tabkeeper://protocol/v1#/$defs/${def}`);
  if (!v) throw new Error(`no $def ${def}`);
  return v;
};

describe("protocol schema", () => {
  it.each(Object.entries(valid))("accepts valid fixture %s", (name, value) => {
    const v = validatorFor(name);
    expect(v(value), JSON.stringify(v.errors)).toBe(true);
  });

  it.each(Object.entries(invalid))("rejects invalid fixture %s", (name, value) => {
    expect(validatorFor(name)(value)).toBe(false);
  });

  it("limits in limits.ts match the schema", () => {
    const d = schema.$defs;
    expect(d.SnapshotPush.properties.tabs.maxItems).toBe(limits.MAX_TABS_PER_SNAPSHOT);
    expect(d.SnapshotPush.properties.windows.maxItems).toBe(limits.MAX_WINDOWS_PER_SNAPSHOT);
    expect(d.Url.maxLength).toBe(limits.MAX_URL_LENGTH);
    expect(d.Favicon.properties.dataUrl.maxLength).toBe(limits.MAX_FAVICON_DATA_URL_LENGTH);
  });

  it("JSON fixtures on disk match fixtures.ts (run fixtures:write if this fails)", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/json");
    for (const [kind, set] of [["valid", valid], ["invalid", invalid]] as const) {
      const files = readdirSync(join(root, kind)).sort();
      expect(files).toEqual(Object.keys(set).map((n) => `${n}.json`).sort());
      for (const [name, value] of Object.entries(set)) {
        const onDisk = JSON.parse(readFileSync(join(root, kind, `${name}.json`), "utf8"));
        expect(onDisk).toEqual(JSON.parse(JSON.stringify(value)));
      }
    }
  });
});
