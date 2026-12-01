import readline from "node:readline";
import { ConnectionRegistry } from "../../src/connections/connection-registry.ts";
import { JsonFileConnectionMetadataStore } from "../../src/connections/connection-metadata-store.ts";

let registry;

try {
  const filePath = process.argv[2];
  if (!filePath) throw new Error("A metadata file path is required.");
  registry = await ConnectionRegistry.open({
    store: new JsonFileConnectionMetadataStore(filePath),
  });
  const connection = await registry.create("squarespace");
  process.stdout.write(`${JSON.stringify({ event: "ready", id: connection.id })}\n`);

  const input = readline.createInterface({ input: process.stdin, terminal: false });
  await new Promise((resolve) => input.once("line", resolve));
  input.close();
  await registry.close();
  process.stdout.write(`${JSON.stringify({ event: "closed" })}\n`);
} catch (error) {
  process.stdout.write(`${JSON.stringify({
    event: "error",
    code: error && typeof error === "object" && "code" in error ? error.code : "UNKNOWN",
  })}\n`);
  process.exitCode = 1;
} finally {
  if (registry) await registry.close().catch(() => undefined);
}
