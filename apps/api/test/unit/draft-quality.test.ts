import { describe, expect, it } from "vitest";
import type { EvidenceItem, Persona } from "@mailapp/shared";
import { evaluateDraftQuality, qualityFeedback, type QualityCode, type QualityInput } from "../../src/modules/pipeline/quality.js";
import { outreachStandardPrompt, OUTREACH_EXAMPLE } from "../../src/modules/pipeline/outreach-standard.js";

const COMPANY = "Somvanshi Technologies";
const SIGNATURE = "Warm regards,\nAmeya Somvanshi\nSomvanshi Technologies\nhttps://somvanshitechnologies.com/";

const enterpriseAi = {
  name: "Somvanshi Enterprise AI",
  description: "AI-led enterprise transformation and intelligent automation for technology teams.",
  valueProps: ["Streamline engineering workflows with AI", "Improve operational efficiency across technology teams"],
  proofPoints: [] as string[],
};
const alma = {
  name: "Somvanshi Alma Academy",
  description: "Academy management software that unifies enquiries, admissions, batches, fees and performance.",
  valueProps: ["Enquiries, admissions, batches, fees and performance in one platform"],
  proofPoints: [] as string[],
};
const dolomite = { name: "Somvanshi Dolomite", description: "Fleet maintenance authorisation network.", valueProps: [], proofPoints: [] as string[] };

const verified = (claim: string, excerpt = claim): EvidenceItem => ({ claim, category: "company", basis: "verified", sourceUrl: "https://wipro.com/", excerpt });
const inferred = (claim: string): EvidenceItem => ({ claim, category: "person", basis: "inferred", sourceUrl: "", excerpt: "" });

function persona(over: Partial<Persona> = {}): Persona {
  return {
    companySummary: "Wipro is an IT services company.",
    companyOffering: ["consulting", "engineering"],
    industry: "IT services",
    companySizeSignal: "large",
    personRoleSummary: "Leads engineering productivity.",
    likelyPriorities: ["efficiency"],
    painPoints: ["limited bandwidth", "manual processes", "scaling challenges"],
    recentSignals: [],
    personalisationHooks: [],
    sources: ["https://wipro.com/"],
    evidence: [verified("Wipro is an IT services company offering consulting, AI, design, engineering and operations")],
    opportunities: [],
    confidence: "medium",
    notes: "",
    ...over,
  };
}

function input(over: Partial<QualityInput> = {}): QualityInput {
  return {
    subject: "Exploring AI-driven engineering productivity",
    bodyText: REFERENCE_BODY,
    step: 1,
    companyName: COMPANY,
    persona: persona(),
    lead: { firstName: "Neha", company: "Wipro", jobTitle: "Director, Engineering Productivity", industry: "IT services" },
    service: enterpriseAi,
    catalogue: [enterpriseAi, alma, dolomite],
    signature: SIGNATURE,
    ...over,
  };
}

// The reference email supplied as the quality bar for a relevant match.
const REFERENCE_BODY = `Dear Neha,

I hope you're doing well.

I'm reaching out from Somvanshi Technologies, where we work on AI-led enterprise transformation and intelligent automation.

Given your focus on Engineering Productivity at Wipro, I wanted to introduce our work in applying AI to streamline workflows and improve operational efficiency across technology teams.

We'd be happy to share a perspective on how AI-driven approaches could be applied to engineering workflows, tailored to your team's context and priorities.

Would you be open to a brief conversation next week?`;

const codes = (r: { issues: Array<{ code: QualityCode }> }) => r.issues.map((i) => i.code);
const errorCodes = (r: { issues: Array<{ code: QualityCode; severity: string }> }) => r.issues.filter((i) => i.severity === "error").map((i) => i.code);

describe("the reference email is the quality bar", () => {
  it("passes with no errors", () => {
    const r = evaluateDraftQuality(input());
    expect(errorCodes(r)).toEqual([]);
    expect(r.passed).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(80);
  });

  it("does not penalise \"reaching out\" or the \"I hope you're doing well\" opening, both of which it uses", () => {
    const r = evaluateDraftQuality(input());
    expect(codes(r)).not.toContain("cliche");
    expect(codes(r)).not.toContain("generic_opening");
    expect(codes(r)).not.toContain("hype");
  });

  it("is also accepted with a \"Hi\" greeting and a verified fact that it uses", () => {
    const body = REFERENCE_BODY.replace("Dear Neha,", "Hi Neha,").replace("Given your focus on Engineering Productivity at Wipro", "Given that Wipro offers consulting, AI, design, engineering and operations, and your focus on Engineering Productivity");
    expect(evaluateDraftQuality(input({ bodyText: body })).passed).toBe(true);
  });
});

describe("the old generic mock email fails for the right reasons", () => {
  const OLD = `Hi Neha,

I came across Wipro and noticed Wipro website. Many IT services teams tell us that limited bandwidth slows them down.

We help with Somvanshi Alma Academy: Enquiries, admissions, batches, fees and performance in one platform. If useful, I can share a two-minute overview of how a similar team approached it.

Would it make sense to compare notes for fifteen minutes next week?`;

  it("is flagged as generic, unintroduced, unsupported and off-service", () => {
    const r = evaluateDraftQuality(input({ subject: "Somvanshi Alma Academy for Wipro", bodyText: OLD, service: alma, catalogue: [alma, enterpriseAi] }));
    expect(r.passed).toBe(false);
    const c = errorCodes(r);
    expect(c).toContain("cliche");
    expect(c).toContain("generic_opening");
    expect(c).toContain("invented_pain_point");
    expect(c).toContain("missing_intro");
  });
});

describe("one check per part of the standard", () => {
  const body = (mid: string, cta = "Would it be useful to compare notes on how this could look for your team?") =>
    `Dear Neha,\n\nI hope you're doing well.\n\nI'm writing from Somvanshi Technologies, where we work on AI-led enterprise transformation and intelligent automation.\n\n${mid}\n\n${cta}`;
  const mid = "Given your role in engineering productivity at Wipro, I wanted to introduce our work in using AI to streamline engineering workflows and improve operational efficiency across technology teams.";

  it("1. subject: clickbait and length", () => {
    expect(errorCodes(evaluateDraftQuality(input({ subject: "Quick question?" })))).toContain("subject_clickbait");
    expect(errorCodes(evaluateDraftQuality(input({ subject: "URGENT: AI PRODUCTIVITY" })))).toContain("subject_clickbait");
    expect(codes(evaluateDraftQuality(input({ subject: "A very long subject line that goes on and on about engineering productivity" })))).toContain("subject_long");
    expect(codes(evaluateDraftQuality(input({ subject: "IT service desk automation" })))).not.toContain("subject_clickbait");
  });

  it("2. opening: \"I noticed your website\" is rejected", () => {
    const r = evaluateDraftQuality(input({ bodyText: body(mid).replace("I hope you're doing well.", "I noticed your website and was impressed.") }));
    expect(errorCodes(r)).toContain("generic_opening");
  });

  it("3. who we are: the company must be introduced in a first email, but not in a follow-up", () => {
    const noIntro = body(mid).replace(/I'm writing from Somvanshi Technologies[^.]*\./, "");
    expect(errorCodes(evaluateDraftQuality(input({ bodyText: noIntro })))).toContain("missing_intro");
    expect(codes(evaluateDraftQuality(input({ bodyText: noIntro, step: 2, subject: "Re: Exploring AI-driven engineering productivity" })))).not.toContain("missing_intro");
  });

  it("4. context: implied knowledge with no evidence is an error; verified facts that go unused are a warning", () => {
    const claims = body(mid).replace(mid, "Congratulations on your recent launch. " + mid);
    expect(errorCodes(evaluateDraftQuality(input({ bodyText: claims, persona: persona({ evidence: [] }) })))).toContain("unsupported_claim");
    const unused = evaluateDraftQuality(input({ bodyText: body("We build things for technology teams and would like to talk about workflows and AI automation efficiency.") }));
    expect(codes(unused)).toContain("no_context");
    expect(unused.issues.find((i) => i.code === "no_context")?.severity).toBe("warning");
  });

  it("never lets an asserted pain point through, but allows asking about one", () => {
    const asserted = body(mid + " Many teams struggle with manual handoffs.");
    expect(errorCodes(evaluateDraftQuality(input({ bodyText: asserted })))).toContain("invented_pain_point");
    const asked = body(mid + " Is reducing manual handoffs on your list this year?");
    expect(errorCodes(evaluateDraftQuality(input({ bodyText: asked })))).not.toContain("invented_pain_point");
  });

  it("5. value proposition: a mismatched service and a catalogue dump are errors", () => {
    expect(errorCodes(evaluateDraftQuality(input({ service: alma })))).toContain("weak_service_link");
    const dump = body(mid + " We also offer Alma Academy and Dolomite.");
    expect(errorCodes(evaluateDraftQuality(input({ bodyText: dump })))).toContain("catalogue_dump");
  });

  it("6. positioning: figures, case studies and guarantees must be supported", () => {
    expect(errorCodes(evaluateDraftQuality(input({ bodyText: body(mid + " Clients typically see 40% faster delivery.") })))).toContain("unverified_result");
    expect(errorCodes(evaluateDraftQuality(input({ bodyText: body(mid + " It is a proven approach with case studies.") })))).toContain("unverified_result");
    const supported = { ...enterpriseAi, proofPoints: ["Reduced review time by 40%"] };
    expect(errorCodes(evaluateDraftQuality(input({ bodyText: body(mid + " One team reduced review time by 40%."), service: supported })))).not.toContain("unverified_result");
  });

  it("7. CTA: exactly one low-pressure question", () => {
    expect(errorCodes(evaluateDraftQuality(input({ bodyText: body(mid, "Let me know.") })))).toContain("cta_missing");
    expect(codes(evaluateDraftQuality(input({ bodyText: body(mid + " Is this a priority?", "Would a brief conversation help?") })))).toContain("cta_multiple");
    expect(errorCodes(evaluateDraftQuality(input({ bodyText: body(mid, "Can we speak by Friday? This is a limited time offer.") })))).toContain("cta_pressure");
    expect(codes(evaluateDraftQuality(input({ bodyText: body(mid, "Can you book a call with me?") })))).toContain("cta_pressure");
    expect(codes(evaluateDraftQuality(input()))).not.toContain("cta_pressure");
  });

  it("8. signature: sender, company and website", () => {
    expect(codes(evaluateDraftQuality(input({ signature: "Best regards,\nOutreach Team" })))).toContain("signature_incomplete");
    expect(codes(evaluateDraftQuality(input()))).not.toContain("signature_incomplete");
  });

  it("keeps it concise but substantive", () => {
    expect(codes(evaluateDraftQuality(input({ bodyText: "Dear Neha,\n\nWould it be useful to talk?" })))).toContain("too_short");
    expect(codes(evaluateDraftQuality(input({ bodyText: body(mid + " " + "We have a lot more to say about this. ".repeat(20)) })))).toContain("too_long");
  });
});

describe("the pitch angle must rest on evidence", () => {
  it("rejects an angle that restates an assumed pain point", () => {
    const r = evaluateDraftQuality(input({ pitchAngle: "Connect Wipro's limited bandwidth with the service." }));
    expect(errorCodes(r)).toContain("unsupported_pitch_angle");
  });
  it("accepts an angle built on a verified fact or the contact's role", () => {
    expect(errorCodes(evaluateDraftQuality(input({ pitchAngle: "Offer a perspective on AI-driven engineering productivity for a technology services company." })))).not.toContain("unsupported_pitch_angle");
  });
});

describe("feedback and the standard itself", () => {
  it("turns a failing report into actionable feedback for the model", () => {
    const r = evaluateDraftQuality(input({ bodyText: "Hi Neha,\n\nI came across Wipro. Many teams struggle with delivery.\n\nWould you chat?" }));
    const fb = qualityFeedback(r);
    expect(fb).toMatch(/did not meet our outreach standard/);
    expect(fb).toMatch(/\[error\]/);
  });

  it("gives the model all eight parts, the reference example and the no-invented-pain-points rule", () => {
    const p = outreachStandardPrompt(COMPANY);
    for (const part of ["Subject line", "Opening", "Who we are", "Prospect-specific business context", "Relevant value proposition", "Consultative positioning", "CTA", "Signature"]) expect(p).toContain(part);
    expect(p).toContain(COMPANY);
    expect(p).toContain("Never invent a pain point");
    expect(p).toContain(OUTREACH_EXAMPLE);
  });
});
