import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("npm install lifecycle", () => {
  it("defines install script invoking build-native.mjs", () => {
    let raw = readFileSync(resolve(process.cwd(), "package.json"), "utf8");
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    const pkg = JSON.parse(raw);
    assert.equal(pkg.scripts.install, "node scripts/build-native.mjs");
  });

  it("defines build:native script invoking build-native.mjs", () => {
    let raw = readFileSync(resolve(process.cwd(), "package.json"), "utf8");
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    const pkg = JSON.parse(raw);
    assert.equal(pkg.scripts["build:native"], "node scripts/build-native.mjs");
  });

  it("install and build:native use the same wrapper", () => {
    let raw = readFileSync(resolve(process.cwd(), "package.json"), "utf8");
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    const pkg = JSON.parse(raw);
    assert.equal(pkg.scripts.install, pkg.scripts["build:native"]);
  });
});
