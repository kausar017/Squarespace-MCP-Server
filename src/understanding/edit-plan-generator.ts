import { randomUUID } from "node:crypto";
import type {
  WebsiteUnderstanding,
  TargetResolutionResult,
  TargetCandidate,
  EditPlan,
  EditPlanStep,
  PagePurpose,
  SectionPurpose,
  BlockPurpose,
  CapabilityReport,
  SemanticSection,
} from "./semantic-types.js";
import type { WebsiteMap } from "../reconnaissance/reconnaissance-types.js";

const SUPPORTED_EDIT_OPERATIONS = [
  {
    operation: "edit_text",
    scopes: ["content.block.edit", "content.save"],
    targets: [
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "hero" as SectionPurpose, blockPurpose: "heading" as BlockPurpose },
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "hero" as SectionPurpose, blockPurpose: "subheading" as BlockPurpose },
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "hero" as SectionPurpose, blockPurpose: "body_text" as BlockPurpose },
      { pagePurpose: "about" as PagePurpose, sectionPurpose: "text_content" as SectionPurpose, blockPurpose: "body_text" as BlockPurpose },
      { pagePurpose: "services" as PagePurpose, sectionPurpose: "features" as SectionPurpose, blockPurpose: "heading" as BlockPurpose },
      { pagePurpose: "contact" as PagePurpose, sectionPurpose: "contact_form" as SectionPurpose, blockPurpose: "form_field" as BlockPurpose },
    ],
    limitations: ["Only native Text blocks are editable", "Code/embed blocks cannot be edited via this tool"],
  },
  {
    operation: "edit_button",
    scopes: ["content.block.edit", "content.save"],
    targets: [
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "hero" as SectionPurpose, blockPurpose: "button_primary" as BlockPurpose },
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "hero" as SectionPurpose, blockPurpose: "button_secondary" as BlockPurpose },
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "cta_banner" as SectionPurpose, blockPurpose: "button_primary" as BlockPurpose },
    ],
    limitations: ["Button text and destination can be edited", "Button variant (primary/secondary) is set by section theme"],
  },
  {
    operation: "create_section",
    scopes: ["content.section.create", "content.save"],
    targets: [
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "hero" as SectionPurpose, blockPurpose: "custom" as BlockPurpose },
    ],
    limitations: ["Can only add blank sections at bottom of page", "Section theme limited to available presets"],
  },
  {
    operation: "add_text_block",
    scopes: ["content.block.create", "content.save"],
    targets: [
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "hero" as SectionPurpose, blockPurpose: "heading" as BlockPurpose },
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "hero" as SectionPurpose, blockPurpose: "subheading" as BlockPurpose },
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "hero" as SectionPurpose, blockPurpose: "body_text" as BlockPurpose },
    ],
    limitations: ["Only native Text blocks supported", "Max 500 characters per block"],
  },
  {
    operation: "style_section",
    scopes: ["content.section.create", "content.save"],
    targets: [
      { pagePurpose: "homepage" as PagePurpose, sectionPurpose: "hero" as SectionPurpose, blockPurpose: "custom" as BlockPurpose },
    ],
    limitations: ["Limited to Squarespace section theme presets", "Custom CSS not supported"],
  },
] as const;

const UNSUPPORTED_OPERATIONS = [
  {
    operation: "edit_image",
    reason: "Image block editing (replacement, alt text, cropping) not verified in editor",
    workaround: "Delete and re-add image block with new asset",
  },
  {
    operation: "edit_video",
    reason: "Video block editing not verified in editor",
    workaround: "Delete and re-add video block with new URL",
  },
  {
    operation: "move_block",
    reason: "Drag-and-drop block reordering not verified",
    workaround: "Delete and recreate blocks in desired order",
  },
  {
    operation: "delete_block",
    reason: "Block deletion not verified; may leave gaps",
    workaround: "Edit block content to empty or hide section",
  },
  {
    operation: "custom_css",
    reason: "Custom CSS injection not supported",
    workaround: "Use Squarespace Design panel for global styles",
  },
  {
    operation: "responsive_layout_edit",
    reason: "Per-element responsive positioning not verified",
    workaround: "Use section-level mobile preview only",
  },
  {
    operation: "publish_changes",
    reason: "Publish requires separate explicit authorization and is not inferred",
    workaround: "Use content.save scope then manually publish in Squarespace",
  },
] as const;

function estimateBrowserActions(operation: string): number {
  const estimates: Record<string, number> = {
    edit_text: 8,
    edit_button: 10,
    create_section: 15,
    add_text_block: 12,
    style_section: 8,
  };
  return estimates[operation] || 10;
}

function findMatchingOperation(
  target: TargetCandidate,
  intent: string
): { operation: string; supported: boolean; limitation?: string } | null {
  const normalizedIntent = intent.toLowerCase();

  if (normalizedIntent.includes("edit") || normalizedIntent.includes("change") || normalizedIntent.includes("update") || normalizedIntent.includes("redesign") || normalizedIntent.includes("style")) {
    if (target.blockPurpose === "heading" || target.blockPurpose === "subheading" || target.blockPurpose === "body_text") {
      return { operation: "edit_text", supported: true };
    }
    if (target.blockPurpose === "button_primary" || target.blockPurpose === "button_secondary") {
      return { operation: "edit_button", supported: true };
    }
    if (target.sectionPurpose && !target.blockPurpose) {
      return { operation: "style_section", supported: true, limitation: "Limited to theme presets" };
    }
  }

  if (normalizedIntent.includes("create") || normalizedIntent.includes("add") || normalizedIntent.includes("new")) {
    if (target.sectionPurpose === "hero") {
      return { operation: "create_section", supported: true };
    }
    if (target.blockPurpose === "heading" || target.blockPurpose === "subheading" || target.blockPurpose === "body_text") {
      return { operation: "add_text_block", supported: true };
    }
  }

  return null;
}

export function generateEditPlan(
  understanding: WebsiteUnderstanding,
  targetResolution: TargetResolutionResult,
  naturalLanguageRequest: string
): EditPlan {
  const intent = naturalLanguageRequest.toLowerCase();
  const target = targetResolution.primaryTarget;

  if (!target) {
    return {
      planId: randomUUID(),
      websiteId: understanding.websiteId,
      naturalLanguageRequest,
      targetResolution,
      steps: [],
      totalEstimatedBrowserActions: 0,
      requiredApprovals: [],
      warnings: ["No target could be resolved from the request"],
      unsupportedOperations: [],
      createdAt: new Date().toISOString(),
    };
  }

  const matchingOp = findMatchingOperation(target, intent);
  const steps: EditPlanStep[] = [];
  let stepOrder = 1;

  if (matchingOp) {
    const supportedOp = SUPPORTED_EDIT_OPERATIONS.find((o) => o.operation === matchingOp.operation);
    const step: EditPlanStep = {
      id: randomUUID(),
      order: stepOrder++,
      action: matchingOp.operation as EditPlanStep["action"],
      target: {
        pageId: target.pageId,
        sectionId: target.sectionId ?? undefined,
        blockId: target.blockId ?? undefined,
      },
      description: `${matchingOp.operation.replace("_", " ")} on ${target.pageName}${target.sectionPurpose ? ` > ${target.sectionPurpose}` : ""}${target.blockPurpose ? ` > ${target.blockPurpose}` : ""}`,
      payload: buildPayload(matchingOp.operation, target, naturalLanguageRequest),
      requiredScopes: [...(supportedOp?.scopes || [])],
      estimatedBrowserActions: estimateBrowserActions(matchingOp.operation),
      supported: matchingOp.supported,
      limitation: matchingOp.limitation,
    };
    steps.push(step);
  }

  const totalActions = steps.reduce((sum, s) => sum + s.estimatedBrowserActions, 0);
  const requiredApprovals = [...new Set(steps.flatMap((s) => s.requiredScopes))].map((scope) => ({
    scope,
    description: `Approval required for ${scope.replace(".", " ")}`,
  }));

  const warnings: string[] = [];
  const unsupportedOps: string[] = [];

  if (targetResolution.isAmbiguous) {
    warnings.push(`Ambiguous target: ${targetResolution.ambiguityReason}`);
  }
  if (targetResolution.requiresClarification) {
    warnings.push("Clarification recommended before proceeding");
  }
  if (!matchingOp) {
    warnings.push("No supported editing operation matches the request");
    unsupportedOps.push("Unknown operation for this target");
  }
  if (matchingOp && !matchingOp.supported) {
    unsupportedOps.push(`${matchingOp.operation}: ${matchingOp.limitation}`);
  }

  for (const unsupported of UNSUPPORTED_OPERATIONS) {
    if (intent.includes(unsupported.operation.replace("_", " "))) {
      unsupportedOps.push(`${unsupported.operation}: ${unsupported.reason}`);
    }
  }

  return {
    planId: randomUUID(),
    websiteId: understanding.websiteId,
    naturalLanguageRequest,
    targetResolution,
    steps,
    totalEstimatedBrowserActions: totalActions,
    requiredApprovals,
    warnings,
    unsupportedOperations: unsupportedOps,
    createdAt: new Date().toISOString(),
  };
}

function buildPayload(operation: string, target: TargetCandidate, request: string): Record<string, unknown> {
  const base = {
    websiteId: target.pageId,
    pageId: target.pageId,
    sectionId: target.sectionId,
    blockId: target.blockId,
  };

  switch (operation) {
    case "edit_text":
      return { ...base, text: extractNewText(request) || "New text content" };
    case "edit_button":
      return { ...base, label: extractButtonLabel(request) || "New Label", destination: extractDestination(request) };
    case "create_section":
      return { ...base, text: extractSectionText(request) || "New Section", backgroundColor: "#FFFFFF", textColor: "#000000" };
    case "add_text_block":
      return { ...base, text: extractNewText(request) || "New Text Block" };
    case "style_section":
      return { ...base, theme: extractTheme(request) };
    default:
      return base;
  }
}

function extractNewText(request: string): string | undefined {
  const patterns = [
    /(?:to|with|text)\s+["']([^"']+)["']/i,
    /(?:to|with|text)\s+([^,.]+)/i,
  ];
  for (const pattern of patterns) {
    const match = request.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

function extractButtonLabel(request: string): string | undefined {
  const patterns = [
    /(?:label|text)\s+["']([^"']+)["']/i,
    /(?:to|label)\s+([^,.]+)/i,
  ];
  for (const pattern of patterns) {
    const match = request.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

function extractDestination(request: string): string | undefined {
  const patterns = [
    /(?:to|url|link|destination)\s+["']([^"']+)["']/i,
    /(?:to|url|link|destination)\s+(\S+)/i,
  ];
  for (const pattern of patterns) {
    const match = request.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

function extractSectionText(request: string): string | undefined {
  const patterns = [
    /(?:with|text|content)\s+["']([^"']+)["']/i,
    /(?:with|text|content)\s+([^,.]+)/i,
  ];
  for (const pattern of patterns) {
    const match = request.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

function extractTheme(request: string): string | undefined {
  const themes = ["light", "dark", "dark-bold", "bright", "bright-inverse", "black"];
  for (const theme of themes) {
    if (request.toLowerCase().includes(theme)) return theme;
  }
  return undefined;
}

export function generateCapabilityReport(understanding: WebsiteUnderstanding, map: WebsiteMap): CapabilityReport {
  const editablePages = understanding.pages.filter((p) => p.type === "page" && p.url).length;
  const editableSections = understanding.pages.flatMap((p) => p.sections as SemanticSection[]).filter((s) => s.layout === "fluid_engine").length;
  const editableBlocks = understanding.pages.flatMap((p) => (p.sections as SemanticSection[]).flatMap((s) => s.blockPurposes)).filter((b) => b.isEditable).length;

  return {
    websiteId: understanding.websiteId,
    supportedOperations: SUPPORTED_EDIT_OPERATIONS.map((op) => ({
      operation: op.operation,
      scopes: [...op.scopes],
      targets: [...op.targets],
      limitations: [...op.limitations],
    })),
    unsupportedOperations: UNSUPPORTED_OPERATIONS.map((op) => ({
      operation: op.operation,
      reason: op.reason,
      workaround: op.workaround,
    })),
    editableElements: {
      pages: editablePages,
      sections: editableSections,
      blocks: editableBlocks,
    },
    generatedAt: new Date().toISOString(),
  };
}