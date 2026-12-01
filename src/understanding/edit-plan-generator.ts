import { randomUUID } from "node:crypto";
import { capabilityRegistry } from "../capabilities/capability-registry.js";
import type { CmsId, RegisteredWorkflowOperation } from "../capabilities/capability-types.js";
import type {
  WebsiteUnderstanding,
  TargetResolutionResult,
  TargetCandidate,
  EditPlan,
  EditPlanStep,
  CapabilityReport,
  SemanticSection,
} from "./semantic-types.js";
import type { WebsiteMap } from "../reconnaissance/reconnaissance-types.js";

function isImplemented(contract: RegisteredWorkflowOperation): boolean {
  return contract.executable &&
    (contract.status === "IMPLEMENTED_AND_TESTED" ||
      contract.status === "IMPLEMENTED_BUT_UNVERIFIED");
}

function estimateBrowserActions(operation: string): number {
  const estimates: Record<string, number> = {
    edit_text: 8,
    create_section: 15,
    add_block: 12,
  };
  return estimates[operation] ?? 10;
}

function findMatchingOperation(
  target: TargetCandidate,
  request: string,
): string | null {
  const normalized = request.toLowerCase();
  const wantsEdit = /\b(edit|change|update|modify|revise|rewrite|redesign)\b/.test(normalized);
  const wantsCreate = /\b(create|add|new|build|make)\b/.test(normalized);
  const wantsStyle = /\b(style|color|font|appearance|layout)\b/.test(normalized);

  if (wantsEdit || wantsStyle) {
    if (target.blockPurpose === "button_primary" || target.blockPurpose === "button_secondary") {
      return "edit_button";
    }
    if (wantsStyle && target.sectionPurpose && !target.blockId) {
      return "style_section";
    }
    if (
      target.blockPurpose === "heading" ||
      target.blockPurpose === "subheading" ||
      target.blockPurpose === "body_text"
    ) {
      return "edit_text";
    }
  }

  if (wantsCreate) {
    if (/\btext block\b/.test(normalized) && target.sectionId) {
      return "add_block";
    }
    if (target.sectionPurpose === "hero" || /\bsection\b/.test(normalized)) {
      return "create_section";
    }
  }
  return null;
}

function targetMatchesContract(
  target: TargetCandidate,
  contract: RegisteredWorkflowOperation,
): boolean {
  switch (contract.targetType) {
    case "website":
    case "page":
      return Boolean(target.pageId);
    case "home_page":
      return target.pagePurpose === "homepage";
    case "section":
      return Boolean(target.sectionId);
    case "native_text_block":
      return Boolean(target.blockId && target.blockIsEditable);
    case "button_block":
      return Boolean(
        target.blockId &&
        (target.blockPurpose === "button_primary" ||
          target.blockPurpose === "button_secondary"),
      );
    case "image_block":
      return Boolean(target.blockId && target.blockPurpose === "image");
    case "block":
      return Boolean(target.blockId);
    case "site":
      return Boolean(target.pageId);
    case "product":
    case "inventory":
    case "order":
    case "discount":
      return false;
  }
}

function missingTargetInputs(
  target: TargetCandidate,
  contract: RegisteredWorkflowOperation,
  payload: Record<string, unknown>,
): string[] {
  return contract.requiredInputs.filter((input) => {
    if (input === "page_id") return !target.pageId.trim();
    if (input === "section_id") return !target.sectionId?.trim();
    if (input === "block_id") return !target.blockId?.trim();
    if (input === "text") {
      return typeof payload.text !== "string" || payload.text.trim().length === 0;
    }
    return true;
  });
}

function buildPayload(
  operation: string,
  target: TargetCandidate,
  request: string,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    pageId: target.pageId,
    ...(target.sectionId ? { sectionId: target.sectionId } : {}),
    ...(target.blockId ? { blockId: target.blockId } : {}),
  };
  const text = extractNewText(request);
  if (text) payload.text = text;
  if (operation === "edit_button" && text) payload.label = text;
  if (operation === "style_section") {
    const theme = extractTheme(request);
    if (theme) payload.theme = theme;
  }
  return payload;
}

function extractNewText(request: string): string | undefined {
  const match = request.match(
    /(?:to|as|with|text|content)\s*[:=]?\s*["']([^"']+)["']/i,
  );
  return match?.[1]?.trim() || undefined;
}

function extractTheme(request: string): string | undefined {
  const themes = ["light", "dark", "dark-bold", "bright", "bright-inverse", "black"];
  return themes.find((theme) => request.toLowerCase().includes(theme));
}

function emptyPlan(
  understanding: WebsiteUnderstanding,
  targetResolution: TargetResolutionResult,
  naturalLanguageRequest: string,
  warnings: string[],
  unsupportedOperations: string[] = [],
): EditPlan {
  return {
    planId: randomUUID(),
    websiteId: understanding.websiteId,
    naturalLanguageRequest,
    targetResolution,
    steps: [],
    totalEstimatedBrowserActions: 0,
    requiredApprovals: [],
    warnings,
    unsupportedOperations,
    createdAt: new Date().toISOString(),
  };
}

export function generateEditPlan(
  understanding: WebsiteUnderstanding,
  targetResolution: TargetResolutionResult,
  naturalLanguageRequest: string,
  cms: CmsId = "squarespace",
): EditPlan {
  if (!targetResolution.primaryTarget) {
    return emptyPlan(
      understanding,
      targetResolution,
      naturalLanguageRequest,
      ["No target could be resolved from the request"],
    );
  }
  if (targetResolution.isAmbiguous || targetResolution.requiresClarification) {
    return emptyPlan(
      understanding,
      targetResolution,
      naturalLanguageRequest,
      [
        `Ambiguous target: ${targetResolution.ambiguityReason ?? "clarification is required before execution."}`,
        "Clarification is required before execution.",
        ...(targetResolution.clarificationQuestions ?? []),
      ],
    );
  }

  const target = targetResolution.primaryTarget;
  const operation = findMatchingOperation(target, naturalLanguageRequest);
  if (!operation) {
    return emptyPlan(
      understanding,
      targetResolution,
      naturalLanguageRequest,
      ["No declared editing operation matches the request and resolved target."],
      ["Unknown operation for this target"],
    );
  }

  const contract = capabilityRegistry.getWorkflowOperation(cms, operation, "editPlanAction");
  if (!contract) {
    return emptyPlan(
      understanding,
      targetResolution,
      naturalLanguageRequest,
      [`No ${cms} capability contract is declared for "${operation}".`],
      [`${operation}: capability is unknown and cannot be executed`],
    );
  }

  const payload = buildPayload(operation, target, naturalLanguageRequest);
  const missingInputs = missingTargetInputs(target, contract, payload);
  if (missingInputs.includes("text")) {
    return emptyPlan(
      understanding,
      targetResolution,
      naturalLanguageRequest,
      ["Provide the exact text content in quotes before this operation can be planned."],
      [`${operation}: missing required text content`],
    );
  }

  const targetMatches = targetMatchesContract(target, contract);
  const supported = isImplemented(contract) && targetMatches && missingInputs.length === 0;
  const limitation = !targetMatches
    ? `The resolved target is not a ${contract.targetType} supported by this operation.`
    : missingInputs.length > 0
      ? `The resolved target is missing required input(s): ${missingInputs.join(", ")}.`
      : contract.limitations[0] ??
        (contract.status === "IMPLEMENTED_BUT_UNVERIFIED"
          ? "Implemented and fixture-tested; live CMS behavior has not been verified."
          : undefined);
  const step: EditPlanStep = {
    id: randomUUID(),
    order: 1,
    action: operation as EditPlanStep["action"],
    target: {
      pageId: target.pageId,
      ...(target.sectionId ? { sectionId: target.sectionId } : {}),
      ...(target.blockId ? { blockId: target.blockId } : {}),
    },
    description: `${operation.replaceAll("_", " ")} on ${target.pageName}${target.sectionPurpose ? ` > ${target.sectionPurpose}` : ""}${target.blockPurpose ? ` > ${target.blockPurpose}` : ""}`,
    payload,
    requiredScopes: supported ? [...contract.approvalScopes] : [],
    estimatedBrowserActions: supported ? estimateBrowserActions(operation) : 0,
    supported,
    ...(limitation ? { limitation } : {}),
  };
  const requiredApprovals = [...new Set(step.requiredScopes)].map((scope) => ({
    scope,
    description: `Approval required for ${scope.replaceAll(".", " ")}`,
  }));
  const warnings = contract.liveVerification === "not_live_verified"
    ? ["The operation is implemented and fixture-tested but has not been verified against a live CMS account."]
    : [];
  const unsupportedOperations = supported
    ? []
    : [`${operation}: ${limitation ?? "The capability contract does not permit execution."}`];

  return {
    planId: randomUUID(),
    websiteId: understanding.websiteId,
    naturalLanguageRequest,
    targetResolution,
    steps: [step],
    totalEstimatedBrowserActions: step.estimatedBrowserActions,
    requiredApprovals,
    warnings,
    unsupportedOperations,
    createdAt: new Date().toISOString(),
  };
}

export function generateCapabilityReport(
  understanding: WebsiteUnderstanding,
  _map: WebsiteMap,
  cms: CmsId = "squarespace",
): CapabilityReport {
  const editablePages = understanding.pages.filter((page) =>
    page.type === "page" && page.url).length;
  const sections = understanding.pages.flatMap((page) =>
    page.sections as SemanticSection[]);
  const editableSections = sections.filter((section) =>
    section.layout === "fluid_engine").length;
  const editableBlocks = sections.flatMap((section) => section.blockPurposes)
    .filter((block) => block.isEditable).length;
  const editPlanOperations = capabilityRegistry.getWorkflowOperationsForCms(cms)
    .filter((operation) => operation.editPlanAction !== undefined);
  const supportedOperations = editPlanOperations
    .filter(isImplemented)
    .map((operation) => ({
      operation: operation.editPlanAction!,
      status: operation.status,
      scopes: [...operation.approvalScopes],
      targetType: operation.targetType,
      requiredInputs: [...operation.requiredInputs],
      verificationStrategy: operation.verificationStrategy,
      recoveryStrategy: operation.recoveryStrategy,
      liveVerification: operation.liveVerification,
      limitations: [...operation.limitations],
    }));
  const unsupportedOperations = editPlanOperations
    .filter((operation) => !isImplemented(operation))
    .map((operation) => ({
      operation: operation.editPlanAction!,
      status: operation.status,
      reason: operation.limitations[0] ??
        `Operation status is ${operation.status}; it is not executable.`,
    }));

  return {
    websiteId: understanding.websiteId,
    supportedOperations,
    unsupportedOperations,
    editableElements: {
      pages: editablePages,
      sections: editableSections,
      blocks: editableBlocks,
    },
    generatedAt: new Date().toISOString(),
  };
}
