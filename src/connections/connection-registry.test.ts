import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  ConnectionRegistry,
  ConnectionSelection,
} from "./connection-registry.js";
import { JsonFileConnectionMetadataStore } from "./connection-metadata-store.js";
import {
  ConnectionRegistryError,
  type CmsConnectionAdapter,
  type ConnectionId,
  type ConnectionValidationStatus,
} from "./connection-types.js";

class TestConnectionAdapter implements CmsConnectionAdapter {
  readonly cms = "squarespace" as const;
  readonly sessionSecret = "test-cookie-secret";
  readonly profilePath = "C:\\private\\browser-profile";
  readonly states = new Map<ConnectionId, ConnectionValidationStatus>();
  failStart = false;
  failValidation = false;
  failCancel = false;
  failDisconnect = false;
  cancelCalls = 0;
  disconnectCalls = 0;

  async startLogin(connectionId: ConnectionId): Promise<void> {
    if (this.failStart) throw new Error(this.sessionSecret);
    this.states.set(connectionId, "pending");
  }

  async validate(connectionId: ConnectionId) {
    if (this.failValidation) throw new Error(this.sessionSecret);
    return {
      status: this.states.get(connectionId) ?? "pending",
      principalVerification: "unavailable" as const,
    };
  }

  async cancelLogin(connectionId: ConnectionId): Promise<void> {
    this.cancelCalls += 1;
    if (this.failCancel) throw new Error(this.profilePath);
    this.states.set(connectionId, "disconnected");
  }

  async disconnect(connectionId: ConnectionId): Promise<void> {
    this.disconnectCalls += 1;
    if (this.failDisconnect) throw new Error(this.profilePath);
    this.states.set(connectionId, "disconnected");
  }
}

function isRegistryError(code: ConnectionRegistryError["code"]) {
  return (error: unknown): boolean =>
    error instanceof ConnectionRegistryError && error.code === code;
}

async function connectAndValidate(
  registry: ConnectionRegistry,
  adapter: TestConnectionAdapter,
  connectionId: ConnectionId,
) {
  const connecting = await registry.startConnect(connectionId);
  assert.equal(connecting.status, "connecting");
  adapter.states.set(connectionId, "connected");
  return registry.validate(connectionId);
}

test("manual login stays connecting until explicit validation and supports reconnect", async () => {
  const adapter = new TestConnectionAdapter();
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const selection = new ConnectionSelection(registry);
  const created = await registry.create("squarespace");

  assert.equal(created.status, "created");
  await assert.rejects(selection.resolve(), isRegistryError("CONNECTION_REQUIRED"));
  await assert.rejects(selection.select(created.id), isRegistryError("CONNECTION_REQUIRED"));
  await assert.rejects(registry.validate(created.id), isRegistryError("CONNECTION_REQUIRED"));

  assert.equal((await registry.startConnect(created.id)).status, "connecting");
  assert.equal((await registry.validate(created.id)).status, "connecting");
  await assert.rejects(selection.select(created.id), isRegistryError("CONNECTION_CONNECTING"));

  adapter.states.set(created.id, "connected");
  const connected = await registry.validate(created.id);
  assert.equal(connected.status, "connected");
  assert.ok(connected.lastValidatedAt);
  assert.equal((await selection.select(created.id)).id, created.id);
  const firstContext = await selection.capture();

  adapter.states.set(created.id, "expired");
  assert.equal((await registry.validate(created.id)).status, "expired");
  await assert.rejects(selection.resolve(), isRegistryError("CONNECTION_EXPIRED"));

  await connectAndValidate(registry, adapter, created.id);
  const secondContext = await registry.getContext(created.id);
  assert.notEqual(firstContext.epoch, secondContext.epoch);
  await assert.rejects(selection.capture(), isRegistryError("CONNECTION_CONTEXT_STALE"));

  assert.equal((await registry.disconnect(created.id)).status, "disconnected");
  await assert.rejects(registry.getContext(created.id), isRegistryError("CONNECTION_DISCONNECTED"));
});

test("selection rejects missing, stale, and ambiguous contexts without fallback", async () => {
  const adapter = new TestConnectionAdapter();
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const first = await registry.create("squarespace");
  const second = await registry.create("squarespace");
  await connectAndValidate(registry, adapter, first.id);
  await connectAndValidate(registry, adapter, second.id);

  const selection = new ConnectionSelection(registry);
  await assert.rejects(selection.resolve(), isRegistryError("CONNECTION_AMBIGUOUS"));
  await assert.rejects(
    selection.resolve("missing-connection"),
    isRegistryError("CONNECTION_NOT_FOUND"),
  );
  await selection.select(first.id);

  adapter.states.set(first.id, "expired");
  await registry.validate(first.id);
  await assert.rejects(selection.resolve(), isRegistryError("CONNECTION_EXPIRED"));
  assert.equal((await registry.resolveUniqueConnected()).id, second.id);

  await selection.select(second.id);
  assert.equal((await selection.resolve()).id, second.id);
  selection.clear();
  assert.equal(selection.selectedId, undefined);
});

test("legacy single-connection resolution pins an epoch and never silently switches accounts", async () => {
  const adapter = new TestConnectionAdapter();
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const first = await registry.create("squarespace");
  const second = await registry.create("squarespace");
  await connectAndValidate(registry, adapter, first.id);

  const selection = new ConnectionSelection(registry);
  assert.equal((await selection.resolve()).id, first.id);
  const selectedEpoch = (await selection.capture()).epoch;

  adapter.states.set(first.id, "expired");
  await registry.validate(first.id);
  await connectAndValidate(registry, adapter, second.id);
  await assert.rejects(selection.resolve(), isRegistryError("CONNECTION_EXPIRED"));
  assert.equal(selection.selectedId, first.id);
  assert.notEqual((await registry.getContext(second.id)).epoch, selectedEpoch);
  assert.equal((await new ConnectionSelection(registry).resolve()).id, second.id);
});

test("start failures and failed validation are sanitized and never become usable", async () => {
  const adapter = new TestConnectionAdapter();
  adapter.failStart = true;
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const connection = await registry.create("squarespace");

  await assert.rejects(registry.startConnect(connection.id), (error: unknown) =>
    error instanceof ConnectionRegistryError &&
    error.code === "CONNECTION_OPERATION_FAILED" &&
    !error.message.includes(adapter.sessionSecret) &&
    !error.message.includes(adapter.profilePath),
  );
  assert.equal((await registry.get(connection.id)).status, "failed");
  await assert.rejects(
    registry.getContext(connection.id),
    isRegistryError("CONNECTION_FAILED"),
  );

  adapter.failStart = false;
  await registry.startConnect(connection.id);
  adapter.failValidation = true;
  await assert.rejects(registry.validate(connection.id), isRegistryError("CONNECTION_OPERATION_FAILED"));
  assert.equal((await registry.get(connection.id)).status, "needs_reconnect");
  assert.ok(adapter.disconnectCalls > 0);
});

test("login cancellation and timeout close the login context and invalidate it", async () => {
  const adapter = new TestConnectionAdapter();
  const registry = ConnectionRegistry.inMemory({
    adapters: [adapter],
    connectTimeoutMs: 15,
  });
  const cancelled = await registry.create("squarespace");
  await registry.startConnect(cancelled.id);
  assert.equal((await registry.cancel(cancelled.id)).status, "cancelled");
  assert.equal(adapter.cancelCalls, 1);
  await assert.rejects(registry.getContext(cancelled.id), isRegistryError("CONNECTION_CANCELLED"));

  const timedOut = await registry.create("squarespace");
  await registry.startConnect(timedOut.id);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal((await registry.get(timedOut.id)).status, "failed");
  assert.ok(adapter.cancelCalls >= 2);
  await assert.rejects(registry.getContext(timedOut.id), isRegistryError("CONNECTION_FAILED"));
});

test("failed disconnect is explicit and does not report a clean disconnect", async () => {
  const adapter = new TestConnectionAdapter();
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const connection = await registry.create("squarespace");
  await connectAndValidate(registry, adapter, connection.id);
  adapter.failDisconnect = true;

  await assert.rejects(registry.disconnect(connection.id), (error: unknown) =>
    error instanceof ConnectionRegistryError &&
    error.code === "CONNECTION_OPERATION_FAILED" &&
    !error.message.includes(adapter.profilePath),
  );
  assert.equal((await registry.get(connection.id)).status, "needs_reconnect");
  await assert.rejects(registry.getContext(connection.id), isRegistryError("CONNECTION_RECONNECT_REQUIRED"));
});

test("connection metadata survives restart without restoring an authenticated state or secrets", async () => {
  const directory = await mkdtemp(join(tmpdir(), "connection-registry-"));
  const filePath = join(directory, "connections.json");
  const store = new JsonFileConnectionMetadataStore(filePath);
  const adapter = new TestConnectionAdapter();
  let firstRegistry: ConnectionRegistry | undefined;
  let restartedRegistry: ConnectionRegistry | undefined;
  try {
    firstRegistry = await ConnectionRegistry.open({ store, adapters: [adapter] });
    const connection = await firstRegistry.create("squarespace");
    await connectAndValidate(firstRegistry, adapter, connection.id);

    const persistedText = await readFile(filePath, "utf8");
    assert.ok(!persistedText.includes(adapter.sessionSecret));
    assert.ok(!persistedText.includes(adapter.profilePath));
    assert.deepEqual(Object.keys(JSON.parse(persistedText).connections[0]).sort(), [
      "cms",
      "createdAt",
      "id",
      "lastValidatedAt",
      "status",
      "updatedAt",
    ]);

    const previousEpoch = (await firstRegistry.getContext(connection.id)).epoch;
    await firstRegistry.close();
    restartedRegistry = await ConnectionRegistry.open({ store, adapters: [adapter] });
    const restored = await restartedRegistry.get(connection.id);
    assert.equal(restored.status, "needs_reconnect");
    await assert.rejects(
      new ConnectionSelection(restartedRegistry).resolve(connection.id),
      isRegistryError("CONNECTION_RECONNECT_REQUIRED"),
    );

    await connectAndValidate(restartedRegistry, adapter, connection.id);
    assert.notEqual((await restartedRegistry.getContext(connection.id)).epoch, previousEpoch);
  } finally {
    if (restartedRegistry) await restartedRegistry.close();
    if (firstRegistry) await firstRegistry.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("metadata persistence serializes concurrent creates and fails closed on malformed data", async () => {
  const directory = await mkdtemp(join(tmpdir(), "connection-registry-store-"));
  const filePath = join(directory, "connections.json");
  const store = new JsonFileConnectionMetadataStore(filePath);
  let registry: ConnectionRegistry | undefined;

  try {
    registry = await ConnectionRegistry.open({ store });
    const created = await Promise.all([
      registry.create("squarespace"),
      registry.create("wordpress"),
      registry.create("wix"),
    ]);
    assert.equal((await registry.list()).length, 3);
    assert.equal(new Set(created.map((connection) => connection.id)).size, 3);
    await registry.close();

    await writeFile(filePath, JSON.stringify({
      version: 2,
      connections: [{
        ...created[0],
        credential: "must-not-load",
      }],
    }));
    await assert.rejects(
      ConnectionRegistry.open({ store }),
      isRegistryError("CONNECTION_METADATA_INVALID"),
    );
    await writeFile(filePath, "{malformed");
    await assert.rejects(
      ConnectionRegistry.open({ store }),
      isRegistryError("CONNECTION_METADATA_INVALID"),
    );
  } finally {
    if (registry) await registry.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("adapter-owned legacy ID can be ensured idempotently without changing its CMS", async () => {
  const registry = ConnectionRegistry.inMemory();
  const id = "e8f32877-caf6-45a6-9147-b07842c6a93c";
  const first = await registry.ensure("squarespace", id);
  const second = await registry.ensure("squarespace", id);
  assert.equal(first.id, second.id);
  assert.equal(first.status, "needs_reconnect");
  await assert.rejects(
    registry.ensure("wordpress", id),
    isRegistryError("CONNECTION_METADATA_INVALID"),
  );
});

test("unavailable adapters do not create a false connecting state", async () => {
  const registry = ConnectionRegistry.inMemory();
  const connection = await registry.create("squarespace");
  await assert.rejects(
    registry.startConnect(connection.id),
    isRegistryError("CONNECTION_ADAPTER_UNAVAILABLE"),
  );
  assert.equal((await registry.get(connection.id)).status, "created");
});
