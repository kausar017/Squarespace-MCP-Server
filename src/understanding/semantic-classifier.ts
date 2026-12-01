import type {
  WebsiteMap,
  WebsiteMapPage,
  WebsiteMapSection,
  WebsiteMapBlock,
} from "../reconnaissance/reconnaissance-types.js";
import type {
  PagePurpose,
  SectionPurpose,
  BlockPurpose,
  SemanticPage,
  SemanticSection,
  SemanticBlock,
  WebsiteUnderstanding,
} from "./semantic-types.js";
import { isSquarespaceNativeTextBlock } from "../browser/squarespace-content-targets.js";

const PAGE_PURPOSE_KEYWORDS: Record<PagePurpose, string[]> = {
  homepage: ["home", "welcome", "landing", "index"],
  about: ["about", "about us", "our story", "who we are", "mission", "vision"],
  services: ["services", "what we do", "offerings", "solutions", "capabilities"],
  portfolio: ["portfolio", "work", "projects", "case studies", "gallery", "showcase"],
  projects: ["projects", "project", "case study", "case studies"],
  blog: ["blog", "news", "articles", "posts", "insights", "resources"],
  contact: ["contact", "get in touch", "contact us", "reach out"],
  pricing: ["pricing", "plans", "packages", "rates", "cost"],
  team: ["team", "our team", "staff", "people", "leadership"],
  testimonials: ["testimonials", "reviews", "clients say", "feedback"],
  faq: ["faq", "frequently asked", "questions", "help"],
  privacy_policy: ["privacy", "privacy policy", "data protection"],
  terms_of_service: ["terms", "terms of service", "terms of use", "legal"],
  "404": ["404", "not found", "page not found"],
  search: ["search", "search results"],
  custom: [],
};

const SECTION_PURPOSE_KEYWORDS: Record<SectionPurpose, string[]> = {
  hero: ["hero", "banner", "header", "intro", "headline", "welcome"],
  features: ["features", "capabilities", "functionality", "what we offer"],
  benefits: ["benefits", "advantages", "why choose", "value"],
  testimonials: ["testimonials", "reviews", "clients say", "feedback", "quotes"],
  pricing_table: ["pricing", "plans", "packages", "rates", "pricing table"],
  contact_form: ["contact", "form", "get in touch", "message us"],
  newsletter_signup: ["newsletter", "subscribe", "sign up", "email list", "updates"],
  team_members: ["team", "our team", "staff", "people", "leadership", "members"],
  portfolio_grid: ["portfolio", "projects", "work", "gallery", "showcase", "grid"],
  logo_bar: ["logos", "clients", "partners", "trusted by", "as seen in"],
  stats_counter: ["stats", "numbers", "metrics", "results", "achievements", "counter"],
  cta_banner: ["cta", "call to action", "sign up", "get started", "contact us", "banner"],
  video_embed: ["video", "watch", "play", "embed"],
  image_gallery: ["gallery", "images", "photos", "pictures", "carousel", "slider"],
  text_content: ["text", "content", "description", "about", "details"],
  divider: ["divider", "separator", "line", "hr"],
  spacer: ["spacer", "space", "padding", "margin"],
  custom: [],
};

const BLOCK_PURPOSE_KEYWORDS: Record<BlockPurpose, string[]> = {
  heading: ["heading", "headline", "title", "h1", "h2", "h3"],
  subheading: ["subheading", "subtitle", "subhead", "tagline"],
  body_text: ["paragraph", "text", "body", "description", "content", "p"],
  button_primary: ["primary", "cta", "main", "get started", "sign up", "buy", "contact", "send", "submit"],
  button_secondary: ["secondary", "learn more", "read more", "view", "explore"],
  image: ["image", "photo", "picture", "img", "picture"],
  video: ["video", "play", "watch", "embed"],
  icon: ["icon", "svg", "symbol"],
  form_field: ["input", "field", "email", "name", "message", "textarea", "select"],
  form_submit: ["submit", "send", "submit button", "form submit"],
  social_link: ["social", "facebook", "twitter", "instagram", "linkedin", "youtube"],
  navigation_link: ["nav", "menu", "link", "navigation"],
  logo: ["logo", "brand"],
  stat_number: ["number", "stat", "metric", "count", "percentage"],
  stat_label: ["label", "description", "stat label"],
  testimonial_quote: ["quote", "testimonial", "review", "feedback"],
  testimonial_author: ["author", "name", "client", "customer"],
  custom: [],
};

function classifyByKeywords(
  text: string,
  keywords: Record<string, string[]>,
  defaultValue: string
): { label: string; confidence: number; evidence: string[] } {
  const normalizedText = text.toLowerCase();
  let bestMatch = { label: defaultValue, confidence: 0, evidence: [] as string[] };

  for (const [label, keywordList] of Object.entries(keywords)) {
    const matches = keywordList.filter((kw) => normalizedText.includes(kw.toLowerCase()));
    if (matches.length > 0) {
      const confidence = Math.min(0.9, 0.3 + (matches.length * 0.15));
      if (confidence > bestMatch.confidence) {
        bestMatch = { label, confidence, evidence: matches };
      }
    }
  }

  return bestMatch;
}

function classifyPagePurpose(page: WebsiteMapPage): { purpose: PagePurpose; confidence: number; evidence: string[] } {
  const searchText = [
    page.name,
    page.navigationTitle,
    ...page.sections.flatMap((s) => [...s.headings, s.visibleText]),
    ...page.sections.flatMap((s) => s.blocks.map((b) => b.visibleText)),
  ].join(" ");

  const result = classifyByKeywords(searchText, PAGE_PURPOSE_KEYWORDS, "custom");

  if (page.url && new URL(page.url).pathname === "/") {
    return { purpose: "homepage", confidence: 0.95, evidence: ["root_url"] };
  }

  return { purpose: result.label as PagePurpose, confidence: result.confidence, evidence: result.evidence };
}

function classifySectionPurpose(section: WebsiteMapSection): { purpose: SectionPurpose; confidence: number; evidence: string[] } {
  const searchText = [
    ...section.headings,
    section.visibleText,
    ...section.blocks.map((b) => b.visibleText),
    section.theme || "",
    section.layout || "",
  ].join(" ");

  const result = classifyByKeywords(searchText, SECTION_PURPOSE_KEYWORDS, "custom");

  const visualEvidence: string[] = [];
  if (section.blocks.some((b) => b.definitionName?.includes("image"))) visualEvidence.push("has_images");
  if (section.blocks.some((b) => b.definitionName?.includes("video"))) visualEvidence.push("has_video");
  if (section.blocks.some((b) => b.definitionName?.includes("form"))) visualEvidence.push("has_form");
  if (section.blocks.some((b) => b.visibleText.toLowerCase().includes("button"))) visualEvidence.push("has_buttons");

  return { purpose: result.label as SectionPurpose, confidence: result.confidence, evidence: [...result.evidence, ...visualEvidence] };
}

function classifyBlockPurpose(block: WebsiteMapBlock, sectionPurpose: SectionPurpose): { purpose: BlockPurpose; confidence: number; evidence: string[]; isEditable: boolean; editableReason?: string } {
  const searchText = block.visibleText;

  const result = classifyByKeywords(searchText, BLOCK_PURPOSE_KEYWORDS, "custom");

  const contextEvidence: string[] = [];
  if (sectionPurpose === "hero" && result.label === "heading") contextEvidence.push("hero_context");
  if (sectionPurpose === "contact_form" && result.label === "form_field") contextEvidence.push("form_context");
  if (sectionPurpose === "testimonials" && result.label === "testimonial_quote") contextEvidence.push("testimonial_context");

  const isEditable = isSquarespaceNativeTextBlock(block);
  const editableReason = isEditable
    ? undefined
    : "Only identified native Text Blocks are editable by the current Squarespace adapter.";

  return {
    purpose: result.label as BlockPurpose,
    confidence: Math.min(0.9, result.confidence + (contextEvidence.length > 0 ? 0.1 : 0)),
    evidence: [...result.evidence, ...contextEvidence],
    isEditable,
    ...(editableReason ? { editableReason } : {}),
  } as { purpose: BlockPurpose; confidence: number; evidence: string[]; isEditable: boolean; editableReason?: string };
}

function analyzeVisualCharacteristics(section: WebsiteMapSection): SemanticSection["visualCharacteristics"] {
  return {
    hasImages: section.blocks.some((b) => b.definitionName?.toLowerCase().includes("image") || b.type === "image"),
    hasVideo: section.blocks.some((b) => b.definitionName?.toLowerCase().includes("video") || b.type === "video"),
    hasForm: section.blocks.some((b) => b.definitionName?.toLowerCase().includes("form") || b.type === "form"),
    hasButtons: section.blocks.some((b) => b.visibleText.toLowerCase().includes("button") || b.type === "button"),
    headingCount: section.headings.length,
    textLength: section.visibleText.length,
  };
}

export function buildWebsiteUnderstanding(map: WebsiteMap): WebsiteUnderstanding {
  const semanticPages: SemanticPage[] = map.pages.map((page) => {
    const pageClassification = classifyPagePurpose(page);
    const semanticSections: SemanticSection[] = page.sections.map((section) => {
      const sectionClassification = classifySectionPurpose(section);
      const semanticBlocks: SemanticBlock[] = section.blocks.map((block) => {
        const blockClassification = classifyBlockPurpose(block, sectionClassification.purpose);
        return {
          ...block,
          purpose: blockClassification.purpose,
          purposeConfidence: blockClassification.confidence,
          purposeEvidence: blockClassification.evidence,
          isEditable: blockClassification.isEditable,
          ...(blockClassification.editableReason ? { editableReason: blockClassification.editableReason } : {}),
        } as SemanticBlock;
      });
      return {
        ...section,
        purpose: sectionClassification.purpose,
        purposeConfidence: sectionClassification.confidence,
        purposeEvidence: sectionClassification.evidence,
        blockPurposes: semanticBlocks,
        visualCharacteristics: analyzeVisualCharacteristics(section),
      };
    });

    return {
      ...page,
      purpose: pageClassification.purpose,
      purposeConfidence: pageClassification.confidence,
      purposeEvidence: pageClassification.evidence,
      isHomepage: page.url !== null && new URL(page.url).pathname === "/",
      navigationDepth: page.parentPath.length,
      sections: semanticSections,
    };
  });

  const mainNav = map.navigation.groups.find((g) => g.group === "main_navigation")?.pageIds || [];
  const footerNav = map.navigation.groups.find((g) => g.group === "footer_navigation")?.pageIds || [];
  const notLinked = map.navigation.groups.find((g) => g.group === "not_linked")?.pageIds || [];

  return {
    websiteId: map.website.websiteId,
    websiteName: map.website.name,
    websiteUrl: map.website.url,
    inspectedAt: map.website.inspectedAt,
    pages: semanticPages,
    globalNavigation: {
      main: [...mainNav],
      footer: [...footerNav],
      notLinked: [...notLinked],
    },
    designSystem: {
      colorThemes: map.design.colorThemes ? Object.keys(map.design.colorThemes as object) : [],
      typographySamples: 0,
      buttonStyles: 0,
    },
    completeness: map.completeness,
    confidence: map.confidence,
    unknownFields: [...map.unknownFields],
  };
}

export function findHomepage(understanding: WebsiteUnderstanding): SemanticPage | undefined {
  return understanding.pages.find((p) => p.isHomepage) || understanding.pages.find((p) => p.purpose === "homepage");
}

export function findSectionsByPurpose(understanding: WebsiteUnderstanding, purpose: SectionPurpose): SemanticSection[] {
  const results: SemanticSection[] = [];
  for (const page of understanding.pages) {
    for (const section of page.sections as SemanticSection[]) {
      if (section.purpose === purpose) {
        results.push(section);
      }
    }
  }
  return results;
}

export function findBlocksByPurpose(understanding: WebsiteUnderstanding, purpose: BlockPurpose): SemanticBlock[] {
  const results: SemanticBlock[] = [];
  for (const page of understanding.pages) {
    for (const section of page.sections as SemanticSection[]) {
      for (const block of section.blockPurposes) {
        if (block.purpose === purpose) {
          results.push(block);
        }
      }
    }
  }
  return results;
}