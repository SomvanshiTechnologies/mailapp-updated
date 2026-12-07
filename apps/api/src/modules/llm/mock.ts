import type { DraftOutput, Persona, QualificationOutput } from "@mailapp/shared";
import type { DraftInput, LlmAdapter, LlmDeps, LlmResult, PreparedRequest, QualifyInput, ResearchInput } from "./provider.js";
import { recordLlmCall } from "./usage.js";
import { serviceRelevance } from "../pipeline/qualification.js";

const RESEARCH_USAGE = { inputTokens: 1200, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0 };
const QUALIFY_USAGE = { inputTokens: 900, outputTokens: 250, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * Deterministic qualification. Qualified with the first catalogue service when there is
 * verified evidence; needs_research when there is none. Lead-note flags force other answers:
 * mock:unqualified, mock:human-review, mock:no-service, mock:bad-service (an id not in the
 * catalogue), mock:unsupported-service (cites only inferred evidence), mock:low-fit,
 * mock:fail-qualify.
 */
export function mockQualification(input: QualifyInput, flag: (f: string) => boolean): QualificationOutput {
  const evidence = input.persona.evidence ?? [];
  const verifiedRefs = evidence.flatMap((e, i) => (e.basis === "verified" ? [i + 1] : []));
  const inferredRefs = evidence.flatMap((e, i) => (e.basis === "verified" ? [] : [i + 1]));
  // Pick the most relevant service for this prospect, as a real model should, instead of always taking the first.
  // "mock:first-service" restores the naive pick, to exercise the rule layer's relevance guard.
  const ranked = input.services
    .map((s) => ({ s, rel: serviceRelevance(s, input.persona, input.lead) }))
    .sort((a, b) => (b.rel?.score ?? 0) - (a.rel?.score ?? 0));
  const best = ranked[0];
  const service = flag("first-service") ? input.services[0] : best && (best.rel?.score ?? 0) > 0 ? best.s : undefined;
  const fit = flag("first-service") ? 8 : Math.min(9, 4 + (best?.rel?.score ?? 0));
  let outcome: QualificationOutput["outcome"] = verifiedRefs.length ? (service ? "qualified" : "human_review") : "needs_research";
  if (flag("unqualified")) outcome = "unqualified";
  if (flag("human-review")) outcome = "human_review";
  const noService = !service || flag("no-service") || outcome === "unqualified";
  const refs = flag("unsupported-service") ? inferredRefs : verifiedRefs;
  return {
    outcome,
    confidence: verifiedRefs.length >= 2 ? "medium" : "low",
    summary: `Mock qualification for ${input.lead.company ?? input.lead.email}: ${outcome}.`,
    criteria: [
      { criterion: "Company is identifiable from verified sources", assessment: verifiedRefs.length ? "met" : "unknown", evidenceRefs: verifiedRefs.slice(0, 2), note: "" },
      { criterion: "Industry matches targeting", assessment: outcome === "unqualified" ? "not_met" : "met", evidenceRefs: [], note: input.lead.industry ?? "" },
    ],
    serviceMatch: noService
      ? { serviceId: "", serviceName: "", fitScore: 0, rationale: "", evidenceRefs: [] }
      : {
          serviceId: flag("bad-service") ? "00000000-0000-0000-0000-000000000000" : service.id,
          serviceName: flag("bad-service") ? "Made Up Service" : service.name,
          fitScore: flag("low-fit") ? 2 : fit,
          rationale: `${service.name} addresses the needs suggested by the evidence.`,
          evidenceRefs: refs,
        },
    noServiceReason: noService ? (service ? "No service fits this lead." : input.services.length ? "No service in the catalogue is supported by the evidence for this lead." : "The campaign has no services.") : "",
  };
}
const DRAFT_USAGE = { inputTokens: 1500, outputTokens: 300, cacheReadTokens: 1000, cacheWriteTokens: 0 };

/**
 * Deterministic provider for tests, CI and dry-runs. Produces plausible output from the lead
 * record alone; never calls the network. Behaviour can be tweaked per lead through the `notes`
 * column: "mock:fail-research", "mock:fail-draft", "mock:long-draft", "mock:banned".
 *
 * Mock rates are zero, so recorded calls carry tokens but no cost.
 */
export class MockLlmAdapter implements LlmAdapter {
  readonly provider = "mock" as const;
  constructor(private readonly deps: LlmDeps) {}

  private flag(input: { lead: { notes: string | null } }, f: string): boolean {
    return (input.lead.notes ?? "").includes(`mock:${f}`);
  }

  async qualify(input: QualifyInput): Promise<LlmResult<QualificationOutput>> {
    const ids = { leadId: input.lead.id, campaignId: input.lead.campaignId };
    const failed = this.flag(input, "fail-qualify");
    await recordLlmCall(this.deps, {
      purpose: "qualify",
      model: input.model,
      usage: QUALIFY_USAGE,
      durationMs: 5,
      stopReason: failed ? null : "end_turn",
      ok: !failed,
      error: failed ? "mock failure" : null,
      ...ids,
    });
    if (failed) throw new Error("mock qualification failure");
    return { output: mockQualification(input, (f) => this.flag(input, f)), model: input.model.model, usage: QUALIFY_USAGE, durationMs: 5, stopReason: "end_turn", costMicroUsd: 0 };
  }

  async research(input: ResearchInput): Promise<LlmResult<Persona>> {
    const ids = { leadId: input.lead.id, campaignId: input.lead.campaignId };
    if (this.flag(input, "fail-research")) {
      await recordLlmCall(this.deps, {
        purpose: "research",
        model: input.model,
        usage: RESEARCH_USAGE,
        durationMs: 5,
        stopReason: null,
        ok: false,
        error: "mock failure",
        ...ids,
      });
      throw new Error("mock research failure");
    }
    const persona = mockPersona(input);
    const cost = await recordLlmCall(this.deps, {
      purpose: "research",
      model: input.model,
      usage: RESEARCH_USAGE,
      durationMs: 5,
      stopReason: "end_turn",
      ok: true,
      error: null,
      ...ids,
    });
    return {
      output: persona,
      model: input.model.model,
      usage: RESEARCH_USAGE,
      durationMs: 5,
      stopReason: "end_turn",
      notes: "mock findings",
      costMicroUsd: cost,
    };
  }

  async draft(input: DraftInput): Promise<LlmResult<DraftOutput>> {
    const ids = { leadId: input.lead.id, campaignId: input.lead.campaignId };
    if (this.flag(input, "fail-draft")) {
      await recordLlmCall(this.deps, {
        purpose: "draft",
        model: input.model,
        usage: DRAFT_USAGE,
        durationMs: 5,
        stopReason: null,
        ok: false,
        error: "mock failure",
        ...ids,
      });
      throw new Error("mock draft failure");
    }
    const out = mockDraft(input, {
      long: this.flag(input, "long-draft") && !input.regenerationFeedback,
      banned: this.flag(input, "banned") && !input.regenerationFeedback,
      generic: (this.flag(input, "generic-draft") && !input.regenerationFeedback) || this.flag(input, "always-generic"),
    });
    const cost = await recordLlmCall(this.deps, {
      purpose: "draft",
      model: input.model,
      usage: DRAFT_USAGE,
      durationMs: 5,
      stopReason: "end_turn",
      ok: true,
      error: null,
      ...ids,
    });
    return { output: out, model: input.model.model, usage: DRAFT_USAGE, durationMs: 5, stopReason: "end_turn", costMicroUsd: cost };
  }

  /**
   * The mock provider has no batch endpoint, so a "batch" selection on it still produces a
   * request body; the batch runner executes mock items inline on the next tick, which keeps
   * the batch state machine testable without a network.
   */
  prepareResearch(input: ResearchInput): PreparedRequest {
    return { purpose: "research", model: input.model, body: { kind: "mock-research", leadId: input.lead.id } };
  }

  prepareDraft(input: DraftInput): PreparedRequest {
    return { purpose: "draft", model: input.model, body: { kind: "mock-draft", leadId: input.lead.id, step: input.step.step } };
  }
}

/**
 * Evidence the mock "finds": verified claims citing the fetched website, inferred ones otherwise.
 * Lead note "mock:unsourced-claim" adds a claim wrongly marked verified with no URL, to exercise
 * the downgrade rule.
 */
function mockEvidence(input: ResearchInput, company: string, role: string): Persona["evidence"] {
  const w = input.website;
  const items: Persona["evidence"] = w
    ? [
        { claim: `${company} describes itself as: ${w.description || w.title}`, category: "company", basis: "verified", sourceUrl: w.url, excerpt: (w.description || w.title).slice(0, 200) },
        ...w.headings.slice(0, 2).map((h) => ({ claim: `Offers ${h}`, category: "offering" as const, basis: "verified" as const, sourceUrl: w.url, excerpt: h })),
      ]
    : [];
  items.push({ claim: `As ${role}, the contact likely cares about efficiency`, category: "person", basis: "inferred", sourceUrl: "", excerpt: "" });
  if ((input.lead.notes ?? "").includes("mock:unsourced-claim")) {
    items.push({ claim: `${company} recently raised funding`, category: "signal", basis: "verified", sourceUrl: "", excerpt: "" });
  }
  return items;
}

export function mockPersona(input: ResearchInput): Persona {
  const company = input.lead.company ?? input.lead.email.split("@")[1];
  const role = input.lead.jobTitle ?? "decision maker";
  return {
    companySummary: `${company} is a ${input.lead.industry ?? "technology"} company${
      input.website?.description ? `: ${input.website.description}` : ""
    }.`,
    companyOffering: input.website?.headings.slice(0, 3) ?? ["core product"],
    industry: input.lead.industry ?? "unknown",
    companySizeSignal: "unknown (mock)",
    personRoleSummary: `${role} at ${company}, likely responsible for outcomes in their function.`,
    likelyPriorities: ["growth", "efficiency", "reliability"],
    painPoints: ["limited bandwidth", "manual processes", "scaling challenges"],
    recentSignals: [],
    personalisationHooks: [`${company} website`, `${role} role`],
    sources: input.website ? [input.website.url] : [],
    evidence: mockEvidence(input, company, role),
    opportunities: [
      {
        opportunity: `Help ${company} reduce manual work`,
        rationale: "Inferred from the role and typical needs of similar companies.",
        relatedService: input.serviceSummaries[0]?.split(":")[0] ?? "",
      },
    ],
    confidence: input.website ? "medium" : "low",
    notes: "Generated by mock provider.",
  };
}

const TAIL_WORDS = new Set(["and", "or", "of", "the", "a", "an", "to", "for", "with", "across", "in", "on", "by", "that", "which", "at"]);

/** Trim to at most maxWords, ending on a content word rather than a dangling connector. */
const trimToWords = (text: string, maxWords: number): string => {
  const words = text.trim().split(/\s+/);
  let out = words.length > maxWords ? words.slice(0, maxWords) : words;
  while (out.length > 1 && TAIL_WORDS.has(out[out.length - 1].toLowerCase().replace(/[^a-z]/g, ""))) out = out.slice(0, -1);
  return out.join(" ").replace(/[,;:\s]+$/, "");
};

const firstSentence = (text: string, maxWords = 22): string => {
  const clean = text.replace(/\([^)]*\)/g, "").replace(/\s{2,}/g, " ");
  const sentence = (clean.split(/(?<=[.!?])\s/)[0] ?? clean).trim().replace(/[.!?]+$/, "");
  return trimToWords(sentence, maxWords).replace(/^./, (c) => c.toLowerCase());
};
const listJoin = (items: string[]): string => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/**
 * A deterministic draft that follows the outreach standard (subject, opening, who we are, evidenced context, one relevant
 * service, consultative positioning, one low-pressure question). It pitches the recommended service, uses only verified
 * research as fact, and never asserts a pain point. Flags: "long" and "banned" break the hard rules on the first attempt,
 * "generic" produces the cliché-ridden email the standard rules out; a retry with feedback returns the compliant version.
 */
export function mockDraft(input: DraftInput, opts: { long?: boolean; banned?: boolean; generic?: boolean } = {}): DraftOutput {
  const first = input.lead.firstName ?? "there";
  const company = input.lead.company ?? "your team";
  const role = input.lead.jobTitle ?? null;
  const pitchedId = input.qualification?.service?.serviceId;
  const service = input.services.find((s) => s.id === pitchedId) ?? input.services[0];
  const serviceName = service?.name ?? "our services";
  const short = serviceName.replace(/^Somvanshi /, "");
  const isFollowUp = input.step.step > 1;
  const verified = (input.persona.evidence ?? []).filter((e) => e.basis === "verified");
  const valueProps = (service?.valueProps ?? []).slice(0, 3).map((v) => v.replace(/[.]+$/, ""));

  let body: string;
  if (opts.generic) {
    body = `Hi ${first},\n\nI came across ${company} and noticed your website. Many teams tell us that limited bandwidth slows them down.\n\nWe help with ${serviceName}. Would it make sense to compare notes?`;
  } else if (isFollowUp) {
    body = `Hi ${first},\n\nFollowing up on my note about ${short}. One more angle that may be relevant: ${valueProps[1] ?? valueProps[0] ?? "how it could fit your context"}.\n\nIf it would help, I can share a short example of how a team in your position might approach this, kept brief and specific to ${company} rather than a general pitch.\n\nWould a short conversation about ${company}'s priorities be useful?`;
  } else {
    const quote = verified[0]?.excerpt ? trimToWords(verified[0].excerpt, 14) : "";
    const context = quote
      ? `${company} describes its work as "${quote}", which sits close to what we work on, so I wanted to reach you directly.`
      : `Given your role${role ? ` as ${role}` : ""} at ${company}, I thought this might be relevant to your work, without assuming anything about your priorities.`;
    const value = valueProps.length ? `${short} helps with ${listJoin(valueProps.map((v) => v.charAt(0).toLowerCase() + v.slice(1)))}.` : `${short} is built for teams in your position.`;
    const who = service?.description ? `, where we build ${firstSentence(service.description)}` : "";
    body = `Hi ${first},\n\nI hope you're doing well.\n\nI'm writing from Somvanshi Technologies${who}.\n\n${context}\n\n${value} I'd be glad to share a perspective on how this could be applied in your context.\n\nWould it be useful to compare notes on what this could look like for ${company}?`;
  }
  if (opts.long) body += "\n\n" + "This sentence is padding to exceed the word limit. ".repeat(60);
  if (opts.banned) body += "\n\nThis is a limited time offer, act now.";

  const subjectTopic = `${short} for ${company}`;
  const subject = opts.generic ? `${serviceName} for ${company}` : subjectTopic.split(/\s+/).length <= 6 ? subjectTopic : short;
  return {
    selectedServices: service
      ? [{ serviceId: service.id, serviceName: service.name, fitScore: input.qualification?.service?.fitScore ?? 7.5, rationale: "Matches the recommended service (mock)." }]
      : [],
    // Based on verified research or the contact's role, never on an assumed pain point.
    pitchAngle: quote_(verified, company, short, role),
    subject: isFollowUp ? `Re: ${subject}` : subject,
    bodyText: body,
    callToAction: "One open question inviting a conversation",
    personalisationUsed: verified[0] ? [verified[0].claim] : [],
    selfCheck: { wordCount: body.split(/\s+/).length, followsTone: true, followsRules: true, concerns: [] },
  };
}

function quote_(verified: Array<{ claim: string }>, company: string, short: string, role: string | null): string {
  return verified[0]
    ? `Relate ${short} to ${company}'s work as the company describes it itself.`
    : `Offer a role-relevant perspective on ${short}${role ? ` for a ${role}` : ""} without assuming priorities.`;
}
