import { test } from "node:test";
import assert from "node:assert";
import { generateEditPlan, generateCapabilityReport } from "./edit-plan-generator.js";
import { buildWebsiteUnderstanding } from "./semantic-classifier.js";
import type { WebsiteMap } from "../reconnaissance/reconnaissance-types.js";
import type { WebsiteUnderstanding, TargetResolutionResult, TargetCandidate } from "./semantic-types.js";
import { capabilityRegistry } from "../capabilities/capability-registry.js";

function createMockUnderstanding(): WebsiteUnderstanding {
  const map = createMockWebsiteMap();
  return buildWebsiteUnderstanding(map);
}

function createMockTargetResolution(overrides: Partial<TargetResolutionResult> = {}): TargetResolutionResult {
  const primaryTarget: TargetCandidate = {
    pageId: "page-home",
    pageName: "Home",
    pagePurpose: "homepage",
    sectionId: "section-hero",
    sectionPurpose: "hero",
    blockId: "block-heading",
    blockPurpose: "heading",
    blockIsEditable: true,
    confidence: 0.85,
    evidence: ["root_url", "hero", "heading"],
    reason: 'Page "Home" (homepage, confidence 95%); Section section-hero (hero, confidence 80%); Block block-heading (heading, confidence 85%)',
  };

  return {
    query: "redesign my homepage hero section",
    candidates: [primaryTarget],
    primaryTarget,
    isAmbiguous: false,
    requiresClarification: false,
    ...overrides,
  };
}

function createMockWebsiteMap(): WebsiteMap {
  return {
    version: "1.0",
    website: {
      websiteId: "test-123",
      name: "Test Site",
      url: "https://test.squarespace.com/config",
      inspectedAt: new Date().toISOString(),
    },
    pages: [
      {
        id: "page-home",
        name: "Home",
        navigationTitle: "Home",
        type: "page",
        group: "main_navigation",
        groupLabel: "Main Navigation",
        url: "https://test.squarespace.com/",
        urlEvidence: { source: "pages_panel_href", status: "resolved" },
        enabled: true,
        visibilityStatus: "enabled",
        parentId: null,
        parentPath: [],
        childPageIds: [],
        inspectionStatus: "inspected",
        inspectionError: null,
        sections: [
          {
            id: "section-hero",
            theme: "dark",
            layout: "fluid_engine",
            headings: ["Welcome to Our Studio"],
            visibleText: "Welcome to Our Studio\nArchitecture & Spatial Design\nGet Started",
            textTruncated: false,
            blocks: [
              { id: "block-heading", type: "1337", definitionName: "website.components.text", visibleText: "Welcome to Our Studio", textTruncated: false },
              { id: "block-subheading", type: "1337", definitionName: "website.components.text", visibleText: "Architecture & Spatial Design", textTruncated: false },
              { id: "block-cta", type: "1337", definitionName: "website.components.button", visibleText: "Get Started", textTruncated: false },
            ],
            blocksTruncated: false,
          },
        ],
        sectionsTruncated: false,
        sectionCount: 1,
      },
    ],
    pageHierarchy: [{ parentId: null, childIds: ["page-home"] }],
    navigation: { groups: [{ group: "main_navigation", label: "Main Navigation", pageCount: 1, pageIds: ["page-home"] }] },
    design: { colorThemes: null, inspected: false, error: "Not inspected" },
    responsive: { desktop: null, tablet: null, mobile: null, inspected: false, error: "Not inspected" },
    screenshots: [],
    completeness: "complete",
    failedPages: [],
    truncatedPages: [],
    unknownFields: ["color_themes", "responsive_behavior", "typography", "button_styles", "header_footer", "seo_metadata", "image_inventory"],
    source: "live_browser_inspection",
    confidence: "high",
  };
}

test("generateEditPlan creates plan for edit_text operation", () => {
  const understanding = createMockUnderstanding();
  const targetResolution = createMockTargetResolution();

  const plan = generateEditPlan(
    understanding,
    targetResolution,
    'edit the homepage hero heading to "A sharper headline"',
  );

  assert.strictEqual(plan.steps.length, 1);
  assert.strictEqual(plan.steps[0].action, "edit_text");
  assert.strictEqual(plan.steps[0].target.pageId, "page-home");
  assert.strictEqual(plan.steps[0].target.sectionId, "section-hero");
  assert.strictEqual(plan.steps[0].target.blockId, "block-heading");
  assert.ok(plan.steps[0].supported);
  assert.ok(plan.totalEstimatedBrowserActions > 0);
  assert.ok(plan.requiredApprovals.length > 0);
  assert.ok(plan.requiredApprovals.some((a) => a.scope === "content.block.edit"));
  assert.ok(plan.requiredApprovals.some((a) => a.scope === "content.save"));
  const contract = capabilityRegistry.getWorkflowOperation(
    "squarespace",
    "edit_text",
    "editPlanAction",
  );
  assert.ok(contract);
  assert.deepEqual(plan.steps[0]!.requiredScopes, contract.approvalScopes);
});

test("generateEditPlan marks Button editing unsupported until its editor is verified", () => {
  const understanding = createMockUnderstanding();
  const targetResolution = createMockTargetResolution({
    primaryTarget: {
      ...createMockTargetResolution().primaryTarget!,
      blockPurpose: "button_primary",
      blockId: "block-cta",
    },
  });

  const plan = generateEditPlan(understanding, targetResolution, "change the hero button text");

  assert.strictEqual(plan.steps.length, 1);
  assert.strictEqual(plan.steps[0].action, "edit_button");
  assert.strictEqual(plan.steps[0].target.blockId, "block-cta");
  assert.equal(plan.steps[0].supported, false);
  assert.match(plan.steps[0].limitation ?? "", /not connected to a verified/);
  assert.equal(plan.requiredApprovals.length, 0);
});

test("generateEditPlan creates plan for create_section operation", () => {
  const understanding = createMockUnderstanding();
  const targetResolution = createMockTargetResolution({
    primaryTarget: {
      pageId: "page-home",
      pageName: "Home",
      pagePurpose: "homepage",
      sectionPurpose: "hero",
      confidence: 0.9,
      evidence: ["root_url", "hero"],
      reason: 'Page "Home" (homepage, confidence 95%)',
    },
  });

  const plan = generateEditPlan(
    understanding,
    targetResolution,
    'add a new hero section with "Portfolio introduction"',
  );

  assert.strictEqual(plan.steps.length, 1);
  assert.strictEqual(plan.steps[0].action, "create_section");
  assert.ok(plan.steps[0].supported);
});

test("generateEditPlan marks section styling unsupported until theme controls are verified", () => {
  const understanding = createMockUnderstanding();
  const targetResolution = createMockTargetResolution({
    primaryTarget: {
      pageId: "page-home",
      pageName: "Home",
      pagePurpose: "homepage",
      sectionId: "section-hero",
      sectionPurpose: "hero",
      blockId: undefined,
      blockPurpose: undefined,
      confidence: 0.9,
      evidence: ["root_url", "hero"],
      reason: 'Page "Home" (homepage, confidence 95%); Section section-hero (hero, confidence 80%)',
    },
  });

  const plan = generateEditPlan(understanding, targetResolution, "style the hero section with dark theme");

  assert.strictEqual(plan.steps.length, 1);
  assert.strictEqual(plan.steps[0].action, "style_section");
  assert.equal(plan.steps[0].supported, false);
  assert.match(plan.steps[0].limitation ?? "", /not connected to a verified/);
});

test("generateEditPlan reports unsupported operations", () => {
  const understanding = createMockUnderstanding();
  const targetResolution = createMockTargetResolution();

  const plan = generateEditPlan(understanding, targetResolution, "move the hero section blocks around");

  assert.ok(plan.unsupportedOperations.length > 0);
  assert.ok(plan.unsupportedOperations.some((op) => op.includes("move_block") || op.includes("Unknown")));
});

test("generateEditPlan warns on ambiguous target", () => {
  const understanding = createMockUnderstanding();
  const targetResolution = createMockTargetResolution({
    isAmbiguous: true,
    ambiguityReason: "Multiple similar matches",
    requiresClarification: true,
    clarificationQuestions: ["Which page?"],
  });

  const plan = generateEditPlan(understanding, targetResolution, "edit the page");

  assert.ok(plan.warnings.some((w) => w.includes("Ambiguous")));
  assert.ok(plan.warnings.some((w) => w.includes("Clarification")));
});

test("generateEditPlan returns empty steps when no target", () => {
  const understanding = createMockUnderstanding();
  const targetResolution = createMockTargetResolution({
    primaryTarget: null,
    candidates: [],
    isAmbiguous: true,
    ambiguityReason: "No matches",
    requiresClarification: true,
  });

  const plan = generateEditPlan(understanding, targetResolution, "xyz");

  assert.strictEqual(plan.steps.length, 0);
  assert.ok(plan.warnings.some((w) => w.includes("No target")));
});

test("generateCapabilityReport includes supported operations", () => {
  const understanding = createMockUnderstanding();
  const map = createMockWebsiteMap();

  const report = generateCapabilityReport(understanding, map);

  assert.ok(report.supportedOperations.length > 0);
  const editTextOp = report.supportedOperations.find((o) => o.operation === "edit_text");
  assert.ok(editTextOp);
  assert.ok(editTextOp.scopes.includes("content.block.edit"));
  assert.ok(editTextOp.scopes.includes("content.save"));
});

test("generateCapabilityReport includes unsupported operations", () => {
  const understanding = createMockUnderstanding();
  const map = createMockWebsiteMap();

  const report = generateCapabilityReport(understanding, map);

  assert.ok(report.unsupportedOperations.length > 0);
  const moveBlockOp = report.unsupportedOperations.find((o) => o.operation === "move_block");
  assert.ok(moveBlockOp);
  assert.ok(moveBlockOp.reason.length > 0);
  assert.equal(moveBlockOp.status, "UNSUPPORTED_OR_RESTRICTED");
});

test("generateEditPlan does not invent placeholder content when text is missing", () => {
  const plan = generateEditPlan(
    createMockUnderstanding(),
    createMockTargetResolution(),
    "edit the homepage hero heading",
  );

  assert.equal(plan.steps.length, 0);
  assert.ok(plan.unsupportedOperations.some((operation) => /missing required text/.test(operation)));
  assert.ok(!JSON.stringify(plan).includes("New Text Block"));
});

test("generateCapabilityReport counts editable elements", () => {
  const understanding = createMockUnderstanding();
  const map = createMockWebsiteMap();

  const report = generateCapabilityReport(understanding, map);

  assert.ok(report.editableElements.pages > 0);
  assert.ok(report.editableElements.sections >= 0);
  assert.ok(report.editableElements.blocks >= 0);
});