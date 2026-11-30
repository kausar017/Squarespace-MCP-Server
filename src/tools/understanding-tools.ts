import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebsiteUnderstandingService } from "../understanding/website-understanding.service.js";
import { WebsiteReconnaissanceService } from "../reconnaissance/website-reconnaissance.service.js";
import type { TargetResolutionRequest } from "../understanding/semantic-types.js";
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

const understandWebsiteSchema = websiteIdSchema.extend({
  page_filter: z.array(z.string().trim().min(1)).optional().describe("Optional list of page IDs to inspect. If omitted, all pages are inspected."),
  include_screenshots: z.boolean().default(false).describe("Whether to include screenshot references in the website map."),
});

const selectTargetSchema = websiteIdSchema.extend({
  query: z.string().min(1).max(500).describe("Natural language request describing what to edit (e.g., 'redesign my homepage hero section', 'change the contact form button text')."),
  context_page_id: z.string().trim().min(1).optional().describe("Optional current page ID for context."),
  context_section_id: z.string().trim().min(1).optional().describe("Optional current section ID for context."),
  user_intent: z.enum(["create", "edit", "delete", "move", "style", "inspect"]).optional().describe("Optional hint about the intended action type."),
});

const generateEditPlanSchema = websiteIdSchema.extend({
  request: z.string().min(1).max(1000).describe("Natural language description of the desired edit (e.g., 'Redesign my homepage hero section and make it look more professional')."),
  context_page_id: z.string().trim().min(1).optional().describe("Optional current page ID for context."),
  context_section_id: z.string().trim().min(1).optional().describe("Optional current section ID for context."),
  user_intent: z.enum(["create", "edit", "delete", "move", "style", "inspect"]).optional().describe("Optional hint about the intended action type."),
});

const capabilityReportSchema = websiteIdSchema;

export function registerUnderstandingTools(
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

  const understandingService = new WebsiteUnderstandingService({
    reconnaissance,
    cache: reconnaissance.cache,
  });

  const runBrowserTool = (toolName: string, action: () => Promise<unknown>) =>
    runTool(toolName, action, browserOperationLock);

  server.registerTool(
    "understand_website",
    {
      description: "Perform comprehensive semantic analysis of a Squarespace website. Builds on inspect_entire_website to classify pages, sections, and blocks by their purpose (hero, features, testimonials, contact_form, etc.), identify editable elements, and provide a structured Website Understanding with confidence scores. Does not modify or publish anything.",
      inputSchema: understandWebsiteSchema,
      outputSchema,
      annotations: readOnlyAnnotations,
    },
    async ({ website_id, page_filter }) =>
      runBrowserTool("understand_website", async () => {
        const result = await understandingService.understandWebsite({
          websiteId: website_id,
          ...(page_filter ? { pageFilter: page_filter } : {}),
        });
        return {
          understanding: result.understanding,
          reconnaissance: {
            pagesInspected: result.reconnaissanceResult.pagesInspected,
            pagesFailed: result.reconnaissanceResult.pagesFailed,
            pagesTruncated: result.reconnaissanceResult.pagesTruncated,
            durationMs: result.reconnaissanceResult.durationMs,
          },
        };
      }),
  );

  server.registerTool(
    "select_target",
    {
      description: "Resolve a natural language request to specific page, section, and block targets. Returns ranked candidates with confidence scores, evidence, and ambiguity detection. Use before generating an edit plan.",
      inputSchema: selectTargetSchema,
      outputSchema,
      annotations: readOnlyAnnotations,
    },
    async ({ website_id, query, context_page_id, context_section_id, user_intent }) =>
      runBrowserTool("select_target", async () => {
        const context: TargetResolutionRequest["context"] = {
          currentPageId: context_page_id ?? undefined,
          currentSectionId: context_section_id ?? undefined,
        };
        if (user_intent) {
          context.userIntent = user_intent as "create" | "style" | "edit" | "delete" | "move" | "inspect";
        }
        const result = await understandingService.selectTarget({
          websiteId: website_id,
          naturalLanguageQuery: query,
          context,
        });
        return result;
      }),
  );

  server.registerTool(
    "generate_edit_plan",
    {
      description: "Generate a structured, actionable editing plan from a natural language request. Resolves the target, identifies supported operations, estimates browser actions, lists required approvals, and reports unsupported operations honestly. Does not execute any changes.",
      inputSchema: generateEditPlanSchema,
      outputSchema,
      annotations: readOnlyAnnotations,
    },
    async ({ website_id, request, context_page_id, context_section_id, user_intent }) =>
      runBrowserTool("generate_edit_plan", async () => {
        const context: TargetResolutionRequest["context"] = {
          currentPageId: context_page_id ?? undefined,
          currentSectionId: context_section_id ?? undefined,
        };
        if (user_intent) {
          context.userIntent = user_intent as "create" | "style" | "edit" | "delete" | "move" | "inspect";
        }
        const plan = await understandingService.generateEditPlan(website_id, request, context);
        return plan;
      }),
  );

  server.registerTool(
    "get_capability_report",
    {
      description: "Report the honest editing capabilities for a website based on the cached website map. Lists supported operations with their required scopes and limitations, unsupported operations with reasons, and counts of editable elements.",
      inputSchema: capabilityReportSchema,
      outputSchema,
      annotations: readOnlyAnnotations,
    },
    async ({ website_id }) =>
      runBrowserTool("get_capability_report", async () => {
        const report = await understandingService.getCapabilityReport(website_id);
        if (!report) {
          return { error: "No cached website map. Run understand_website or inspect_entire_website first." };
        }
        return report;
      }),
  );
}