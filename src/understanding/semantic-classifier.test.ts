import { test } from "node:test";
import assert from "node:assert";
import { buildWebsiteUnderstanding, findHomepage, findSectionsByPurpose, findBlocksByPurpose } from "./semantic-classifier.js";
import type { WebsiteMap } from "../src/reconnaissance/reconnaissance-types.js";

function createMockWebsiteMap(overrides: Partial<WebsiteMap> = {}): WebsiteMap {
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
          {
            id: "section-features",
            theme: "light",
            layout: "fluid_engine",
            headings: ["Features: Our Services"],
            visibleText: "Features: Our Services\nArchitecture\nInterior Design\nUrban Planning",
            textTruncated: false,
            blocks: [
              { id: "block-features-heading", type: "1337", definitionName: "website.components.text", visibleText: "Heading: Our Services", textTruncated: false },
              { id: "block-service-1", type: "1337", definitionName: "website.components.text", visibleText: "Architecture", textTruncated: false },
              { id: "block-service-2", type: "1337", definitionName: "website.components.text", visibleText: "Interior Design", textTruncated: false },
            ],
            blocksTruncated: false,
          },
        ],
        sectionsTruncated: false,
        sectionCount: 2,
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
            visibleText: "Get In Touch\nName\nEmail\nMessage\nSend",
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
    ...overrides,
  };
}

test("buildWebsiteUnderstanding classifies homepage correctly", () => {
  const map = createMockWebsiteMap();
  const understanding = buildWebsiteUnderstanding(map);

  assert.strictEqual(understanding.pages.length, 3);
  const homepage = findHomepage(understanding);
  assert.ok(homepage);
  assert.strictEqual(homepage?.id, "page-home");
  assert.strictEqual(homepage?.purpose, "homepage");
  assert.ok((homepage?.purposeConfidence || 0) > 0.9);
});

test("buildWebsiteUnderstanding classifies about page", () => {
  const map = createMockWebsiteMap();
  const understanding = buildWebsiteUnderstanding(map);

  const aboutPage = understanding.pages.find((p) => p.id === "page-about");
  assert.ok(aboutPage);
  assert.strictEqual(aboutPage?.purpose, "about");
});

test("buildWebsiteUnderstanding classifies contact page", () => {
  const map = createMockWebsiteMap();
  const understanding = buildWebsiteUnderstanding(map);

  const contactPage = understanding.pages.find((p) => p.id === "page-contact");
  assert.ok(contactPage);
  assert.strictEqual(contactPage?.purpose, "contact");
});

test("buildWebsiteUnderstanding classifies hero section", () => {
  const map = createMockWebsiteMap();
  const understanding = buildWebsiteUnderstanding(map);

  const homepage = findHomepage(understanding)!;
  const heroSection = homepage.sections.find((s) => s.id === "section-hero");
  assert.ok(heroSection);
  assert.strictEqual(heroSection.purpose, "hero");
  assert.ok((heroSection.purposeConfidence || 0) > 0.5);
});

test("buildWebsiteUnderstanding classifies features section", () => {
  const map = createMockWebsiteMap();
  const understanding = buildWebsiteUnderstanding(map);

  const homepage = findHomepage(understanding)!;
  const featuresSection = homepage.sections.find((s) => s.id === "section-features");
  assert.ok(featuresSection);
  assert.strictEqual(featuresSection.purpose, "features");
});

test("buildWebsiteUnderstanding classifies contact form section", () => {
  const map = createMockWebsiteMap();
  const understanding = buildWebsiteUnderstanding(map);

  const contactPage = understanding.pages.find((p) => p.id === "page-contact")!;
  const contactSection = contactPage.sections.find((s) => s.id === "section-contact-form");
  assert.ok(contactSection);
  assert.strictEqual(contactSection.purpose, "contact_form");
});

test("buildWebsiteUnderstanding classifies blocks in hero section", () => {
  const map = createMockWebsiteMap();
  const understanding = buildWebsiteUnderstanding(map);

  const homepage = findHomepage(understanding)!;
  const heroSection = homepage.sections.find((s) => s.id === "section-hero")!;

  const headingBlock = heroSection.blockPurposes.find((b) => b.id === "block-heading");
  assert.ok(headingBlock);
  assert.strictEqual(headingBlock.purpose, "heading");

  const subheadingBlock = heroSection.blockPurposes.find((b) => b.id === "block-subheading");
  assert.ok(subheadingBlock);
  assert.strictEqual(subheadingBlock.purpose, "subheading");

  const ctaBlock = heroSection.blockPurposes.find((b) => b.id === "block-cta");
  assert.ok(ctaBlock);
  assert.strictEqual(ctaBlock.purpose, "button_primary");
});

test("findSectionsByPurpose finds all hero sections", () => {
  const map = createMockWebsiteMap();
  const understanding = buildWebsiteUnderstanding(map);

  const heroSections = findSectionsByPurpose(understanding, "hero");
  assert.strictEqual(heroSections.length, 1);
  assert.strictEqual(heroSections[0].id, "section-hero");
});

test("findBlocksByPurpose finds all heading blocks", () => {
  const map = createMockWebsiteMap();
  const understanding = buildWebsiteUnderstanding(map);

  const headingBlocks = findBlocksByPurpose(understanding, "heading");
  assert.ok(headingBlocks.length >= 2);
});

test("understanding includes visual characteristics", () => {
  const map = createMockWebsiteMap();
  const understanding = buildWebsiteUnderstanding(map);

  const homepage = findHomepage(understanding)!;
  const heroSection = homepage.sections.find((s) => s.id === "section-hero")!;

  assert.ok(typeof heroSection.visualCharacteristics.hasImages === "boolean");
  assert.ok(typeof heroSection.visualCharacteristics.hasButtons === "boolean");
  assert.ok(typeof heroSection.visualCharacteristics.headingCount === "number");
  assert.ok(typeof heroSection.visualCharacteristics.textLength === "number");
});