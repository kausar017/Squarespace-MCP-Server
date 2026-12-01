import type { WebsiteMap, WebsiteMapPage, WebsiteMapSection, WebsiteMapBlock } from "../reconnaissance/reconnaissance-types.js";
import type {
  CapabilityStatus,
  OperationTargetType,
  OperationVerificationStrategy,
  RecoveryStrategy,
} from "../capabilities/capability-types.js";

export type PagePurpose =
  | "homepage"
  | "about"
  | "services"
  | "portfolio"
  | "projects"
  | "blog"
  | "contact"
  | "pricing"
  | "team"
  | "testimonials"
  | "faq"
  | "privacy_policy"
  | "terms_of_service"
  | "404"
  | "search"
  | "custom";

export type SectionPurpose =
  | "hero"
  | "features"
  | "benefits"
  | "testimonials"
  | "pricing_table"
  | "contact_form"
  | "newsletter_signup"
  | "team_members"
  | "portfolio_grid"
  | "logo_bar"
  | "stats_counter"
  | "cta_banner"
  | "video_embed"
  | "image_gallery"
  | "text_content"
  | "divider"
  | "spacer"
  | "custom";

export type BlockPurpose =
  | "heading"
  | "subheading"
  | "body_text"
  | "button_primary"
  | "button_secondary"
  | "image"
  | "video"
  | "icon"
  | "form_field"
  | "form_submit"
  | "social_link"
  | "navigation_link"
  | "logo"
  | "stat_number"
  | "stat_label"
  | "testimonial_quote"
  | "testimonial_author"
  | "custom";

export interface SemanticPage extends WebsiteMapPage {
  purpose: PagePurpose;
  purposeConfidence: number;
  purposeEvidence: string[];
  isHomepage: boolean;
  navigationDepth: number;
}

export interface SemanticSection extends WebsiteMapSection {
  purpose: SectionPurpose;
  purposeConfidence: number;
  purposeEvidence: string[];
  blockPurposes: SemanticBlock[];
  visualCharacteristics: {
    hasImages: boolean;
    hasVideo: boolean;
    hasForm: boolean;
    hasButtons: boolean;
    headingCount: number;
    textLength: number;
  };
}

export interface SemanticBlock extends WebsiteMapBlock {
  purpose: BlockPurpose;
  purposeConfidence: number;
  purposeEvidence: string[];
  isEditable: boolean;
  editableReason?: string;
}

export interface WebsiteUnderstanding {
  websiteId: string;
  websiteName: string;
  websiteUrl: string;
  inspectedAt: string;
  pages: SemanticPage[];
  globalNavigation: {
    main: string[];
    footer: string[];
    notLinked: string[];
  };
  designSystem: {
    colorThemes: string[];
    typographySamples: number;
    buttonStyles: number;
  };
  completeness: "complete" | "partial" | "failed";
  confidence: "high" | "medium" | "low";
  unknownFields: string[];
}

export interface TargetResolutionRequest {
  websiteId: string;
  naturalLanguageQuery: string;
  context?: {
    currentPageId?: string | undefined;
    currentSectionId?: string | undefined;
    userIntent?: "create" | "edit" | "delete" | "move" | "style" | "inspect";
  };
}

export interface TargetCandidate {
  pageId: string;
  pageName: string;
  pagePurpose: PagePurpose;
  sectionId?: string | undefined;
  sectionPurpose?: SectionPurpose | undefined;
  blockId?: string | undefined;
  blockPurpose?: BlockPurpose | undefined;
  blockPurposeConfidence?: number | undefined;
  blockIsEditable?: boolean | undefined;
  confidence: number;
  evidence: string[];
  reason: string;
}

export interface TargetResolutionResult {
  query: string;
  candidates: TargetCandidate[];
  primaryTarget: TargetCandidate | null;
  isAmbiguous: boolean;
  ambiguityReason?: string | undefined;
  requiresClarification: boolean;
  clarificationQuestions?: string[] | undefined;
}

export interface EditPlanStep {
  id: string;
  order: number;
  action: "create_section" | "edit_text" | "edit_button" | "edit_image" | "add_block" | "delete_block" | "move_block" | "style_section" | "style_block";
  target: {
    pageId: string;
    sectionId?: string | undefined;
    blockId?: string | undefined;
  };
  description: string;
  payload: Record<string, unknown>;
  requiredScopes: string[];
  estimatedBrowserActions: number;
  supported: boolean;
  limitation?: string | undefined;
  dependsOn?: string[] | undefined;
}

export interface EditPlan {
  planId: string;
  websiteId: string;
  naturalLanguageRequest: string;
  targetResolution: TargetResolutionResult;
  steps: EditPlanStep[];
  totalEstimatedBrowserActions: number;
  requiredApprovals: Array<{ scope: string; description: string }>;
  warnings: string[];
  unsupportedOperations: string[];
  createdAt: string;
}

export interface CapabilityReport {
  websiteId: string;
  supportedOperations: Array<{
    operation: string;
    status: CapabilityStatus;
    scopes: string[];
    targetType: OperationTargetType;
    requiredInputs: string[];
    verificationStrategy: OperationVerificationStrategy;
    recoveryStrategy: RecoveryStrategy;
    liveVerification: "verified" | "not_live_verified" | "not_applicable";
    limitations: string[];
  }>;
  unsupportedOperations: Array<{
    operation: string;
    status: CapabilityStatus;
    reason: string;
    workaround?: string;
  }>;
  editableElements: {
    pages: number;
    sections: number;
    blocks: number;
  };
  generatedAt: string;
}