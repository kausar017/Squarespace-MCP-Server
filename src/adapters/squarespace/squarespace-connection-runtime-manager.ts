import { join } from "node:path";
import { BrowserOperationLock } from "../../browser/browser-operation-lock.js";
import { SquarespaceBrowserError } from "../../browser/browser-errors.js";
import { resolveProfileDirectory } from "../../browser/browser-security.js";
import type { SquarespaceBrowserService } from "../../browser/squarespace-browser.service.js";
import type { ConnectionContext, ConnectionId } from "../../connections/connection-types.js";
import { SharedBrowserRuntime } from "../../runtime/shared-browser-runtime.js";

const DEFAULT_CLEANUP_TIMEOUT_MS = 30_000;

interface RuntimeEntry {
  readonly runtime: SharedBrowserRuntime;
  readonly browser: SquarespaceBrowserService;
  readonly operationLock: BrowserOperationLock;
  readonly legacy: boolean;
  abortController: AbortController;
  state: "open" | "closing" | "closed";
}

export interface SquarespaceConnectionRuntimeManagerOptions {
  readonly legacyRuntime: SharedBrowserRuntime;
  readonly legacyOperationLock: BrowserOperationLock;
  readonly profileRoot: string;
  readonly cleanupTimeoutMs?: number;
  readonly runtimeFactory?: (profileDirectory: string) => SharedBrowserRuntime;
}

export class SquarespaceConnectionRuntimeManager {
  private readonly entries = new Map<ConnectionId, RuntimeEntry>();
  private readonly creating = new Map<ConnectionId, Promise<RuntimeEntry>>();
  private readonly runtimeFactory: (profileDirectory: string) => SharedBrowserRuntime;
  private readonly cleanupTimeoutMs: number;
  private legacyConnectionId: ConnectionId | undefined;
  private shuttingDown = false;

  constructor(private readonly options: SquarespaceConnectionRuntimeManagerOptions) {
    this.cleanupTimeoutMs = options.cleanupTimeoutMs ?? DEFAULT_CLEANUP_TIMEOUT_MS;
    if (!Number.isSafeInteger(this.cleanupTimeoutMs) || this.cleanupTimeoutMs <= 0) {
      throw new RangeError("cleanupTimeoutMs must be a positive safe integer.");
    }
    this.runtimeFactory = options.runtimeFactory ??
      ((profileDirectory) => new SharedBrowserRuntime({ profileDirectory }));
    resolveProfileDirectory(options.profileRoot);
  }

  async bindLegacyConnection(connectionId: ConnectionId): Promise<void> {
    if (this.legacyConnectionId && this.legacyConnectionId !== connectionId) {
      throw new SquarespaceBrowserError(
        "BROWSER_PROFILE_IN_USE",
        "The legacy profile is already bound to another connection.",
      );
    }
    await this.options.legacyRuntime.initialize();
    this.legacyConnectionId = connectionId;
    this.entries.set(connectionId, {
      runtime: this.options.legacyRuntime,
      browser: this.options.legacyRuntime.browserService,
      operationLock: this.options.legacyOperationLock,
      legacy: true,
      abortController: new AbortController(),
      state: "open",
    });
  }

  async startLogin(connectionId: ConnectionId): Promise<void> {
    const entry = await this.getEntry(connectionId);
    await this.runMaintenance(entry, (browser) => browser.openLoginPage());
  }

  async validate(connectionId: ConnectionId): Promise<"connected" | "pending"> {
    const entry = await this.getEntry(connectionId);
    return this.runMaintenance(entry, async (browser) => {
      const diagnostics = await browser.getAuthenticationDiagnostics();
      return diagnostics.authenticationState === "authenticated" ? "connected" : "pending";
    });
  }

  async closeConnection(connectionId: ConnectionId): Promise<void> {
    const entry = this.entries.get(connectionId);
    if (!entry || entry.state === "closed") return;
    await this.closeEntry(connectionId, entry, false);
  }

  async withContext<T>(
    context: ConnectionContext,
    assertContextCurrent: (context: ConnectionContext) => Promise<void>,
    operation: (
      browser: SquarespaceBrowserService,
      signal: AbortSignal,
    ) => Promise<T>,
  ): Promise<T> {
    const entry = await this.getEntry(context.connectionId);
    this.assertEntryOpen(entry);
    return entry.operationLock.runExclusive(async () => {
      this.assertEntryOpen(entry);
      await assertContextCurrent(context);
      const result = await operation(entry.browser, entry.abortController.signal);
      await assertContextCurrent(context);
      return result;
    }, { signal: entry.abortController.signal });
  }

  async closeAll(): Promise<void> {
    this.shuttingDown = true;
    const failures: unknown[] = [];
    for (const [connectionId, entry] of this.entries) {
      try {
        await this.closeEntry(connectionId, entry, true);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, "One or more Squarespace connection runtimes could not be closed safely.");
    }
  }

  private async getEntry(connectionId: ConnectionId): Promise<RuntimeEntry> {
    if (this.shuttingDown) {
      throw new SquarespaceBrowserError(
        "BROWSER_CLOSED",
        "Squarespace connection runtimes are shutting down.",
      );
    }
    const current = this.entries.get(connectionId);
    if (current?.state === "open") return current;
    if (current?.state === "closing") {
      await this.closeEntry(connectionId, current, false);
      const recovered = this.entries.get(connectionId);
      if (recovered?.state === "open") return recovered;
    }
    if (this.legacyConnectionId === connectionId) {
      const legacy = this.entries.get(connectionId);
      if (legacy?.state === "open") return legacy;
      throw new SquarespaceBrowserError(
        "BROWSER_CLOSED",
        "The legacy browser runtime could not be recovered safely.",
      );
    }

    const existingCreation = this.creating.get(connectionId);
    if (existingCreation) return existingCreation;
    const creation = this.createEntry(connectionId);
    this.creating.set(connectionId, creation);
    try {
      return await creation;
    } finally {
      if (this.creating.get(connectionId) === creation) this.creating.delete(connectionId);
    }
  }

  private async createEntry(connectionId: ConnectionId): Promise<RuntimeEntry> {
    const profileDirectory = resolveProfileDirectory(join(this.options.profileRoot, connectionId));
    const runtime = this.runtimeFactory(profileDirectory);
    const entry: RuntimeEntry = {
      runtime,
      browser: runtime.browserService,
      operationLock: new BrowserOperationLock(),
      legacy: false,
      abortController: new AbortController(),
      state: "closing",
    };
    try {
      await runtime.initialize();
      entry.state = "open";
      this.entries.set(connectionId, entry);
      return entry;
    } catch (error) {
      entry.state = "closing";
      this.entries.set(connectionId, entry);
      throw new SquarespaceBrowserError(
        "BROWSER_LAUNCH_FAILED",
        "The isolated browser runtime could not be initialized. Its profile ownership was preserved.",
        { cause: error },
      );
    }
  }

  private async runMaintenance<T>(
    entry: RuntimeEntry,
    operation: (browser: SquarespaceBrowserService) => Promise<T>,
  ): Promise<T> {
    this.assertEntryOpen(entry);
    return entry.operationLock.runExclusive(async () => {
      this.assertEntryOpen(entry);
      return operation(entry.browser);
    }, { signal: entry.abortController.signal });
  }

  private async closeEntry(
    connectionId: ConnectionId,
    entry: RuntimeEntry,
    finalShutdown: boolean,
  ): Promise<void> {
    if (entry.state === "closed") return;
    entry.state = "closing";
    entry.abortController.abort(new Error("Connection runtime is closing."));
    if (!(await entry.operationLock.waitForIdle(this.cleanupTimeoutMs))) {
      throw new SquarespaceBrowserError(
        "BROWSER_OPERATION_LOCK_TIMEOUT",
        "The connection runtime did not become idle; ownership was retained.",
      );
    }

    if (entry.legacy && !finalShutdown) {
      await entry.browser.close();
      entry.abortController = new AbortController();
      entry.state = "open";
      return;
    }

    await entry.runtime.shutdown();
    entry.state = "closed";
    if (this.entries.get(connectionId) === entry) this.entries.delete(connectionId);
  }

  private assertEntryOpen(entry: RuntimeEntry): void {
    if (entry.state !== "open" || entry.abortController.signal.aborted) {
      throw new SquarespaceBrowserError(
        "BROWSER_CLOSED",
        "The selected connection runtime is closing or unavailable.",
      );
    }
  }
}
