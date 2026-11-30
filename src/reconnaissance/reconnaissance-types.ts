export type ReconnaissanceCompleteness = "complete" | "partial" | "failed";

export interface WebsiteMapIdentity {
  readonly websiteId: string;
  readonly name: string;
  readonly url: string;
  readonly inspectedAt: string;
}

export interface WebsiteMapPage {
  readonly id: string;
  readonly name: string;
  readonly navigationTitle: string;
  readonly type: "page" | "folder";
  readonly group: string;
  readonly groupLabel: string;
  readonly url: string | null;
  readonly urlEvidence: { source: string | null; status: string };
  readonly enabled: boolean | null;
  readonly visibilityStatus: string;
  readonly parentId: string | null;
  readonly parentPath: readonly string[];
  readonly childPageIds: readonly string[];
  readonly inspectionStatus: "inspected" | "failed" | "skipped";
  readonly inspectionError: string | null;
  readonly sections: readonly WebsiteMapSection[];
  readonly sectionsTruncated: boolean;
  readonly sectionCount: number;
}

export interface WebsiteMapSection {
  readonly id: string | null;
  readonly theme: string | null;
  readonly layout: string;
  readonly headings: readonly string[];
  readonly visibleText: string;
  readonly textTruncated: boolean;
  readonly blocks: readonly WebsiteMapBlock[];
  readonly blocksTruncated: boolean;
}

export interface WebsiteMapBlock {
  readonly id: string | null;
  readonly type: string | null;
  readonly definitionName: string | null;
  readonly visibleText: string;
  readonly textTruncated: boolean;
}

export interface WebsiteMapNavigation {
  readonly groups: readonly {
    readonly group: string;
    readonly label: string;
    readonly pageCount: number;
    readonly pageIds: readonly string[];
  }[];
}

export interface WebsiteMapDesign {
  readonly colorThemes: unknown | null;
  readonly inspected: boolean;
  readonly error: string | null;
}

export interface WebsiteMapResponsive {
  readonly desktop: { horizontalOverflow: boolean } | null;
  readonly tablet: { horizontalOverflow: boolean } | null;
  readonly mobile: { horizontalOverflow: boolean } | null;
  readonly inspected: boolean;
  readonly error: string | null;
}

export interface WebsiteMapScreenshot {
  readonly kind: "full_page" | "section";
  readonly status: "captured" | "unavailable";
  readonly path: string;
}

export interface WebsiteMap {
  readonly version: "1.0";
  readonly website: WebsiteMapIdentity;
  readonly pages: readonly WebsiteMapPage[];
  readonly pageHierarchy: readonly { parentId: string | null; childIds: readonly string[] }[];
  readonly navigation: WebsiteMapNavigation;
  readonly design: WebsiteMapDesign;
  readonly responsive: WebsiteMapResponsive;
  readonly screenshots: readonly WebsiteMapScreenshot[];
  readonly completeness: ReconnaissanceCompleteness;
  readonly failedPages: readonly { pageId: string; error: string }[];
  readonly truncatedPages: readonly string[];
  readonly unknownFields: readonly string[];
  readonly source: "live_browser_inspection";
  readonly confidence: "high" | "medium" | "low";
}

export interface ReconnaissanceInput {
  readonly websiteId: string;
  readonly includeScreenshots?: boolean;
  readonly pageFilter?: readonly string[];
}

export interface ReconnaissanceResult {
  readonly map: WebsiteMap;
  readonly pagesInspected: number;
  readonly pagesFailed: number;
  readonly pagesTruncated: number;
  readonly durationMs: number;
}
