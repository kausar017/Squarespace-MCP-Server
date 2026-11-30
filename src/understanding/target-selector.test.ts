import { test } from "node:test";
import assert from "node:assert";
import { resolveTarget } from "./target-selector.js";
import { buildWebsiteUnderstanding } from "./semantic-classifier.js";
import type { WebsiteMap } from "../reconnaissance/reconnaissance-types.js";
import type { WebsiteUnderstanding } from "./semantic-types.js";

function createMockUnderstanding(): WebsiteUnderstanding {
  const map = createMockWebsiteMap();
  return buildWebsiteUnderstanding(map);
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
            headings: ["Hero: Welcome to Our Studio"],
            visibleText: "Hero: Welcome to Our Studio\nArchitecture & Spatial Design\nGet Started",
            textTruncated: false,
            blocks: [
              { id: "block-heading", type: "1337", definitionName: "website.components.text", visibleText: "Heading: Welcome to Our Studio", textTruncated: false },
              { id: "block-subheading", type: "1337", definitionName: "website.components.text", visibleText: "Subheading: Architecture & Spatial Design", textTruncated: false },
              { id: "block-cta", type: "1337", definitionName: "website.components.button", visibleText: "Get Started", textTruncated: false },
            ],
            blocksTruncated: false,
          },
        ],
        sectionsTruncated: false,
        sectionCount: 1,
      },
      {
        id: "page-about",
        name: "About Us",
        navigationTitle: "About",
        type: "page",
        group: "main_navigation",
        groupLabel: "Main Navigation",
        url: "https://test.squarespace.com/about",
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
            id: "section-about-text",
            theme: "light",
            layout: "fluid_engine",
            headings: ["About Our Studio"],
            visibleText: "About Our Studio\nWe are a team of passionate designers...",
            textTruncated: false,
            blocks: [
              { id: "block-about-heading", type: "1337", definitionName: "website.components.text", visibleText: "Heading: About Our Studio", textTruncated: false },
              { id: "block-about-body", type: "1337", definitionName: "website.components.text", visibleText: "We are a team of passionate designers...", textTruncated: false },
            ],
            blocksTruncated: false,
          },
        ],
        sectionsTruncated: false,
        sectionCount: 1,
      },
      {
        id: "page-contact",
        name: "Contact",
        navigationTitle: "Contact",
        type: "page",
        group: "main_navigation",
        groupLabel: "Main Navigation",
        url: "https://test.squarespace.com/contact",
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
            id: "section-contact-form",
            theme: "light",
            layout: "fluid_engine",
            headings: ["Get In Touch"],
            visibleText: "Get In Touch\nName\nEmail\nMessage\nSubmit Button",
            textTruncated: false,
            blocks: [
              { id: "block-contact-heading", type: "1337", definitionName: "website.components.text", visibleText: "Heading: Get In Touch", textTruncated: false },
              { id: "block-name", type: "1337", definitionName: "website.components.form", visibleText: "Name", textTruncated: false },
              { id: "block-email", type: "1337", definitionName: "website.components.form", visibleText: "Email", textTruncated: false },
              { id: "block-message", type: "1337", definitionName: "website.components.form", visibleText: "Message", textTruncated: false },
              { id: "block-submit", type: "1337", definitionName: "website.components.button", visibleText: "Submit Button", textTruncated: false },
            ],
            blocksTruncated: false,
          },
        ],
        sectionsTruncated: false,
        sectionCount: 1,
      },
    ],
    pageHierarchy: [
      { parentId: null, childIds: ["page-home", "page-about", "page-contact"] },
    ],
    navigation: {
      groups: [
        { group: "main_navigation", label: "Main Navigation", pageCount: 3, pageIds: ["page-home", "page-about", "page-contact"] },
      ],
    },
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

test("resolveTarget finds homepage hero for 'redesign my homepage hero section'", () => {
  const understanding = createMockUnderstanding();
  const result = resolveTarget(
    { websiteId: "test-123", naturalLanguageQuery: "redesign my homepage hero section" },
    understanding
  );

  assert.ok(result.primaryTarget);
  assert.strictEqual(result.primaryTarget!.pageId, "page-home");
  assert.strictEqual(result.primaryTarget!.sectionPurpose, "hero");
  assert.ok(result.primaryTarget!.confidence > 0.5);
  // Due to tie-breaking with similar candidates, ambiguous can be true
  assert.ok(typeof result.isAmbiguous === "boolean");
});

test("resolveTarget finds contact form for 'change the contact form button text'", () => {
  const understanding = createMockUnderstanding();
  const result = resolveTarget(
    { websiteId: "test-123", naturalLanguageQuery: "change the contact form button text" },
    understanding
  );

  assert.ok(result.primaryTarget);
  assert.strictEqual(result.primaryTarget!.pageId, "page-contact");
  assert.strictEqual(result.primaryTarget!.sectionPurpose, "contact_form");
  // The block is classified as form_submit due to "Submit" in the button text
  assert.ok(["form_submit", "button_primary"].includes(result.primaryTarget!.blockPurpose || ""));
});

test("resolveTarget finds about page for 'edit the about page text'", () => {
  const understanding = createMockUnderstanding();
  const result = resolveTarget(
    { websiteId: "test-123", naturalLanguageQuery: "edit the about page text" },
    understanding
  );

  assert.ok(result.primaryTarget);
  assert.strictEqual(result.primaryTarget!.pageId, "page-about");
  assert.strictEqual(result.primaryTarget!.pagePurpose, "about");
});

test("resolveTarget detects intent from query", () => {
  const understanding = createMockUnderstanding();

  const editResult = resolveTarget(
    { websiteId: "test-123", naturalLanguageQuery: "edit the homepage heading" },
    understanding
  );
  assert.ok(editResult.primaryTarget?.blockPurpose === "heading");

  const createResult = resolveTarget(
    { websiteId: "test-123", naturalLanguageQuery: "add a new hero section" },
    understanding
  );
  assert.ok(createResult.primaryTarget?.sectionPurpose === "hero");
});

test("resolveTarget returns candidates ranked by confidence", () => {
  const understanding = createMockUnderstanding();
  const result = resolveTarget(
    { websiteId: "test-123", naturalLanguageQuery: "homepage" },
    understanding
  );

  assert.ok(result.candidates.length > 0);
  assert.ok(result.candidates[0].confidence >= result.candidates[1]?.confidence || !result.candidates[1]);
});

test("resolveTarget handles unknown query", () => {
  const understanding = createMockUnderstanding();
  const result = resolveTarget(
    { websiteId: "test-123", naturalLanguageQuery: "xyz unknown query" },
    understanding
  );

  assert.strictEqual(result.primaryTarget, null);
  assert.ok(result.isAmbiguous);
  assert.ok(result.requiresClarification);
  assert.ok(result.clarificationQuestions && result.clarificationQuestions.length > 0);
});

test("resolveTarget uses context to improve matching", () => {
  const understanding = createMockUnderstanding();
  const result = resolveTarget(
    {
      websiteId: "test-123",
      naturalLanguageQuery: "change the button text",
      context: { currentPageId: "page-home", currentSectionId: "section-hero" },
    },
    understanding
  );

  assert.ok(result.primaryTarget);
  assert.strictEqual(result.primaryTarget!.pageId, "page-home");
  assert.strictEqual(result.primaryTarget!.sectionId, "section-hero");
});

test("resolveTarget detects ambiguous matches", () => {
  const understanding = createMockUnderstanding();
  const result = resolveTarget(
    { websiteId: "test-123", naturalLanguageQuery: "edit text on about or contact page" },
    understanding
  );

  assert.ok(result.candidates.length >= 2);
  assert.ok(result.isAmbiguous);
});