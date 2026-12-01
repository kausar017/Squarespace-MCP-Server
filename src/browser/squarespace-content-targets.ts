export interface SquarespaceBlockTypeEvidence {
  type: string | null;
  definitionName?: string | null;
}

export function isSquarespaceNativeTextBlock(
  block: SquarespaceBlockTypeEvidence,
): boolean {
  return /(?:^|[.\s_-])text(?:$|[.\s_-])/i.test(
    `${block.type ?? ""} ${block.definitionName ?? ""}`,
  );
}
