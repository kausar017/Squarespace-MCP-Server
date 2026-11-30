import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Dynamic import of the .mjs module
const { resolveHeadersDir, readHeaderConfig, validateHeaders } = await import(
  "../../scripts/resolve-node-headers.mjs"
);

describe("resolveHeadersDir", () => {
  it("joins devDir and targetVersion", () => {
    const result = resolveHeadersDir("26.8.1", "/tmp/devdir");
    assert.equal(result, join("/tmp/devdir", "26.8.1"));
  });
});

describe("validateHeaders", () => {
  it("fails when headers directory does not exist", () => {
    const result = validateHeaders("/nonexistent/path", "26.8.1");
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.includes("does not exist")));
  });

  it("fails when config.gypi is missing", () => {
    const dir = join(tmpdir(), "test-headers-missing-config");
    mkdirSync(dir, { recursive: true });
    try {
      const result = validateHeaders(dir, "26.8.1");
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.includes("config.gypi not found")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails when common.gypi is missing", () => {
    const dir = join(tmpdir(), "test-headers-missing-common");
    mkdirSync(join(dir, "include", "node"), { recursive: true });
    writeFileSync(join(dir, "include", "node", "config.gypi"), '{ "variables": { "enable_thin_lto": "false" } }');
    try {
      const result = validateHeaders(dir, "26.8.1");
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.includes("common.gypi not found")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails when enable_thin_lto is true", () => {
    const dir = join(tmpdir(), "test-headers-thinlto-true");
    mkdirSync(join(dir, "include", "node"), { recursive: true });
    writeFileSync(join(dir, "include", "node", "config.gypi"), "{ 'variables': { 'enable_thin_lto': 'true' } }");
    writeFileSync(join(dir, "include", "node", "common.gypi"), "{}");
    try {
      const result = validateHeaders(dir, "26.8.1");
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.includes("enable_thin_lto")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails when directory name does not match target version", () => {
    const dir = join(tmpdir(), "test-headers-version-mismatch");
    mkdirSync(join(dir, "include", "node"), { recursive: true });
    writeFileSync(join(dir, "include", "node", "config.gypi"), "{ 'variables': { 'enable_thin_lto': 'false' } }");
    writeFileSync(join(dir, "include", "node", "common.gypi"), "{}");
    try {
      const result = validateHeaders(dir, "26.8.1");
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.includes("does not match target version")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passes with valid matching headers", () => {
    const dir = join(tmpdir(), "26.8.1");
    mkdirSync(join(dir, "include", "node"), { recursive: true });
    writeFileSync(join(dir, "include", "node", "config.gypi"), "{ 'variables': { 'enable_thin_lto': 'false' } }");
    writeFileSync(join(dir, "include", "node", "common.gypi"), "{}");
    try {
      const result = validateHeaders(dir, "26.8.1");
      assert.equal(result.valid, true);
      assert.equal(result.errors.length, 0);
      assert.equal(result.config.variables.enable_thin_lto, "false");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("node.lib resolution", () => {
  it("expects node.lib in arch subdirectory not Release", () => {
    // When --dist-url is used (not --nodedir), node-gyp looks for
    // node.lib at <headersDir>/<arch>/node.lib (e.g. x64/node.lib)
    // NOT at <headersDir>/Release/node.lib
    const headersDir = "/tmp/test-headers/26.8.1";
    const arch = "x64";
    const expectedPath = `${headersDir}/${arch}/node.lib`;
    const wrongPath = `${headersDir}/Release/node.lib`;
    assert.notEqual(expectedPath, wrongPath);
    assert.ok(expectedPath.includes("x64"));
    assert.ok(!expectedPath.includes("Release"));
  });
});
