import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestContext, req, json, loginAs, type TestContext } from "../helpers/context.js";
import { createCampaign } from "../helpers/fixtures.js";
import { emails, leads } from "../../src/db/schema.js";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({ WEBSITE_FETCH_ENABLED: "true", QUALIFICATION_ENABLED: "true" });
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await ctx.reset();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("northwind.example.com")) {
      return new Response(
        `<html><head><title>Northwind Technologies</title><meta name="description" content="Northwind blends consulting and AI expertise across design, engineering and operations"></head>
         <body><h1>AI-led engineering services</h1><h2>Engineering productivity and developer tooling</h2></body></html>`,
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }
    return new Response("unavailable", { status: 503, headers: { "content-type": "text/html" } });
  });
});
afterEach(() => vi.restoreAllMocks());

const SITE = "https://northwind.example.com";
// Columns: First Name, Last Name, Email, Company, Website, Job Title, Industry, Notes, Account Owner
const row = (email: string, notes = "") => ["Neha", "Joshi", email, "Northwind", SITE, "Director, Engineering Productivity", "IT services", notes, ""];

const academy = {
  // Sorts first alphabetically, so a naive "take the first service" model picks it for every lead.
  name: "A Academy Suite",
  description: "Academy management software that unifies enquiries, admissions, batches, fees and performance across coaching, skill and sports academies.",
  targetAudience: "Coaching, skill and sports academies and institutes",
  valueProps: ["Enquiries, admissions, batches, fees and performance in one platform"],
  proofPoints: [] as string[],
  tags: ["education", "academy", "coaching"],
};
const agentControl = {
  name: "B Agent Control",
  description: "An AI agent control plane that sits above every AI coding agent an organisation runs, for engineering teams.",
  targetAudience: "Organisations running AI coding agents",
  valueProps: ["One identity, guardrail and audit model across every AI coding agent", "Governed AI-assisted engineering workflows"],
  proofPoints: [] as string[],
  tags: ["ai", "agents", "engineering"],
};

async function addService(s: Awaited<ReturnType<typeof loginAs>>, svc: typeof academy) {
  const res = await req(ctx, s, { method: "POST", url: "/api/services", payload: svc });
  if (res.statusCode !== 200) throw new Error(res.body);
  return json(res).service as { id: string };
}

async function run(rows: unknown[][], services: Array<typeof academy>, payload: Record<string, unknown> = {}) {
  const s = await loginAs(ctx, "operator");
  const ids = [];
  for (const svc of services) ids.push((await addService(s, svc)).id);
  const c = await createCampaign(ctx, s, { rows: rows as never, payload: { serviceIds: ids, ...payload } });
  await req(ctx, s, { method: "POST", url: `/api/campaigns/${c.id}/start` });
  await ctx.queue.drain();
  const [lead] = await ctx.db.select().from(leads).where(eq(leads.campaignId, c.id));
  const drafts = await ctx.db.select().from(emails).where(eq(emails.leadId, lead.id));
  return { s, c, lead, drafts };
}

describe("service matching must be supported by the evidence (the Wipro / Academy case)", () => {
  it("matches a relevant service for an engineering-productivity role, not the first one in the catalogue", async () => {
    const { lead, drafts } = await run([row("neha@northwind.example.com")], [academy, agentControl]);
    expect(lead.qualificationStatus).toBe("qualified");
    expect(lead.qualification!.service?.serviceName).toBe("B Agent Control");
    expect(drafts).toHaveLength(1);
    expect(drafts[0].bodyText).not.toMatch(/academy|admissions|batches/i);
  });

  it("does not draft an email at all when the only service available has no connection to the prospect", async () => {
    const { lead, drafts } = await run([row("neha@northwind.example.com")], [academy]);
    expect(lead.status).toBe("on_hold");
    expect(lead.qualificationStatus).toBe("human_review");
    expect(lead.qualification!.service).toBeNull();
    expect(lead.qualification!.noServiceReason).toMatch(/no service in the catalogue is supported|not supported by the evidence/i);
    expect(drafts).toHaveLength(0); // no Academy sales email is generated
  });

  it("catches a model that confidently picks the wrong service (8/10), via the rule layer", async () => {
    // "mock:first-service" is the naive pick: the first catalogue entry, scored 8/10, citing generic company facts.
    const { lead, drafts } = await run([row("neha@northwind.example.com", "mock:first-service")], [academy, agentControl]);
    expect(lead.qualification!.modelOutcome).toBe("qualified");
    expect(lead.qualification!.outcome).toBe("human_review");
    expect(lead.qualification!.service).toBeNull();
    expect(lead.qualification!.adjustments.join(" ")).toMatch(/shares nothing with the verified research or the contact's role/);
    expect(lead.status).toBe("on_hold");
    expect(drafts).toHaveLength(0);
  });
});

describe("drafts follow the outreach standard before a person sees them", () => {
  it("writes a draft that passes the quality evaluation: company introduced, evidenced context, one question", async () => {
    const { drafts } = await run([row("neha@northwind.example.com")], [agentControl]);
    const body = drafts[0].bodyText;
    expect(body).toMatch(/Somvanshi Technologies/);
    expect(body).toMatch(/hope you're doing well/i);
    expect(body).not.toMatch(/noticed your website|came across|many (?:teams|companies)/i);
    expect((body.match(/\?/g) ?? []).length).toBe(1);
    const quality = (drafts[0].llmMeta as { quality: { passed: boolean; score: number } }).quality;
    expect(quality.passed).toBe(true);
    expect(quality.score).toBeGreaterThanOrEqual(80);
  });

  it("never builds the pitch angle on an assumed pain point", async () => {
    const { drafts, lead } = await run([row("neha@northwind.example.com")], [agentControl]);
    const angle = (drafts[0].llmMeta as { pitchAngle: string }).pitchAngle;
    for (const pain of lead.persona!.painPoints) expect(angle.toLowerCase()).not.toContain(pain.toLowerCase());
    expect(drafts[0].bodyText).not.toMatch(/limited bandwidth|manual processes|scaling challenges/i);
  });

  it("sends a generic first attempt back to the model with feedback, and keeps the compliant retry", async () => {
    const { drafts } = await run([row("neha@northwind.example.com", "mock:generic-draft")], [agentControl]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].bodyText).toMatch(/Somvanshi Technologies/);
    expect(drafts[0].bodyText).not.toMatch(/came across|noticed your website/i);
    expect((drafts[0].llmMeta as { attempt: number }).attempt).toBe(2);
    expect(ctx.metrics.totals.drafts_rejected_by_quality).toBe(1);
  });

  it("holds a draft that still fails the standard for a person, even in an auto-approval campaign", async () => {
    const { drafts } = await run([row("neha@northwind.example.com", "mock:always-generic")], [agentControl], { approvalMode: "auto" });
    expect(drafts).toHaveLength(1);
    expect(drafts[0].status).toBe("pending_review");
    expect(ctx.ses.sent).toHaveLength(0);
    const q = (drafts[0].llmMeta as { quality: { passed: boolean; issues: Array<{ code: string; severity: string }> } }).quality;
    expect(q.passed).toBe(false);
    expect(q.issues.filter((i) => i.severity === "error").map((i) => i.code)).toEqual(expect.arrayContaining(["generic_opening", "missing_intro"]));
  });

  it("still auto-sends a draft that meets the standard", async () => {
    const { drafts } = await run([row("neha@northwind.example.com")], [agentControl], { approvalMode: "auto" });
    expect(drafts[0].status).not.toBe("pending_review");
    expect(ctx.ses.sent).toHaveLength(1);
  });
});
