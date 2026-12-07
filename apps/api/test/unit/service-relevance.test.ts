import { describe, expect, it } from "vitest";
import type { EvidenceItem, Persona, QualificationOutput } from "@mailapp/shared";
import { finaliseQualification, serviceRelevance, type MatchableService } from "../../src/modules/pipeline/qualification.js";

const svc = (id: string, name: string, description: string, targetAudience: string, tags: string[], valueProps: string[]): MatchableService => ({ id, name, description, targetAudience, tags, valueProps });

const alma = svc("11111111-1111-4111-8111-111111111111", "Somvanshi Alma Academy", "Academy management software that unifies enquiries, admissions, batches, fees and performance across coaching, skill and sports academies.", "Coaching, skill and sports academies and institutes in India", ["education", "academy", "coaching", "franchise", "india"], ["Enquiries, admissions, batches, fees and performance in one platform"]);
const basalt = svc("22222222-2222-4222-8222-222222222222", "Somvanshi Basalt", "An AI agent control plane that sits above every AI coding agent an organisation runs.", "Organisations running AI coding agents", ["ai", "agents", "governance", "engineering"], ["One identity, boundary, guardrail, test, approval and audit model across every AI coding agent"]);
const dolomite = svc("33333333-3333-4333-8333-333333333333", "Somvanshi Dolomite", "An AI-native fleet maintenance authorisation network connecting fleet management companies with the repair shops servicing their vehicles.", "Fleet management companies and the repair shops servicing their vehicles", ["fleet", "maintenance", "ai", "authorisation"], ["Each repair-order line item gets its own decision"]);
const catalogue = [alma, basalt, dolomite];

const verified = (claim: string): EvidenceItem => ({ claim, category: "company", basis: "verified", sourceUrl: "https://example.test/", excerpt: claim });

function persona(over: Partial<Persona> = {}): Persona {
  return {
    companySummary: "",
    companyOffering: [],
    industry: "IT services",
    companySizeSignal: "",
    personRoleSummary: "",
    likelyPriorities: [],
    painPoints: ["limited bandwidth", "manual processes", "scaling challenges"],
    recentSignals: [],
    personalisationHooks: [],
    sources: [],
    evidence: [verified("Wipro blends consulting and AI expertise across design, engineering and operations")],
    opportunities: [],
    confidence: "medium",
    notes: "",
    ...over,
  };
}

const wipro = { jobTitle: "Director, Engineering Productivity", industry: "IT services", company: "Wipro" };

describe("serviceRelevance", () => {
  it("finds nothing that connects Alma Academy to Wipro's Director of Engineering Productivity (the reported bad match)", () => {
    const r = serviceRelevance(alma, persona(), wipro)!;
    expect(r.level).toBe("none");
    expect(r.score).toBe(0);
  });

  it("connects Basalt to an engineering-productivity role at an IT services company", () => {
    const r = serviceRelevance(basalt, persona(), wipro)!;
    expect(r.level).toBe("strong");
    expect(r.shared).toContain("engin");
  });

  it("connects Dolomite to a fleet role, and ranks it above the other services", () => {
    const lead = { jobTitle: "Head of Fleet Operations", industry: "Logistics", company: "Delhivery" };
    const p = persona({ industry: "Logistics", evidence: [verified("Delhivery is an integrated logistics provider with express parcel and freight")] });
    const scores = catalogue.map((s) => [s.name, serviceRelevance(s, p, lead)!.score] as const).sort((a, b) => b[1] - a[1]);
    expect(scores[0][0]).toBe("Somvanshi Dolomite");
    expect(serviceRelevance(dolomite, p, lead)!.level).toBe("strong");
  });

  it("does not count words that appear in the company's own name as relevance", () => {
    // "Academy" in the name of a university is not evidence that an academy-management product fits it.
    const lead = { jobTitle: "Registrar", industry: "Higher education", company: "Manipal Academy of Higher Education" };
    const p = persona({ industry: "Higher education", evidence: [verified("Manipal Academy of Higher Education is a university")] });
    expect(serviceRelevance(alma, p, lead)!.level).not.toBe("strong");
  });

  it("ignores words that appear in every description (platform, software, services, India...)", () => {
    const p = persona({ industry: "software services India", evidence: [verified("A leading software platform and services provider in India")] });
    expect(serviceRelevance(alma, p, { jobTitle: "Manager", industry: "software", company: "X" })!.level).toBe("none");
  });

  it("returns null when the service record has nothing to compare, so it cannot be judged", () => {
    expect(serviceRelevance({ id: "x", name: "Bare" }, persona(), wipro)).toBeNull();
  });
});

describe("finaliseQualification applies the relevance guard", () => {
  const output = (service: MatchableService, over: Partial<QualificationOutput> = {}): QualificationOutput => ({
    outcome: "qualified",
    confidence: "high",
    summary: "Looks like a fit.",
    criteria: [],
    serviceMatch: { serviceId: service.id, serviceName: service.name, fitScore: 8, rationale: "Fits.", evidenceRefs: [1] },
    noServiceReason: "",
    ...over,
  });
  const opts = (lead = wipro) => ({ persona: persona(), services: catalogue, lead, minFitScore: 5, model: "test" });

  it("turns a confident 8/10 for an unrelated service into human review with no service (Wipro / Alma Academy)", () => {
    const r = finaliseQualification(output(alma), opts());
    expect(r.outcome).toBe("human_review");
    expect(r.service).toBeNull();
    expect(r.noServiceReason).toMatch(/not supported by the evidence/);
    expect(r.adjustments.join(" ")).toMatch(/shares nothing with the verified research or the contact's role/);
    expect(r.decidedBy).toBe("rules");
    expect(r.modelOutcome).toBe("qualified"); // the model's own answer is kept for the audit trail
  });

  it("lets a genuinely relevant service through unchanged", () => {
    const r = finaliseQualification(output(basalt), opts());
    expect(r.outcome).toBe("qualified");
    expect(r.service?.serviceName).toBe("Somvanshi Basalt");
    expect(r.adjustments).toEqual([]);
  });

  it("sends a weakly connected service to a person, keeping it as the suggestion", () => {
    const weak = svc("44444444-4444-4444-8444-444444444444", "Somvanshi Schemora", "Data integration that maps every field between systems, with operations visibility.", "Teams mapping data", ["data", "integration"], ["Maps each field"]);
    const r = finaliseQualification(output(weak), { ...opts(), services: [...catalogue, weak] });
    expect(r.outcome).toBe("human_review");
    expect(r.service?.serviceName).toBe("Somvanshi Schemora");
    expect(r.adjustments.join(" ")).toMatch(/weak \(only "[a-z]{4,}"/);
    expect(r.adjustments.join(" ")).not.toMatch(/\(only "[a-z]{1,5}"/); // whole words, not 5-letter stems
  });

  it("does not change an outcome that was not 'qualified' to begin with", () => {
    expect(finaliseQualification(output(alma, { outcome: "unqualified" }), opts()).outcome).toBe("unqualified");
  });

  it("skips the check when the catalogue record carries no description (backward compatible)", () => {
    const bare = { id: alma.id, name: alma.name };
    const r = finaliseQualification(output(alma), { ...opts(), services: [bare] });
    expect(r.outcome).toBe("qualified");
  });
});
