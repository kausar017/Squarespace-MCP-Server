import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startStdioServer } from "./index.js";
import { ConnectionRegistry } from "./connections/connection-registry.js";
import { JsonFileConnectionMetadataStore } from "./connections/connection-metadata-store.js";
import type { McpClientSession } from "./runtime/mcp-client-session.js";
import type { SharedBrowserRuntime } from "./runtime/shared-browser-runtime.js";
import type { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

test("MCP server supports stdio handshake, tool discovery, and a local read-only call", async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), "stdio-default-writer-"));
  const lockPath = join(
    dataDirectory,
    "universal-cms-agent",
    ".universal-cms-agent-connections.writer-lock",
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      resolve(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs"),
      resolve(process.cwd(), "src", "index.ts"),
    ],
    cwd: process.cwd(),
    env: { ...process.env, LOCALAPPDATA: dataDirectory },
    stderr: "pipe",
  });
  const client = new Client({ name: "stdio-integration-test", version: "1.0.0" });
  let diagnostics = "";
  transport.stderr?.on("data", (chunk: Buffer | string) => {
    diagnostics += chunk.toString();
  });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.ok(tools.some((tool) => tool.name === "get_commerce_capabilities"));
    assert.ok(tools.some((tool) => tool.name === "get_workflow_status"));
    assert.ok(tools.some((tool) => tool.name === "execute_edit_plan"));
    assert.ok(tools.some((tool) => tool.name === "list_connections"));
    assert.ok(tools.some((tool) => tool.name === "connect_connection"));

    const connections = await client.callTool({
      name: "list_connections",
      arguments: {},
    });
    const connectionList = (connections.structuredContent as {
      result: { connections: Array<{ connectionId: string; status: string }> };
    }).result.connections;
    assert.equal(connectionList.length, 1);
    assert.equal(connectionList[0]?.status, "needs_reconnect");
    assert.ok(!JSON.stringify(connections).includes(dataDirectory));

    const failure = await client.callTool({
      name: "get_workflow_status",
      arguments: { workflow_id: "00000000-0000-4000-8000-000000000000" },
    });
    assert.equal(failure.isError, true);
    assert.ok(diagnostics.includes('"event":"mcp_tool_failed"'));
    assert.ok(diagnostics.includes('"code":"WORKFLOW_NOT_FOUND"'));

    const result = await client.callTool({
      name: "get_commerce_capabilities",
      arguments: {},
    });
    assert.notEqual(result.isError, true);
    assert.ok(Array.isArray(result.content));
    assert.ok(result.content.some((item) => item.type === "text"));
  } finally {
    await client.close();
    const deadline = Date.now() + 5_000;
    while (existsSync(lockPath) && Date.now() < deadline) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 25));
    }
    assert.equal(existsSync(lockPath), false, "Stdio EOF must release the metadata writer.");
    await rm(dataDirectory, { recursive: true, force: true });
  }
});

test("stdio composition owns and releases its metadata writer", async () => {
  const directory = await mkdtemp(join(tmpdir(), "stdio-connection-writer-"));
  const filePath = join(directory, "connections.json");
  let server: Awaited<ReturnType<typeof startStdioServer>> | undefined;

  try {
    server = await startStdioServer({
      connectionMetadataStore: new JsonFileConnectionMetadataStore(filePath),
      installSignalHandlers: false,
      loadEnvFile: false,
      factories: {
        createRuntime: () => ({
          shutdown: async () => {},
        }) as SharedBrowserRuntime,
        createTransport: () => ({
          onclose: undefined,
        }) as StdioServerTransport,
        createSession: () => ({
          server: { connect: async () => {} },
          close: async () => {},
        }) as unknown as McpClientSession,
      },
    });

    await server.connectionRegistry.create("squarespace");
    await assert.rejects(
      ConnectionRegistry.open({ store: new JsonFileConnectionMetadataStore(filePath) }),
      (error: unknown) => error instanceof Error &&
        "code" in error &&
        error.code === "CONNECTION_WRITER_UNAVAILABLE",
    );

    await server.shutdown();
    server = undefined;

    const recovered = await ConnectionRegistry.open({
      store: new JsonFileConnectionMetadataStore(filePath),
    });
    assert.equal((await recovered.list()).length, 1);
    await recovered.close();
  } finally {
    if (server) await server.shutdown();
    await rm(directory, { recursive: true, force: true });
  }
});
