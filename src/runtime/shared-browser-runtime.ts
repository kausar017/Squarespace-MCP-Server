import { SquarespaceBrowserService, type SquarespaceBrowserOptions } from "../browser/squarespace-browser.service.js";
import { BrowserProfileOwnership } from "../browser/browser-profile-ownership.js";
import { resolveProfileDirectory } from "../browser/browser-security.js";
import { logInfo } from "../utils/logger.js";

export interface SharedBrowserRuntimeOptions extends SquarespaceBrowserOptions {
  simulateShutdownFailure?: boolean | undefined;
}

export class SharedBrowserRuntime {
  public readonly browserService: SquarespaceBrowserService;
  public readonly profileDirectory: string;
  public isShutDown = false;
  public constructedAt = new Date();
  private shutdownPromise: Promise<void> | null = null;
  private ownershipMarkerToken: string | undefined;

  constructor(private readonly options: SharedBrowserRuntimeOptions = {}) {
    this.profileDirectory = resolveProfileDirectory(options.profileDirectory);
    this.browserService = new SquarespaceBrowserService(options);
    logInfo("shared_browser_runtime_constructed");
  }

  async initialize(): Promise<void> {
    if (this.isShutDown) {
      throw new Error("Cannot initialize a shut down SharedBrowserRuntime.");
    }
    if (this.ownershipMarkerToken) return;
    this.ownershipMarkerToken = await BrowserProfileOwnership.writeMarker(this.profileDirectory);
  }

  async shutdown(): Promise<void> {
    if (this.isShutDown) {
      return;
    }

    if (this.shutdownPromise) {
      return this.shutdownPromise;
    }

    this.shutdownPromise = this.shutdownRuntime();
    try {
      await this.shutdownPromise;
    } catch (error) {
      this.shutdownPromise = null;
      throw error;
    }
  }

  private async shutdownRuntime(): Promise<void> {
    if (this.options.simulateShutdownFailure) {
      throw new Error("Simulated browser runtime shutdown failure.");
    }

    try {
      await this.browserService.close();
      await BrowserProfileOwnership.removeMarker(
        this.profileDirectory,
        this.ownershipMarkerToken,
      );
      this.ownershipMarkerToken = undefined;
      this.isShutDown = true;
      logInfo("shared_browser_runtime_shutdown_success");
    } catch (error) {
      // Keep profile ownership marked when shutdown fails.
      throw error;
    }
  }
}
