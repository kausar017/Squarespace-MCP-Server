import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebsiteReconnaissanceService } from "../reconnaissance/website-reconnaissance.service.js";
import { BrowserOperationLock } from "../browser/browser-operation-lock.js";
import { SquarespaceBrowserService } from "../browser/squarespace-browser.service.js";
import { SquarespacePagesService } from "../browser/squarespace-pages.service.js";
import { SquarespaceDesignService } from "../browser/squarespace-design.service.js";
import {
  outputSchema,
  readOnlyAnnotations,
  runTool,
} from "./tool-helpers.js";

const websiteIdSchema = z.object({
  website_id: z.string().trim().min(1).describe("ID returned by list_websites."),
});

const inspectEntireWebsiteSchema = websiteIdSchema.extend({
  page_filter: z.array(z.string().trim().min(1)).optional().describe("Optional list of page IDs to inspect. If omitted, all pages are inspected."),
  include_screenshots: z.boolean().default(false).describe("Whether to include screenshot references in the website map."),
});

export function registerReconnaissanceTools(
  server: McpServer,
  browser: SquarespaceBrowserService,
  pages: SquarespacePagesService,
  design: SquarespaceDesignService,
  browserOperationLock: BrowserOperationLock,
): void {
  const reconnaissance = new WebsiteReconnaissanceService({
    browser: {
      getWebsite: (id) => browser.getWebsite(id),
      listWebsites: () => browser.listWebsites(),
      verifyWebsiteInAuthenticatedAccount: (id) => browser.verifyWebsiteInAuthenticatedAccount(id),
    },
    pages: {
      listPages: (id) => pages.listPages(id),
      getPageDetails: (id, pageId) => pages.getPageDetails(id, pageId),
      inspectPageSections: (id, pageId) => pages.inspectPageSections(id, pageId),
      inspectMobileResponsive: (id, pageId) => pages.inspectMobileResponsive(id, pageId),
      getNavigationStructure: (id) => pages.getNavigationStructure(id),
    },
    design: {
      inspectColorThemes: (id, pageId) => design.inspectColorThemes(id, pageId),
    },
  });

  const runBrowserTool = (toolName: string, action: () => Promise<unknown>) =>
    runTool(toolName, action, browserOperationLock);

  server.registerTool(
    "inspect_entire_website",
    {
      description: "Perform comprehensive read-only reconnaissance of an entire Squarespace website. Returns a structured Website Map including all pages, sections, content blocks, navigation, design observations, and responsive behavior. Does not modify or publish anything.",
      inputSchema: inspectEntireWebsiteSchema,
      outputSchema,
      annotations: readOnlyAnnotations,
    },
    async ({ website_id, page_filter }) =>
      runBrowserTool("inspect_entire_website", () =>
        reconnaissance.inspectWebsite({
          websiteId: website_id,
          ...(page_filter ? { pageFilter: page_filter } : {}),
        }),
      ),
  );

  server.registerTool(
    "get_website_map",
    {
      description: "Retrieve the most recently cached Website Map for a Squarespace website. Returns null if no map has been generated yet. Use inspect_entire_website to generate a map first.",
      inputSchema: websiteIdSchema,
      outputSchema,
      annotations: readOnlyAnnotations,
    },
    async ({ website_id }) =>
      runBrowserTool("get_website_map", () => {
        const cached = reconnaissance.cache.get(website_id);
        if (!cached) {
          return Promise.resolve({ cached: false, map: null, message: "No cached Website Map exists. Run inspect_entire_website first." });
        }
        return Promise.resolve({
          cached: true,
          cachedAt: cached.cachedAt,
          isPartial: cached.isPartial,
          map: cached.map,
        });
      }),
  );
}