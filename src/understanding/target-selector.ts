import type {
  WebsiteUnderstanding,
  SemanticPage,
  SemanticSection,
  SemanticBlock,
  TargetResolutionRequest,
  TargetResolutionResult,
  TargetCandidate,
  PagePurpose,
  SectionPurpose,
  BlockPurpose,
} from "./semantic-types.js";

const INTENT_KEYWORDS = {
  create: ["create", "add", "new", "build", "make"],
  edit: ["edit", "change", "update", "modify", "revise", "rewrite", "redesign"],
  delete: ["delete", "remove", "get rid of"],
  move: ["move", "reorder", "rearrange"],
  style: ["style", "design", "look", "appearance", "color", "font", "layout"],
  inspect: ["inspect", "view", "see", "check", "look at"],
};

const TARGET_KEYWORDS: Record<string, { pages: PagePurpose[]; sections: SectionPurpose[]; blocks: BlockPurpose[] }> = {
  hero: { pages: ["homepage"], sections: ["hero"], blocks: ["heading", "subheading", "button_primary"] },
  "hero section": { pages: ["homepage"], sections: ["hero"], blocks: [] },
  homepage: { pages: ["homepage"], sections: [], blocks: [] },
  "home page": { pages: ["homepage"], sections: [], blocks: [] },
  about: { pages: ["about"], sections: ["text_content", "team_members"], blocks: [] },
  services: { pages: ["services"], sections: ["features", "benefits"], blocks: [] },
  portfolio: { pages: ["portfolio", "projects"], sections: ["portfolio_grid"], blocks: [] },
  projects: { pages: ["projects", "portfolio"], sections: ["portfolio_grid"], blocks: [] },
  blog: { pages: ["blog"], sections: ["text_content"], blocks: [] },
  contact: { pages: ["contact"], sections: ["contact_form"], blocks: ["form_field", "form_submit"] },
  pricing: { pages: ["pricing"], sections: ["pricing_table"], blocks: [] },
  team: { pages: ["team"], sections: ["team_members"], blocks: [] },
  testimonials: { pages: ["testimonials"], sections: ["testimonials"], blocks: ["testimonial_quote", "testimonial_author"] },
  faq: { pages: ["faq"], sections: ["text_content"], blocks: [] },
  navigation: { pages: [], sections: [], blocks: ["navigation_link"] },
  button: { pages: [], sections: ["cta_banner", "hero"], blocks: ["button_primary", "button_secondary"] },
  "primary button": { pages: [], sections: [], blocks: ["button_primary"] },
  "secondary button": { pages: [], sections: [], blocks: ["button_secondary"] },
  heading: { pages: [], sections: [], blocks: ["heading"] },
  subheading: { pages: [], sections: [], blocks: ["subheading"] },
  text: { pages: [], sections: ["text_content"], blocks: ["body_text"] },
  image: { pages: [], sections: ["image_gallery", "hero"], blocks: ["image"] },
  video: { pages: [], sections: ["video_embed"], blocks: ["video"] },
  form: { pages: [], sections: ["contact_form", "newsletter_signup"], blocks: ["form_field", "form_submit"] },
  newsletter: { pages: [], sections: ["newsletter_signup"], blocks: ["form_field", "form_submit"] },
  stats: { pages: [], sections: ["stats_counter"], blocks: ["stat_number", "stat_label"] },
  cta: { pages: [], sections: ["cta_banner", "hero"], blocks: ["button_primary"] },
  "call to action": { pages: [], sections: ["cta_banner", "hero"], blocks: ["button_primary"] },
  logo: { pages: [], sections: ["logo_bar"], blocks: ["logo"] },
  clients: { pages: [], sections: ["logo_bar"], blocks: ["logo"] },
};

function detectIntent(query: string): keyof typeof INTENT_KEYWORDS | null {
  const normalized = query.toLowerCase();
  for (const [intent, keywords] of Object.entries(INTENT_KEYWORDS)) {
    if (keywords.some((kw) => normalized.includes(kw))) {
      return intent as keyof typeof INTENT_KEYWORDS;
    }
  }
  return null;
}

function findTargetKeywords(query: string): Array<{ key: string; pages: PagePurpose[]; sections: SectionPurpose[]; blocks: BlockPurpose[] }> {
  const normalized = query.toLowerCase();
  const matches: Array<{ key: string; pages: PagePurpose[]; sections: SectionPurpose[]; blocks: BlockPurpose[] }> = [];

  for (const [key, targets] of Object.entries(TARGET_KEYWORDS)) {
    if (normalized.includes(key.toLowerCase())) {
      matches.push({ key, ...targets });
    }
  }

  return matches.sort((a, b) => b.key.length - a.key.length);
}

function scorePageMatch(page: SemanticPage, targetPages: PagePurpose[]): number {
  if (targetPages.length === 0) return 0.3;
  if (targetPages.includes(page.purpose)) return 0.9;
  if (page.isHomepage && targetPages.includes("homepage")) return 0.95;
  return 0.1;
}

function scoreSectionMatch(section: SemanticSection, targetSections: SectionPurpose[]): number {
  if (targetSections.length === 0) return 0.2;
  if (targetSections.includes(section.purpose)) return 0.85;
  return 0.05;
}

function scoreBlockMatch(block: SemanticBlock, targetBlocks: BlockPurpose[]): number {
  if (targetBlocks.length === 0) return 0.1;
  if (targetBlocks.includes(block.purpose)) return 0.8;
  return 0.05;
}

function generateCandidateReason(
  page: SemanticPage,
  section?: SemanticSection,
  block?: SemanticBlock,
  intent?: string
): string {
  const parts: string[] = [];
  parts.push(`Page "${page.name}" (${page.purpose}, confidence ${Math.round(page.purposeConfidence * 100)}%)`);
  if (section) {
    parts.push(`Section ${section.id?.slice(0, 8)} (${section.purpose}, confidence ${Math.round(section.purposeConfidence * 100)}%)`);
  }
  if (block) {
    parts.push(`Block ${block.id?.slice(0, 8)} (${block.purpose}, confidence ${Math.round(block.purposeConfidence * 100)}%)`);
  }
  if (intent) {
    parts.push(`Intent: ${intent}`);
  }
  return parts.join("; ");
}

export function resolveTarget(request: TargetResolutionRequest, understanding: WebsiteUnderstanding): TargetResolutionResult {
  const intent = detectIntent(request.naturalLanguageQuery);
  const targetKeywords = findTargetKeywords(request.naturalLanguageQuery);

  // If no keywords match, return empty result
  if (targetKeywords.length === 0) {
    return {
      query: request.naturalLanguageQuery,
      candidates: [],
      primaryTarget: null,
      isAmbiguous: true,
      ambiguityReason: "No matching targets found for the request",
      requiresClarification: true,
      clarificationQuestions: ["Could you clarify which page or section you're referring to?"],
    };
  }

  const targetPages = new Set<PagePurpose>();
  const targetSections = new Set<SectionPurpose>();
  const targetBlocks = new Set<BlockPurpose>();

  for (const match of targetKeywords) {
    for (const p of match.pages) targetPages.add(p);
    for (const s of match.sections) targetSections.add(s);
    for (const b of match.blocks) targetBlocks.add(b);
  }

  const candidates: TargetCandidate[] = [];

  for (const page of understanding.pages) {
    const pageScore = scorePageMatch(page, Array.from(targetPages));
    if (pageScore < 0.15) continue;

    if (targetSections.size === 0 && targetBlocks.size === 0) {
candidates.push({
          pageId: page.id,
          pageName: page.name,
          pagePurpose: page.purpose,
          confidence: pageScore,
          blockPurposeConfidence: undefined,
          evidence: page.purposeEvidence,
          reason: generateCandidateReason(page, undefined, undefined, intent || undefined),
        });
      }

      for (const section of page.sections as SemanticSection[]) {
        const sectionScore = scoreSectionMatch(section, Array.from(targetSections));
        if (sectionScore < 0.1 && targetSections.size > 0) continue;

        const combinedScore = (pageScore + sectionScore) / 2;
        if (targetBlocks.size === 0) {
          candidates.push({
            pageId: page.id,
            pageName: page.name,
            pagePurpose: page.purpose,
            sectionId: section.id ?? undefined,
            sectionPurpose: section.purpose,
            blockPurposeConfidence: undefined,
            confidence: combinedScore,
            evidence: [...page.purposeEvidence, ...section.purposeEvidence],
            reason: generateCandidateReason(page, section, undefined, intent || undefined),
          });
        }

      for (const block of section.blockPurposes) {
        const blockScore = scoreBlockMatch(block, Array.from(targetBlocks));
        if (blockScore < 0.1 && targetBlocks.size > 0) continue;

        const combinedScore = (pageScore + sectionScore + blockScore) / 3;
        candidates.push({
          pageId: page.id,
          pageName: page.name,
          pagePurpose: page.purpose,
          sectionId: section.id ?? undefined,
          sectionPurpose: section.purpose,
          blockId: block.id ?? undefined,
          blockPurpose: block.purpose,
          blockPurposeConfidence: block.purposeConfidence,
          blockIsEditable: block.isEditable,
          confidence: combinedScore,
          evidence: [...page.purposeEvidence, ...section.purposeEvidence, ...block.purposeEvidence],
          reason: generateCandidateReason(page, section, block, intent || undefined),
        });
      }
    }
  }

  candidates.sort((a, b) => {
    const confidenceDiff = b.confidence - a.confidence;
    if (Math.abs(confidenceDiff) > 0.001) return confidenceDiff;
    // Tiebreaker: prefer blocks with higher purpose confidence
    return (b.blockPurposeConfidence || 0) - (a.blockPurposeConfidence || 0);
  });

  const topCandidates = candidates.slice(0, 5);
  const primaryTarget = topCandidates[0] || null;

  let isAmbiguous = false;
  let ambiguityReason: string | undefined;
  let requiresClarification = false;
  const clarificationQuestions: string[] = [];

  if (topCandidates.length >= 2) {
    const first = topCandidates[0];
    const second = topCandidates[1];
    if (first && second) {
      const scoreDiff = first.confidence - second.confidence;
      if (scoreDiff < 0.15) {
        isAmbiguous = true;
        ambiguityReason = `Multiple similar matches found (top: ${Math.round(first.confidence * 100)}%, second: ${Math.round(second.confidence * 100)}%)`;
        requiresClarification = true;
        clarificationQuestions.push(
          `Did you mean "${first.pageName}" (${first.sectionPurpose || "page-level"}) or "${second.pageName}" (${second.sectionPurpose || "page-level"})?`
        );
      }
    }
  }

  if (!primaryTarget) {
    isAmbiguous = true;
    ambiguityReason = "No matching targets found for the request";
    requiresClarification = true;
    clarificationQuestions.push("Could you clarify which page or section you're referring to?");
  }

  return {
    query: request.naturalLanguageQuery,
    candidates: topCandidates,
    primaryTarget,
    isAmbiguous,
    ambiguityReason: ambiguityReason ?? undefined,
    requiresClarification,
    clarificationQuestions: clarificationQuestions.length > 0 ? clarificationQuestions : undefined,
  };
}