import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ConnectionRegistry, ConnectionSelection } from "../connections/connection-registry.js";
import { SquarespaceConnectionAdapter } from "../adapters/squarespace/squarespace-connection.adapter.js";
import { outputSchema, runTool } from "./tool-helpers.js";

const connectionIdSchema = z.object({
  connection_id: z.string().uuid().describe("Connection ID returned by create_connection or list_connections."),
});

const mutationAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export function registerConnectionTools(
  server: McpServer,
  registry: ConnectionRegistry,
  selection: ConnectionSelection,
  adapter: SquarespaceConnectionAdapter,
): void {
  server.registerTool(
    "list_connections",
    {
      description: "List connection metadata only. Authentication secrets and browser profile paths are never returned.",
      inputSchema: z.object({}),
      outputSchema,
      annotations: readOnlyAnnotations,
    },
    async () => runTool("list_connections", async () => ({
      connections: (await registry.list()).map((connection) => ({
        connectionId: connection.id,
        cms: connection.cms,
        status: connection.status,
        createdAt: connection.createdAt,
        updatedAt: connection.updatedAt,
        lastValidatedAt: connection.lastValidatedAt,
        legacyProfile: connection.id === adapter.legacyId,
        selected: connection.id === selection.selectedId,
      })),
    })),
  );

  server.registerTool(
    "create_connection",
    {
      description: "Create a new Squarespace connection record. This does not open a browser or modify a website.",
      inputSchema: z.object({}),
      outputSchema,
      annotations: mutationAnnotations,
    },
    async () => runTool("create_connection", async () => {
      const connection = await registry.create("squarespace");
      return {
        connectionId: connection.id,
        cms: connection.cms,
        status: connection.status,
      };
    }),
  );

  server.registerTool(
    "connect_connection",
    {
      description: "Open the visible login browser for this connection. Complete sign-in manually, then call validate_connection. Existing website editing tools are not yet routed by connection selection.",
      inputSchema: connectionIdSchema,
      outputSchema,
      annotations: mutationAnnotations,
    },
    async ({ connection_id }) => runTool("connect_connection", async () => {
      const connection = await registry.startConnect(connection_id);
      return {
        connectionId: connection.id,
        cms: connection.cms,
        status: connection.status,
        manualLoginRequired: true,
      };
    }),
  );

  server.registerTool(
    "validate_connection",
    {
      description: "Explicitly validate the selected connection's authenticated browser session. This does not independently verify the Squarespace account principal.",
      inputSchema: connectionIdSchema,
      outputSchema,
      annotations: mutationAnnotations,
    },
    async ({ connection_id }) => runTool("validate_connection", async () => {
      const connection = await registry.validate(connection_id);
      return {
        connectionId: connection.id,
        cms: connection.cms,
        status: connection.status,
        sessionAuthenticated: connection.status === "connected",
        principalVerification: "unavailable",
      };
    }),
  );

  server.registerTool(
    "cancel_connection",
    {
      description: "Cancel an in-progress login attempt and close its local browser context without deleting the profile.",
      inputSchema: connectionIdSchema,
      outputSchema,
      annotations: mutationAnnotations,
    },
    async ({ connection_id }) => runTool("cancel_connection", async () => {
      const connection = await registry.cancel(connection_id);
      return { connectionId: connection.id, cms: connection.cms, status: connection.status };
    }),
  );

  server.registerTool(
    "disconnect_connection",
    {
      description: "Close a connection's local browser context and invalidate its session. This does not claim Squarespace server-side sign-out or affect existing website editing tools.",
      inputSchema: connectionIdSchema,
      outputSchema,
      annotations: mutationAnnotations,
    },
    async ({ connection_id }) => runTool("disconnect_connection", async () => {
      const connection = await registry.disconnect(connection_id);
      if (selection.selectedId === connection.id) selection.clear();
      return { connectionId: connection.id, cms: connection.cms, status: connection.status };
    }),
  );

  server.registerTool(
    "select_connection",
    {
      description: "Select a validated connection for this MCP session only. Existing website editing tools are not yet bound to this selection.",
      inputSchema: connectionIdSchema,
      outputSchema,
      annotations: mutationAnnotations,
    },
    async ({ connection_id }) => runTool("select_connection", async () => {
      const connection = await selection.select(connection_id);
      return {
        connectionId: connection.id,
        cms: connection.cms,
        selectedForThisSession: true,
        websiteEditingToolsBound: false,
      };
    }),
  );

  server.registerTool(
    "clear_connection_selection",
    {
      description: "Clear this MCP session's connection selection.",
      inputSchema: z.object({}),
      outputSchema,
      annotations: mutationAnnotations,
    },
    async () => runTool("clear_connection_selection", async () => {
      selection.clear();
      return { selected: false };
    }),
  );
}
