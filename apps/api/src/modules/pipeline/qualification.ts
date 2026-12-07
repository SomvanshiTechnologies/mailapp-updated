import type {
  EvidenceItem,
  LeadStatus,
  Persona,
  QualificationOutcome,
  QualificationOutput,
  QualificationResult,
  ServiceRecommendation,
} from "@mailapp/shared";
import type { ServiceRow } from "../../db/schema.js";

/** What we know about the service, used to check that a recommendation is actually relevant to the prospect. */
export type MatchableService = Pick<ServiceRow, "id" | "name"> & Partial<Pick<ServiceRow, "description" | "targetAudience" | "tags" | "valueProps">>;

/** The lead's own role and industry: relevance can come from these as well as from verified research. */
export interface ProspectContext {
  jobTitle?: string | null;
  industry?: string | null;
  company?: string | null;
}

export interface FinaliseOptions {
  persona: Persona;
  /** The campaign's active services: the only valid recommendations. */
  services: MatchableService[];
  /** The contact's role and industry, for the service relevance check. */
  lead?: ProspectContext;
  /** A qualified lead whose service fits worse than this goes to human review. */
  minFitScore: number;
  model: string | null;
  now?: Date;
}

/** The lead status each qualification outcome puts the lead in. */
export function leadStatusForOutcome(outcome: QualificationOutcome): LeadStatus {
  switch (outcome) {
    case "qualified":
      return "qualified";
    case "unqualified":
      return "unqualified";
    case "needs_research":
    case "human_review":
      return "on_hold";
  }
}

const REL_STOP = new Set([
  "the", "and", "for", "with", "that", "this", "are", "was", "were", "has", "have", "its", "our", "their", "from", "into", "than", "but", "not",
  "you", "your", "all", "can", "will", "how", "what", "who", "one", "any", "may", "also", "use", "get", "every", "each", "more", "most",
  // Words that appear in almost every company or service description and so prove nothing.
  "platform", "platforms", "software", "management", "solution", "solutions", "business", "businesses", "company", "companies", "leading", "global",
  "digital", "technology", "technologies", "service", "services", "organisation", "organisations", "organization", "organizations", "customer",
  "customers", "built", "across", "team", "teams", "india", "indian", "unifies", "system", "systems", "provider", "provide", "provides", "help", "helps",
  "built", "better", "modern", "native", "head", "director", "manager", "vice", "president", "senior", "chief",
]);

const relStems = (text: string): Set<string> =>
  new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 2 && !REL_STOP.has(t))
      .map((t) => t.slice(0, 5)),
  );

export interface ServiceRelevance {
  /** strong: the service's identity (name, tags, audience) matches the prospect; weak: only descriptive overlap; none: nothing connects them. */
  level: "strong" | "weak" | "none";
  score: number;
  /** The stems that connect the service and the prospect, for the explanation. */
  shared: string[];
}

/**
 * Does anything connect this service to this prospect? A recommendation is only as good as the evidence that the
 * prospect's business or role relates to what the service does. We compare what the service IS (its name, tags and
 * target audience) and DOES (its description and value propositions) with what we KNOW about the prospect (verified
 * research, the contact's role and industry). A role that matches the service's identity counts most, an identity
 * match in the research next, and descriptive overlap least. The model's fit score is
 * deliberately ignored: a confident 8/10 for a service that shares nothing with the prospect is exactly the
 * failure this guards against.
 *
 * Returns null when the service record carries no description to compare against (nothing to judge).
 */
export function serviceRelevance(service: MatchableService, persona: Persona, lead: ProspectContext = {}): ServiceRelevance | null {
  if (!service.description && !service.valueProps?.length && !service.tags?.length && !service.targetAudience) return null;
  const nameStems = relStems(service.name.replace(/somvanshi/gi, ""));
  const identity = new Set([...nameStems, ...relStems([...(service.tags ?? []), service.targetAudience ?? ""].join(" "))]);
  const capability = relStems([service.description ?? "", ...(service.valueProps ?? [])].join(" "));

  const verified = verifiedEvidence(persona);
  const prospect = relStems([lead.jobTitle ?? "", lead.industry ?? "", persona.industry ?? "", ...verified.map((e) => `${e.claim} ${e.excerpt}`)].join(" "));
  // The company's own name tells us nothing about relevance.
  for (const t of relStems(lead.company ?? "")) prospect.delete(t);

  // The contact's role is the strongest signal of who owns the problem the service solves.
  const role = relStems(lead.jobTitle ?? "");
  const shared: string[] = [];
  let score = 0;
  for (const t of prospect) {
    if (identity.has(t)) {
      score += role.has(t) ? 3 : 2;
      shared.push(t);
    } else if (capability.has(t)) {
      score += 1;
      shared.push(t);
    }
  }
  return { level: score >= 3 ? "strong" : score >= 1 ? "weak" : "none", score, shared };
}

function verifiedEvidence(persona: Persona): EvidenceItem[] {
  return (persona.evidence ?? []).filter((e) => e.basis === "verified");
}

/**
 * Decide without calling the model when the research cannot support a decision: there is no
 * verified evidence at all, so any "qualified" answer would rest on assumptions. Returns null
 * when the model should be asked.
 */
export function preQualify(persona: Persona | null, opts: { now?: Date } = {}): QualificationResult | null {
  if (persona && verifiedEvidence(persona).length > 0) return null;
  return {
    outcome: "needs_research",
    confidence: "low",
    summary: persona
      ? "The research found no verified facts about this company, so it cannot be qualified yet."
      : "This lead has no research to qualify on.",
    criteria: [],
    service: null,
    noServiceReason: "Not assessed: research is insufficient.",
    adjustments: ["Decided by rule: no verified evidence, so the model was not asked."],
    modelOutcome: null,
    decidedBy: "rules",
    decidedAt: (opts.now ?? new Date()).toISOString(),
    decidedByUser: null,
    model: null,
  };
}

/**
 * Check the model's answer against the real catalogue and the evidence, and apply the rules
 * that keep unsupported decisions from going out automatically:
 *
 * - evidence numbers that do not exist are dropped;
 * - a service id not in the catalogue is matched by exact name, otherwise discarded;
 * - "qualified" becomes "human_review" when no service fits, when the service is not backed by
 *   at least one verified evidence item, or when its fit score is below the minimum;
 * - unqualified and needs_research leads carry no service.
 */
export function finaliseQualification(output: QualificationOutput, opts: FinaliseOptions): QualificationResult {
  const evidence = opts.persona.evidence ?? [];
  const adjustments: string[] = [];
  let droppedRefs = 0;
  const resolve = (refs: number[]): EvidenceItem[] =>
    [...new Set(refs)].flatMap((n) => {
      const item = Number.isInteger(n) ? evidence[n - 1] : undefined;
      if (!item) {
        droppedRefs++;
        return [];
      }
      return [item];
    });

  const criteria = output.criteria.map((c) => ({ criterion: c.criterion, assessment: c.assessment, evidence: resolve(c.evidenceRefs), note: c.note }));

  let service: ServiceRecommendation | null = null;
  let noServiceReason = output.noServiceReason;
  const m = output.serviceMatch;
  if (m.serviceId || m.serviceName) {
    const byId = opts.services.find((s) => s.id === m.serviceId);
    const byName = byId ? undefined : opts.services.find((s) => s.name.trim().toLowerCase() === m.serviceName.trim().toLowerCase());
    const match = byId ?? byName;
    if (match) {
      if (byName) adjustments.push(`The model gave an unknown service id; matched "${match.name}" by name.`);
      service = {
        serviceId: match.id,
        serviceName: match.name,
        fitScore: Math.max(0, Math.min(10, m.fitScore)),
        rationale: m.rationale,
        supportingEvidence: resolve(m.evidenceRefs),
      };
    } else {
      adjustments.push(`The model recommended "${m.serviceName || m.serviceId}", which is not in this campaign's service catalogue; no service is recommended.`);
      noServiceReason ||= "The suggested service is not in the catalogue.";
    }
  }
  if (droppedRefs > 0) adjustments.push(`Ignored ${droppedRefs} citation(s) to evidence that does not exist.`);

  let outcome = output.outcome;
  if (outcome === "qualified") {
    if (verifiedEvidence(opts.persona).length === 0) {
      outcome = "needs_research";
      adjustments.push("Changed qualified → needs research: there is no verified evidence.");
    } else if (!service) {
      outcome = "human_review";
      adjustments.push("Changed qualified → human review: no suitable service was identified.");
    } else if (!service.supportingEvidence.some((e) => e.basis === "verified")) {
      outcome = "human_review";
      adjustments.push("Changed qualified → human review: the recommended service is not supported by any verified evidence.");
    } else if (service.fitScore < opts.minFitScore) {
      outcome = "human_review";
      adjustments.push(`Changed qualified → human review: service fit ${service.fitScore}/10 is below the minimum of ${opts.minFitScore}.`);
    }
  }
  // A service must actually relate to this prospect: confident scores and generic company facts are not enough.
  if (outcome === "qualified" && service) {
    const full = opts.services.find((x) => x.id === service!.serviceId);
    const rel = full ? serviceRelevance(full, opts.persona, opts.lead) : null;
    if (rel && rel.level === "none") {
      outcome = "human_review";
      adjustments.push(`Changed qualified → human review: ${service.serviceName} shares nothing with the verified research or the contact's role, so the match is not supported.`);
      noServiceReason = `${service.serviceName} is not supported by the evidence: nothing in the verified research or the contact's role connects to it.`;
      service = null;
    } else if (rel && rel.level === "weak") {
      outcome = "human_review";
      const words = [full?.description, full?.targetAudience, ...(full?.tags ?? []), ...(full?.valueProps ?? []), opts.lead?.jobTitle, opts.lead?.industry, opts.persona.industry, ...verifiedEvidence(opts.persona).map((e) => e.claim)]
        .join(" ")
        .toLowerCase()
        .split(/[^a-z0-9]+/);
      const readable = rel.shared.map((stem) => words.find((w) => w.startsWith(stem)) ?? stem);
      adjustments.push(`Changed qualified → human review: the link between ${service.serviceName} and this prospect is weak (only "${[...new Set(readable)].join('", "')}" in common) and needs a person to confirm.`);
    }
  }
  if (outcome === "unqualified" || outcome === "needs_research") service = null;
  if (!service && !noServiceReason) noServiceReason = "No service was recommended.";
  if (service) noServiceReason = "";

  return {
    outcome,
    confidence: output.confidence,
    summary: output.summary,
    criteria,
    service,
    noServiceReason,
    adjustments,
    modelOutcome: output.outcome,
    decidedBy: adjustments.some((a) => a.startsWith("Changed")) ? "rules" : "ai",
    decidedAt: (opts.now ?? new Date()).toISOString(),
    decidedByUser: null,
    model: opts.model,
  };
}

/** A decision made (or overridden) by an operator in the dashboard. */
export function humanQualification(
  previous: QualificationResult | null,
  decision: { outcome: "qualified" | "unqualified"; service: ServiceRecommendation | null; note: string; userEmail: string; now?: Date },
): QualificationResult {
  const by = `Set to ${decision.outcome.replace("_", " ")} by ${decision.userEmail}${decision.note ? `: ${decision.note}` : "."}`;
  return {
    outcome: decision.outcome,
    confidence: previous?.confidence ?? "low",
    summary: previous?.summary ?? "",
    criteria: previous?.criteria ?? [],
    service: decision.outcome === "qualified" ? decision.service : null,
    noServiceReason: decision.outcome === "qualified" && decision.service ? "" : previous?.noServiceReason || "No service was recommended.",
    adjustments: [...(previous?.adjustments ?? []), by],
    modelOutcome: previous?.modelOutcome ?? null,
    decidedBy: "human",
    decidedAt: (decision.now ?? new Date()).toISOString(),
    decidedByUser: decision.userEmail,
    model: previous?.model ?? null,
  };
}
