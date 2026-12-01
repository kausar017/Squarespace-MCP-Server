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
  failConnect = false;
  failDisconnect = false;
  connectCalls = 0;

  async connect(connectionId: ConnectionId): Promise<void> {
    this.connectCalls += 1;
    if (this.failConnect) throw new Error(this.sessionSecret);
    this.states.set(connectionId, "connected");
  }

  async validate(connectionId: ConnectionId): Promise<ConnectionValidationStatus> {
    return this.states.get(connectionId) ?? "disconnected";
  }

  async disconnect(connectionId: ConnectionId): Promise<void> {
    if (this.failDisconnect) throw new Error(this.profilePath);
    this.states.set(connectionId, "disconnected");
  }
}

function isRegistryError(code: ConnectionRegistryError["code"]) {
  return (error: unknown): boolean =>
    error instanceof ConnectionRegistryError && error.code === code;
}

test("connection lifecycle persists safe states and rejects invalid selection", async () => {
  const adapter = new TestConnectionAdapter();
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const selection = new ConnectionSelection(registry);
  const created = await registry.create("squarespace");

  assert.equal(created.status, "created");
  await assert.rejects(selection.resolve(), isRegistryError("CONNECTION_REQUIRED"));
  await assert.rejects(selection.select(created.id), isRegistryError("CONNECTION_REQUIRED"));
  await assert.rejects(
    registry.validate(created.id),
    isRegistryError("CONNECTION_REQUIRED"),
  );

  const connected = await registry.connect(created.id);
  assert.equal(connected.status, "connected");
  assert.ok(connected.lastValidatedAt);
  assert.equal((await selection.select(created.id)).id, created.id);
  assert.equal((await selection.resolve()).id, created.id);

  adapter.states.set(created.id, "expired");
  const expired = await registry.validate(created.id);
  assert.equal(expired.status, "expired");
  await assert.rejects(selection.resolve(), isRegistryError("CONNECTION_EXPIRED"));

  assert.equal((await registry.connect(created.id)).status, "connected");
  assert.equal((await registry.disconnect(created.id)).status, "disconnected");
  await assert.rejects(selection.resolve(), isRegistryError("CONNECTION_DISCONNECTED"));
});

test("connection resolution rejects missing, stale, and ambiguous selections without fallback", async () => {
  const adapter = new TestConnectionAdapter();
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const first = await registry.create("squarespace");
  const second = await registry.create("squarespace");
  await registry.connect(first.id);
  await registry.connect(second.id);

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

test("legacy single-connection resolution pins the session and prevents account switching", async () => {
  const adapter = new TestConnectionAdapter();
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const first = await registry.create("squarespace");
  const second = await registry.create("squarespace");
  await registry.connect(first.id);

  const selection = new ConnectionSelection(registry);
  assert.equal((await selection.resolve()).id, first.id);
  assert.equal(selection.selectedId, first.id);

  adapter.states.set(first.id, "expired");
  await registry.validate(first.id);
  await registry.connect(second.id);

  await assert.rejects(selection.resolve(), isRegistryError("CONNECTION_EXPIRED"));
  assert.equal(selection.selectedId, first.id);
  assert.equal((await new ConnectionSelection(registry).resolve()).id, second.id);
});

test("provider failures are sanitized and leave the connection non-usable", async () => {
  const adapter = new TestConnectionAdapter();
  adapter.failConnect = true;
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const connection = await registry.create("squarespace");

  await assert.rejects(registry.connect(connection.id), (error: unknown) =>
    error instanceof ConnectionRegistryError &&
    error.code === "CONNECTION_OPERATION_FAILED" &&
    !error.message.includes(adapter.sessionSecret) &&
    !error.message.includes(adapter.profilePath),
  );
  assert.equal((await registry.get(connection.id)).status, "failed");
  await assert.rejects(
    registry.requireConnected(connection.id),
    isRegistryError("CONNECTION_FAILED"),
  );
});

test("failed disconnect is explicit and does not report a clean disconnect", async () => {
  const adapter = new TestConnectionAdapter();
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const connection = await registry.create("squarespace");
  await registry.connect(connection.id);
  adapter.failDisconnect = true;

  await assert.rejects(registry.disconnect(connection.id), (error: unknown) =>
    error instanceof ConnectionRegistryError &&
    error.code === "CONNECTION_OPERATION_FAILED" &&
    !error.message.includes(adapter.profilePath),
  );
  assert.equal((await registry.get(connection.id)).status, "needs_reconnect");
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
    await firstRegistry.connect(connection.id);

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

    await firstRegistry.close();
    restartedRegistry = await ConnectionRegistry.open({ store, adapters: [adapter] });
    const restored = await restartedRegistry.get(connection.id);
    assert.equal(restored.status, "needs_reconnect");
    await assert.rejects(
      new ConnectionSelection(restartedRegistry).resolve(connection.id),
      isRegistryError("CONNECTION_RECONNECT_REQUIRED"),
    );

    const reconnected = await restartedRegistry.connect(connection.id);
    assert.equal(reconnected.status, "connected");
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
      version: 1,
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

test("unavailable adapters do not create a false connected state", async () => {
  const registry = ConnectionRegistry.inMemory();
  const connection = await registry.create("squarespace");
  await assert.rejects(
    registry.connect(connection.id),
    isRegistryError("CONNECTION_ADAPTER_UNAVAILABLE"),
  );
  assert.equal((await registry.get(connection.id)).status, "created");
});
