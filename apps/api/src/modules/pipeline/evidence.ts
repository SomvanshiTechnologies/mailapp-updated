import type { EvidenceItem, Persona, ResearchIssue, ResearchStatus } from "@mailapp/shared";
import type { WebsiteExtract } from "../llm/provider.js";

/** Fewer verified, sourced findings than this and the research counts as partial. */
export const MIN_VERIFIED_FACTS = 2;

export interface ResearchContext {
  /** A website URL could be derived from the lead (website column or email domain). */
  websiteAttempted: boolean;
  /** The website was actually fetched and extracted. */
  websiteFetched: boolean;
  /** The fetched page, when we hold its text, so a claim's excerpt can be checked against it. */
  website?: WebsiteExtract | null;
}

export interface ResearchAssessment {
  /** The persona with evidence rules enforced (unsourced claims downgraded, sources merged). */
  persona: Persona;
  status: Exclude<ResearchStatus, "failed">;
  issues: ResearchIssue[];
  verifiedCount: number;
  inferredCount: number;
}

/** Share of an excerpt's significant words that must appear on the page for a paraphrase to count. */
const PARAPHRASE_MIN_OVERLAP = 0.6;

const squash = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .trim();

const STOP_WORDS = new Set(["the", "and", "for", "with", "that", "this", "are", "was", "were", "has", "have", "its", "our", "their", "from", "into", "than", "but", "not", "you", "your", "all", "can"]);

/** Significant words reduced to a short stem, so "delivers", "delivery" and "deliver" count as the same word. */
const words = (s: string): string[] =>
  squash(s)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP_WORDS.has(t))
    .map((t) => t.slice(0, 5));

/** Host (without www) plus path (without a trailing slash), for comparing two URLs. */
function pageKey(value: string): string | null {
  try {
    const u = new URL(value.trim());
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/**
 * True when the excerpt can be found on the fetched page. The contract allows "a short quote or close paraphrase", so
 * besides a verbatim match we accept an excerpt whose significant words mostly appear on the page. An invented
 * excerpt shares almost nothing with the page, so it still fails.
 */
export function excerptAppearsOnPage(excerpt: string, page: WebsiteExtract): boolean {
  const q = squash(excerpt ?? "");
  if (!q) return false;
  const corpus = squash([page.title, page.description, ...page.headings, page.text].join(" "));
  if (corpus.includes(q)) return true;
  const ew = words(excerpt);
  if (ew.length < 4) return false;
  const have = new Set(words(corpus));
  return ew.filter((w) => have.has(w)).length / ew.length >= PARAPHRASE_MIN_OVERLAP;
}

/** True for an absolute http(s) URL. Anything else cannot back a "verified" claim. */
export function isSourceUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const u = new URL(value.trim());
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.includes(".");
  } catch {
    return false;
  }
}

/**
 * Enforce the evidence rules on a model-produced persona and grade how complete it is.
 *
 * - A claim marked "verified" without a usable source URL is downgraded to "inferred", so an
 *   unsupported assumption is never presented as a verified fact downstream.
 * - Every cited source URL is added to `sources`.
 * - Confidence is capped at "low" when nothing is verified.
 * - The result is "partial" when the website could not be read, nothing is sourced, too few
 *   facts are verified, or the model itself reports low confidence.
 *
 * Pure function: tolerates personas stored before evidence existed (no `evidence` field).
 */
export function assessResearch(input: Persona, ctx: ResearchContext): ResearchAssessment {
  const issues: ResearchIssue[] = [];
  let downgraded = 0;
  // Only check against a page whose text we actually hold (a batched run keeps just the title and headings).
  const page = ctx.website && ctx.website.text.length > 0 ? ctx.website : null;

  const evidence: EvidenceItem[] = (input.evidence ?? []).map((item) => {
    const sourceUrl = isSourceUrl(item.sourceUrl) ? item.sourceUrl.trim() : "";
    if (item.basis === "verified" && !sourceUrl) {
      downgraded += 1;
      return { ...item, basis: "inferred", sourceUrl };
    }
    // When the cited source is the page we fetched ourselves, its excerpt has to be on that page.
    // A URL alone does not prove a claim: a model can cite a real page for something it never says.
    if (item.basis === "verified" && page && pageKey(sourceUrl) === pageKey(page.url) && !excerptAppearsOnPage(item.excerpt, page)) {
      downgraded += 1;
      return { ...item, basis: "inferred", sourceUrl };
    }
    return { ...item, sourceUrl };
  });

  const sources = dedupe([...(input.sources ?? []).filter(isSourceUrl), ...evidence.map((e) => e.sourceUrl).filter(Boolean)]);
  const verifiedCount = evidence.filter((e) => e.basis === "verified").length;
  const inferredCount = evidence.length - verifiedCount;

  const confidence = verifiedCount === 0 ? "low" : input.confidence;

  if (!ctx.websiteAttempted) issues.push("no_website");
  else if (!ctx.websiteFetched) issues.push("website_unavailable");
  if (sources.length === 0) issues.push("no_sources");
  if (verifiedCount < MIN_VERIFIED_FACTS) issues.push("few_verified_facts");
  if (confidence === "low") issues.push("low_confidence");
  if (downgraded > 0) issues.push("unsourced_claims_downgraded");

  // "no_website" alone is not a reason to call research partial: web search may have covered it.
  // Downgrading is a correction, not a gap, so it does not make research partial either.
  const gaps = issues.filter((i) => i !== "no_website" && i !== "unsourced_claims_downgraded");
  const status = gaps.length > 0 ? "partial" : "complete";

  return {
    persona: { ...input, evidence, opportunities: input.opportunities ?? [], sources, confidence },
    status,
    issues,
    verifiedCount,
    inferredCount,
  };
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}
