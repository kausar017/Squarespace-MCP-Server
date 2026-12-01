import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { ConnectionRegistry } from "../../connections/connection-registry.js";
import { ConnectionRegistryError } from "../../connections/connection-types.js";
import { BrowserOperationLock } from "../../browser/browser-operation-lock.js";
import { BrowserProfileOwnership } from "../../browser/browser-profile-ownership.js";
import { SharedBrowserRuntime } from "../../runtime/shared-browser-runtime.js";
import { JsonLegacyProfileBindingStore } from "./legacy-profile-binding-store.js";
import { SquarespaceConnectionAdapter } from "./squarespace-connection.adapter.js";
import { SquarespaceConnectionRuntimeManager } from "./squarespace-connection-runtime-manager.js";

function fakeRuntimeFactory(options?: { failShutdown?: boolean }) {
  const runtimes: SharedBrowserRuntime[] = [];
  let loginOpenCount = 0;
  const factory = (profileDirectory: string): SharedBrowserRuntime => {
    const runtime = new SharedBrowserRuntime({
      profileDirectory,
      simulateShutdownFailure: options?.failShutdown,
    });
    runtime.browserService.openLoginPage = async () => {
      loginOpenCount += 1;
    };
    runtime.browserService.getAuthenticationDiagnostics = async () => ({
      pageCount: 1,
      hostname: "login.squarespace.com",
      pathname: "/login",
      url: "https://login.squarespace.com/",
      title: "Sign in",
      loginFormVisible: true,
      dashboardEvidenceVisible: false,
      dashboardMarkerPresent: false,
      websiteCardCount: 0,
      authenticationState: "not_logged_in",
      authenticated: false,
    });
    runtime.browserService.close = async () => {};
    runtimes.push(runtime);
    return runtime;
  };
  return {
    factory,
    runtimes,
    get loginOpenCount() { return loginOpenCount; },
  };
}

function makeManager(
  root: string,
  legacyRuntime: SharedBrowserRuntime,
  runtimeFactory: (profileDirectory: string) => SharedBrowserRuntime,
) {
  return new SquarespaceConnectionRuntimeManager({
    legacyRuntime,
    legacyOperationLock: new BrowserOperationLock(),
    profileRoot: join(root, "connection-profiles"),
    cleanupTimeoutMs: 100,
    runtimeFactory,
  });
}

test("legacy adoption persists a stable ID and digest without copying profile data", async () => {
  const root = await mkdtemp(join(tmpdir(), "squarespace-legacy-binding-"));
  const profile = join(root, "existing-profile");
  const bindingPath = join(root, "squarespace-legacy-profile.json");
  const { factory } = fakeRuntimeFactory();
  const legacyRuntime = new SharedBrowserRuntime({ profileDirectory: profile });
  legacyRuntime.browserService.close = async () => {};
  const manager = makeManager(root, legacyRuntime, factory);
  const registry = ConnectionRegistry.inMemory();
  const adapter = new SquarespaceConnectionAdapter({
    runtimeManager: manager,
    legacyProfileDirectory: profile,
    bindingStore: new JsonLegacyProfileBindingStore(bindingPath),
  });

  try {
    await import("node:fs/promises").then(({ mkdir, writeFile }) =>
      mkdir(profile, { recursive: true }).then(() =>
        writeFile(join(profile, "sentinel.txt"), "preserve this data")
      )
    );
    const id = await adapter.adoptLegacyConnection(registry);
    assert.equal((await registry.get(id)).status, "needs_reconnect");
    const binding = JSON.parse(await readFile(bindingPath, "utf8"));
    assert.equal(binding.legacy.connectionId, id);
    assert.ok(!JSON.stringify(binding).includes(profile));
    assert.equal(await readFile(join(profile, "sentinel.txt"), "utf8"), "preserve this data");

    assert.equal(await adapter.adoptLegacyConnection(registry), id);
    assert.equal((await registry.list()).length, 1);
    await manager.closeAll();
  } finally {
    if (!legacyRuntime.isShutDown) await legacyRuntime.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});

test("legacy binding refuses a changed profile and ambiguous unbound Squarespace records", async () => {
  const root = await mkdtemp(join(tmpdir(), "squarespace-binding-mismatch-"));
  const profile = join(root, "legacy-profile");
  const otherProfile = join(root, "other-profile");
  const store = new JsonLegacyProfileBindingStore(join(root, "binding.json"));
  const runtime = new SharedBrowserRuntime({ profileDirectory: profile });
  runtime.browserService.close = async () => {};
  const manager = makeManager(root, runtime, fakeRuntimeFactory().factory);
  const registry = ConnectionRegistry.inMemory();
  const adapter = new SquarespaceConnectionAdapter({
    runtimeManager: manager,
    legacyProfileDirectory: profile,
    bindingStore: store,
  });

  try {
    await runtime.initialize();
    await adapter.adoptLegacyConnection(registry);
    const changed = new SquarespaceConnectionAdapter({
      runtimeManager: manager,
      legacyProfileDirectory: otherProfile,
      bindingStore: store,
    });
    await import("node:fs/promises").then(({ mkdir }) =>
      mkdir(otherProfile, { recursive: true })
    );
    await assert.rejects(
      changed.adoptLegacyConnection(registry),
      (error: unknown) =>
        error instanceof ConnectionRegistryError &&
        error.code === "CONNECTION_METADATA_INVALID",
    );
    await manager.closeAll();
  } finally {
    if (!runtime.isShutDown) await runtime.shutdown();
    await rm(root, { recursive: true, force: true });
  }

  const ambiguousRoot = await mkdtemp(join(tmpdir(), "squarespace-binding-ambiguous-"));
  const ambiguousProfile = join(ambiguousRoot, "profile");
  const ambiguousRuntime = new SharedBrowserRuntime({ profileDirectory: ambiguousProfile });
  ambiguousRuntime.browserService.close = async () => {};
  const ambiguousManager = makeManager(
    ambiguousRoot,
    ambiguousRuntime,
    fakeRuntimeFactory().factory,
  );
  const ambiguousRegistry = ConnectionRegistry.inMemory();
  await ambiguousRegistry.create("squarespace");
  const ambiguousAdapter = new SquarespaceConnectionAdapter({
    runtimeManager: ambiguousManager,
    legacyProfileDirectory: ambiguousProfile,
    bindingStore: new JsonLegacyProfileBindingStore(join(ambiguousRoot, "binding.json")),
  });
  try {
    await ambiguousRuntime.initialize();
    await assert.rejects(
      ambiguousAdapter.adoptLegacyConnection(ambiguousRegistry),
      (error: unknown) =>
        error instanceof ConnectionRegistryError &&
        error.code === "CONNECTION_AMBIGUOUS",
    );
    await ambiguousManager.closeAll();
  } finally {
    if (!ambiguousRuntime.isShutDown) await ambiguousRuntime.shutdown();
    await rm(ambiguousRoot, { recursive: true, force: true });
  }
});

test("new connection runtimes isolate profiles and operation locks", async () => {
  const root = await mkdtemp(join(tmpdir(), "squarespace-runtime-isolation-"));
  const legacyRuntime = new SharedBrowserRuntime({ profileDirectory: join(root, "legacy") });
  legacyRuntime.browserService.close = async () => {};
  const fake = fakeRuntimeFactory();
  const manager = makeManager(root, legacyRuntime, fake.factory);
  const firstId = randomUUID();
  const secondId = randomUUID();
  let releaseFirst!: () => void;
  let firstEntered!: () => void;
  let secondEntered!: () => void;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const firstStarted = new Promise<void>((resolve) => { firstEntered = resolve; });
  const secondStarted = new Promise<void>((resolve) => { secondEntered = resolve; });
  let activeFirst = 0;
  let maximumFirst = 0;

  try {
    await manager.startLogin(firstId);
    await manager.startLogin(secondId);
    assert.equal(fake.runtimes.length, 2);
    assert.notEqual(fake.runtimes[0]!.profileDirectory, fake.runtimes[1]!.profileDirectory);

    const contextA = { cms: "squarespace" as const, connectionId: firstId, epoch: randomUUID() };
    const contextB = { cms: "squarespace" as const, connectionId: secondId, epoch: randomUUID() };
    const runA = () => manager.withContext(contextA, async () => {}, async () => {
      activeFirst += 1;
      maximumFirst = Math.max(maximumFirst, activeFirst);
      firstEntered();
      await firstGate;
      activeFirst -= 1;
    });
    const first = runA();
    await firstStarted;
    const queued = runA();
    const otherConnection = manager.withContext(contextB, async () => {}, async () => {
      secondEntered();
    });
    await secondStarted;
    assert.equal(maximumFirst, 1);
    releaseFirst();
    await Promise.all([first, queued, otherConnection]);
    assert.equal(fake.loginOpenCount, 2);
    await manager.closeAll();
  } finally {
    if (!legacyRuntime.isShutDown) await legacyRuntime.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});

test("failed runtime cleanup retains its ownership marker and can be retried", async () => {
  const root = await mkdtemp(join(tmpdir(), "squarespace-runtime-cleanup-"));
  const legacyRuntime = new SharedBrowserRuntime({ profileDirectory: join(root, "legacy") });
  legacyRuntime.browserService.close = async () => {};
  const fake = fakeRuntimeFactory({ failShutdown: true });
  const manager = makeManager(root, legacyRuntime, fake.factory);

  try {
    const id = randomUUID();
    await manager.startLogin(id);
    const profileDirectory = fake.runtimes[0]!.profileDirectory;
    await assert.rejects(manager.closeAll());
    assert.equal(await BrowserProfileOwnership.hasMarker(profileDirectory), true);

    for (const runtime of fake.runtimes) {
      (runtime as unknown as {
        options: { simulateShutdownFailure?: boolean };
      }).options.simulateShutdownFailure = false;
    }
    await manager.closeAll();
    assert.equal(await BrowserProfileOwnership.hasMarker(profileDirectory), false);
  } finally {
    if (!legacyRuntime.isShutDown) await legacyRuntime.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});

test("legacy binding persistence serializes writers and refuses automatic rebinding", async () => {
  const root = await mkdtemp(join(tmpdir(), "squarespace-binding-store-"));
  const filePath = join(root, "legacy-binding.json");
  const store = new JsonLegacyProfileBindingStore(filePath);
  const firstBinding = {
    connectionId: randomUUID(),
    profileDigest: "a".repeat(64),
  };
  let writer: Awaited<ReturnType<JsonLegacyProfileBindingStore["openWriter"]>> | undefined;

  try {
    writer = await store.openWriter();
    await writer.save(firstBinding);
    await assert.rejects(
      store.openWriter(),
      (error: unknown) =>
        error instanceof ConnectionRegistryError &&
        error.code === "CONNECTION_WRITER_UNAVAILABLE",
    );
    assert.deepEqual(await writer.load(), firstBinding);
    const stored = await readFile(filePath, "utf8");
    assert.ok(!stored.includes(root));
    await assert.rejects(
      writer.save({ ...firstBinding, profileDigest: "b".repeat(64) }),
      (error: unknown) =>
        error instanceof ConnectionRegistryError &&
        error.code === "CONNECTION_PERSISTENCE_FAILED",
    );
    await writer.close();
    writer = undefined;

    const recovered = await store.openWriter();
    assert.deepEqual(await recovered.load(), firstBinding);
    await recovered.close();
  } finally {
    if (writer) await writer.close();
    await rm(root, { recursive: true, force: true });
  }
});
