import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BrowserOperationLock } from "../browser/browser-operation-lock.js";
import { BrowserProfileOwnership } from "../browser/browser-profile-ownership.js";
import { ConnectionRegistry } from "../connections/connection-registry.js";
import type { CmsConnectionAdapter } from "../connections/connection-types.js";
import { createMcpClientSession } from "./mcp-client-session.js";
import { SharedBrowserRuntime } from "./shared-browser-runtime.js";

test("MCP clients share runtime ownership and the configured process lock", async () => {
  const profileDirectory = await mkdtemp(join(tmpdir(), "shared-runtime-test-"));
  const runtime = new SharedBrowserRuntime({ profileDirectory });
  let browserCloseCount = 0;
  runtime.browserService.close = async () => {
    browserCloseCount += 1;
  };
  await runtime.initialize();

  const operationLock = new BrowserOperationLock();
  const [transportA, serverTransportA] = InMemoryTransport.createLinkedPair();
  const [transportB, serverTransportB] = InMemoryTransport.createLinkedPair();
  const sessionA = createMcpClientSession(runtime, serverTransportA, {
    operationLock,
    serverName: "session-a",
  });
  const sessionB = createMcpClientSession(runtime, serverTransportB, {
    operationLock,
    serverName: "session-b",
  });
  const clientA = new Client({ name: "client-a", version: "1.0.0" });
  const clientB = new Client({ name: "client-b", version: "1.0.0" });

  try {
    await sessionA.server.connect(serverTransportA);
    await sessionB.server.connect(serverTransportB);
    await clientA.connect(transportA);
    await clientB.connect(transportB);

    assert.notEqual(sessionA.server, sessionB.server);
    assert.notEqual(sessionA.mutationApproval, sessionB.mutationApproval);
    assert.notEqual(sessionA.workflow, sessionB.workflow);
    assert.equal(sessionA.browserOperationLock, operationLock);
    assert.equal(sessionB.browserOperationLock, operationLock);
    const markerPath = BrowserProfileOwnership.getMarkerPath(profileDirectory);
    assert.equal(existsSync(markerPath), true);

    const [toolsA, toolsB] = await Promise.all([clientA.listTools(), clientB.listTools()]);
    assert.deepEqual(
      toolsA.tools.map((tool) => tool.name),
      toolsB.tools.map((tool) => tool.name),
    );
    assert.ok(toolsA.tools.some((tool) => tool.name === "list_websites"));
    assert.ok(toolsA.tools.some((tool) => tool.name === "execute_edit_plan"));

    await clientA.close();
    await sessionA.close();
    assert.equal(browserCloseCount, 0);

    const capabilities = await clientB.callTool({
      name: "get_commerce_capabilities",
      arguments: {},
    });
    assert.notEqual(capabilities.isError, true);
    await clientB.close();
    await sessionB.close();
    assert.equal(browserCloseCount, 0);

    await Promise.all([runtime.shutdown(), runtime.shutdown()]);
    assert.equal(browserCloseCount, 1);
    assert.equal(existsSync(markerPath), false);
  } finally {
    await clientA.close().catch(() => undefined);
    await clientB.close().catch(() => undefined);
    await sessionA.close().catch(() => undefined);
    await sessionB.close().catch(() => undefined);
    if (!runtime.isShutDown) await runtime.shutdown();
    await rm(profileDirectory, { recursive: true, force: true });
  }
});

test("browser operations from two MCP sessions serialize on their shared lock", async () => {
  const profileDirectory = await mkdtemp(join(tmpdir(), "shared-lock-test-"));
  const runtime = new SharedBrowserRuntime({ profileDirectory });
  runtime.browserService.close = async () => undefined;
  const sharedLock = new BrowserOperationLock();
  const sessionA = createMcpClientSession(
    runtime,
    InMemoryTransport.createLinkedPair()[1],
    { operationLock: sharedLock },
  );
  const sessionB = createMcpClientSession(
    runtime,
    InMemoryTransport.createLinkedPair()[1],
    { operationLock: sharedLock },
  );
  let active = 0;
  let maximumActive = 0;
  const run = (lock: BrowserOperationLock) => lock.runExclusive(async () => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
  });

  try {
    assert.equal(sessionA.browserOperationLock, sessionB.browserOperationLock);
    await Promise.all([
      run(sessionA.browserOperationLock),
      run(sessionB.browserOperationLock),
    ]);
    assert.equal(maximumActive, 1);
  } finally {
    await sessionA.close();
    await sessionB.close();
    await runtime.shutdown();
    await rm(profileDirectory, { recursive: true, force: true });
  }
});

test("connection selection is isolated per MCP client session", async () => {
  const profileDirectory = await mkdtemp(join(tmpdir(), "connection-selection-test-"));
  const runtime = new SharedBrowserRuntime({ profileDirectory });
  runtime.browserService.close = async () => undefined;
  await runtime.initialize();

  const adapter: CmsConnectionAdapter = {
    cms: "squarespace",
    async startLogin() {},
    async validate() {
      return { status: "connected", principalVerification: "unavailable" };
    },
    async cancelLogin() {},
    async disconnect() {},
  };
  const registry = ConnectionRegistry.inMemory({ adapters: [adapter] });
  const connectionA = await registry.create("squarespace");
  const connectionB = await registry.create("squarespace");
  await registry.startConnect(connectionA.id);
  await registry.validate(connectionA.id);
  await registry.startConnect(connectionB.id);
  await registry.validate(connectionB.id);

  const sessionA = createMcpClientSession(
    runtime,
    InMemoryTransport.createLinkedPair()[1],
    { connectionRegistry: registry },
  );
  const sessionB = createMcpClientSession(
    runtime,
    InMemoryTransport.createLinkedPair()[1],
    { connectionRegistry: registry },
  );

  try {
    assert.notEqual(sessionA.connectionSelection, sessionB.connectionSelection);
    await sessionA.connectionSelection.select(connectionA.id);
    assert.equal((await sessionA.connectionSelection.resolve()).id, connectionA.id);
    await assert.rejects(
      sessionB.connectionSelection.resolve(),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "CONNECTION_AMBIGUOUS",
    );

    await sessionB.connectionSelection.select(connectionB.id);
    assert.equal((await sessionB.connectionSelection.resolve()).id, connectionB.id);
    assert.equal((await sessionA.connectionSelection.resolve()).id, connectionA.id);

    await sessionA.close();
    assert.equal(sessionA.connectionSelection.selectedId, undefined);
    assert.equal((await sessionB.connectionSelection.resolve()).id, connectionB.id);
  } finally {
    await sessionA.close();
    await sessionB.close();
    await runtime.shutdown();
    await rm(profileDirectory, { recursive: true, force: true });
  }
});

test("failed shutdown preserves the profile marker and allows a later clean retry", async () => {
  const profileDirectory = await mkdtemp(join(tmpdir(), "shared-runtime-retry-"));
  const options = { profileDirectory, simulateShutdownFailure: true };
  const runtime = new SharedBrowserRuntime(options);
  runtime.browserService.close = async () => undefined;
  const markerPath = BrowserProfileOwnership.getMarkerPath(profileDirectory);

  try {
    await runtime.initialize();
    await assert.rejects(runtime.shutdown(), /Simulated browser runtime shutdown failure/);
    assert.equal(runtime.isShutDown, false);
    assert.equal(existsSync(markerPath), true);

    options.simulateShutdownFailure = false;
    await runtime.shutdown();
    assert.equal(runtime.isShutDown, true);
    assert.equal(existsSync(markerPath), false);
  } finally {
    if (!runtime.isShutDown) {
      options.simulateShutdownFailure = false;
      await runtime.shutdown();
    }
    await rm(profileDirectory, { recursive: true, force: true });
  }
});
