import type { DraftOutput, Persona } from "@mailapp/shared";
import type { ServiceRow } from "../../db/schema.js";
import type { DraftInput } from "../llm/provider.js";
import { BANNED_PHRASES, HARD_PRESSURE, KNOWLEDGE_CLAIMS, MEETING_PUSH, PAIN_ASSERTIONS, RESULT_CLAIMS, SUBJECT_CLICKBAIT } from "./outreach-standard.js";

/**
 * Draft-quality evaluation against the outreach standard (see outreach-standard.ts).
 *
 * The hard-rule validator checks mechanics (word limits, banned phrases, links). This checks what makes an email
 * read like a thoughtful enterprise sales rep wrote it: a real introduction, context that the research genuinely
 * supports, one relevant service tied to that context, no invented pain points or results, and one low-pressure
 * question. It is deterministic and runs before a person ever sees the draft.
 */

export type QualityCode =
  | "subject_long"
  | "subject_clickbait"
  | "generic_opening"
  | "cliche"
  | "hype"
  | "missing_intro"
  | "unsupported_claim"
  | "invented_pain_point"
  | "unverified_result"
  | "no_context"
  | "weak_service_link"
  | "weak_value_prop"
  | "catalogue_dump"
  | "unsupported_pitch_angle"
  | "cta_missing"
  | "cta_multiple"
  | "cta_pressure"
  | "too_short"
  | "too_long"
  | "long_paragraph"
  | "signature_incomplete";

export interface QualityIssue {
  code: QualityCode;
  severity: "error" | "warning";
  message: string;
}

export interface QualityReport {
  /** 0-100. Errors cost 20 points, warnings 6. */
  score: number;
  /** No errors. Warnings alone do not stop a draft reaching review. */
  passed: boolean;
  issues: QualityIssue[];
}

export interface QualityInput {
  subject: string;
  bodyText: string;
  step: number;
  companyName: string;
  persona: Persona;
  lead: { firstName?: string | null; company?: string | null; jobTitle?: string | null; industry?: string | null };
  /** The service being pitched (from qualification, else the model's own pick). */
  service: Pick<ServiceRow, "name" | "description" | "valueProps" | "proofPoints"> | null;
  catalogue: Array<Pick<ServiceRow, "name">>;
  signature: string;
  stepGuidance?: string;
  /** The drafter's stated angle; it must rest on evidence, not on assumed pain points. */
  pitchAngle?: string;
}

const STOP = new Set(["the", "and", "for", "with", "that", "this", "are", "was", "were", "has", "have", "its", "our", "their", "from", "into", "than", "but", "not", "you", "your", "all", "can", "will", "how", "what", "who", "one", "any", "may", "also", "use", "get", "service", "services", "company", "business", "platform", "software", "solution", "solutions", "team", "teams", "help", "helps", "work", "works", "connect", "offer", "offers", "offering", "across", "focus", "role", "perspective"]);

const squash = (s: string): string => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

/** Significant words reduced to a short stem, so "delivers" and "delivery" count as the same word. */
const stems = (s: string): string[] =>
  squash(s)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP.has(t))
    .map((t) => t.slice(0, 5));

const wordCount = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;

/** Share of `needle`'s stems present in `hay`'s stems. */
function overlap(needle: string, hay: Set<string>): number {
  const n = stems(needle);
  if (!n.length) return 0;
  return n.filter((t) => hay.has(t)).length / n.length;
}

const sentencesOf = (text: string): string[] => text.split(/(?<=[.?!])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

/** The body without its greeting line ("Hi Priya,"). */
function withoutGreeting(body: string): string {
  const lines = body.trim().split("\n");
  if (lines[0] && /^(?:hi|hello|dear|hey)\b[^.?!]*,?\s*$/i.test(lines[0].trim())) lines.shift();
  return lines.join("\n").trim();
}

function verifiedEvidence(p: Persona): Array<{ claim: string; excerpt: string }> {
  return (p.evidence ?? []).filter((e) => e.basis === "verified").map((e) => ({ claim: e.claim ?? "", excerpt: e.excerpt ?? "" }));
}

export function evaluateDraftQuality(input: QualityInput): QualityReport {
  const issues: QualityIssue[] = [];
  const add = (code: QualityCode, severity: "error" | "warning", message: string) => {
    if (!issues.some((i) => i.code === code && i.message === message)) issues.push({ code, severity, message });
  };

  const first = input.step === 1;
  const body = input.bodyText.trim();
  const content = withoutGreeting(body);
  const paragraphs = content.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const sentences = sentencesOf(content);
  const words = wordCount(content);
  const verified = verifiedEvidence(input.persona);
  const verifiedText = verified.map((v) => `${v.claim} ${v.excerpt}`).join(" ");
  const verifiedStems = new Set(stems(verifiedText));

  // ---- 1. Subject: short, relevant, non-clickbait.
  const subject = input.subject.trim();
  if (first) {
    if (wordCount(subject) > 7 || subject.length > 60) add("subject_long", "warning", `The subject is too long (${wordCount(subject)} words). Use 2 to 6 words that name the topic.`);
    if (/[?!]/.test(subject) || SUBJECT_CLICKBAIT.test(subject) || /\b[A-Z]{4,}\b/.test(subject)) {
      add("subject_clickbait", "error", "The subject reads like clickbait. Name the topic plainly, for example \"IT service desk automation\". No question marks, exclamation marks, ALL CAPS or hooks such as \"Quick question\".");
    }
  }

  // ---- 2. Opening: professional and direct, no fake personalisation.
  if (first) {
    const opening = sentences.slice(0, 2).join(" ");
    if (/^(?:i|we) (?:noticed|saw|spotted|came across|stumbled|read|was (?:browsing|looking))\b/i.test(sentences[0] ?? "") || /\byour web ?site\b/i.test(opening)) {
      add("generic_opening", "error", "The opening leans on \"I noticed / came across your website\". Open plainly (for example \"I hope you're doing well.\") and introduce who we are.");
    }
  }

  // ---- Generic phrases and hype anywhere in the email.
  for (const b of BANNED_PHRASES) {
    if (b.pattern.test(content)) add(b.severity === "error" ? "cliche" : "hype", b.severity, `Avoid the generic phrase "${b.label}".`);
  }

  // ---- 3. Who we are: the company is introduced (first emails only).
  if (first) {
    // "Somvanshi Alma Academy" is a product name, not an introduction of the company: the full name is required.
    if (!squash(content).includes(squash(input.companyName))) add("missing_intro", "error", `The email never introduces ${input.companyName}. Add one sentence on who we are and our relevant expertise.`);
  }

  // ---- 4. Prospect-specific context: only what the evidence supports.
  if (first) {
    if (verified.length > 0) {
      const bodyStems = new Set(stems(content));
      const grounded = verified.some((v) => {
        const company = new Set(stems(input.lead.company ?? ""));
        const s = [...new Set(stems(`${v.claim} ${v.excerpt}`))].filter((t) => !company.has(t));
        return s.filter((t) => bodyStems.has(t)).length >= 2;
      });
      if (!grounded) add("no_context", "warning", "Verified research exists but the email does not use any of it. Connect to one evidenced initiative or business context.");
    } else if (KNOWLEDGE_CLAIMS.test(content)) {
      add("unsupported_claim", "error", "The email implies knowledge of the company that the research does not contain. With weak evidence use a neutral, honest, role-based approach.");
    }
  }

  // ---- No invented or asserted pain points (questions are fine).
  for (const s of sentences) {
    if (s.endsWith("?") || !PAIN_ASSERTIONS.test(s)) continue;
    if (overlap(s, verifiedStems) >= 0.5) continue; // the evidence says it
    add("invented_pain_point", "error", `"${s.slice(0, 90)}" asserts a problem the evidence does not support. Ask about it as a question or leave it out.`);
  }

  // ---- 5. Value proposition: one relevant service, 2 to 4 capabilities, no catalogue dump.
  if (input.service) {
    const bodyHay = new Set(stems(content));
    const nameStems = stems(input.service.name).filter((t) => t !== "somva");
    const namesIt = nameStems.some((t) => bodyHay.has(t));
    // A first email often describes the capability without naming the product, so the capability counts as the link.
    const capabilityStems = new Set(stems([input.service.description, ...input.service.valueProps].join(" ")));
    const sharedCapability = [...new Set(stems(content))].filter((t) => capabilityStems.has(t)).length;
    if (!namesIt && sharedCapability < 2) {
      add("weak_service_link", "error", `The email does not connect to the recommended service, ${input.service.name}. Describe what it helps with in their context.`);
    }
    if (input.service.valueProps.length && !input.service.valueProps.some((vp) => overlap(vp, bodyHay) >= 0.5) && sharedCapability < 3) {
      add("weak_value_prop", "warning", `Describe two to four capabilities of ${input.service.name} using its value propositions.`);
    }
    const others = input.catalogue.filter((c) => c.name !== input.service!.name && squash(content).includes(squash(c.name).replace(/^somvanshi /, "")));
    if (others.length >= 1) add("catalogue_dump", "error", `The email mentions other services (${others.map((o) => o.name).join(", ")}). Focus on the one recommended service.`);
  }

  // ---- The pitch angle must rest on evidence, not on assumed pain points.
  if (input.pitchAngle && input.pitchAngle.trim()) {
    const angle = new Set(stems(input.pitchAngle));
    const assumed = (input.persona.painPoints ?? []).find((pp) => {
      const ps = stems(pp);
      return ps.length > 0 && ps.filter((t) => angle.has(t)).length / ps.length >= 0.5;
    });
    const company = new Set(stems(input.lead.company ?? ""));
    const painStems = new Set(stems(assumed ?? ""));
    const backed = [...angle].filter((t) => verifiedStems.has(t) && !company.has(t) && !painStems.has(t)).length;
    if (assumed && backed < 2) {
      add("unsupported_pitch_angle", "error", `The pitch angle is built on the assumed pain point "${assumed}", which the research does not evidence. Base the angle on verified facts or on the contact's role.`);
    }
  }

  // ---- 6. Consultative positioning: no unverified results, numbers or social proof.
  const allowed = squash(
    [
      verifiedText,
      input.lead.company ?? "",
      input.stepGuidance ?? "",
      input.service ? [input.service.name, input.service.description, ...input.service.valueProps, ...input.service.proofPoints].join(" ") : "",
    ].join(" "),
  );
  const figures = content.match(/(?:[$₹€£]\s?\d[\d,.]*|\b\d[\d,.]*\s?(?:%|percent|x\b|×|k\b|million|crore|lakh|billion)|\b\d{3,}\b)/gi) ?? [];
  for (const f of figures) {
    if (!allowed.includes(squash(f))) add("unverified_result", "error", `The figure "${f.trim()}" is not in the research or the service's proof points. Remove it or the claim around it.`);
  }
  const result = content.match(RESULT_CLAIMS);
  if (result) {
    const supported = (input.service?.proofPoints ?? []).some((p) => squash(p).includes(squash(result[0])));
    if (!supported) add("unverified_result", "error", `"${result[0]}" claims a result or social proof that nothing supports. Offer a perspective or use case instead.`);
  }

  // ---- 7. CTA: exactly one simple, low-pressure question.
  const questions = (content.match(/\?/g) ?? []).length;
  if (questions === 0) add("cta_missing", "error", "The email has no call to action. End with one simple, low-pressure question that invites a conversation.");
  else {
    if (questions > 1) add("cta_multiple", "warning", `The email asks ${questions} questions. Keep exactly one CTA.`);
    const last = paragraphs[paragraphs.length - 1] ?? "";
    if (!last.includes("?")) add("cta_multiple", "warning", "The question should close the email as its final paragraph.");
  }
  if (HARD_PRESSURE.test(content)) add("cta_pressure", "error", "Remove the deadline or pressure wording. The next step must be low-friction.");
  else if (MEETING_PUSH.test(content)) add("cta_pressure", "warning", "\"Book / schedule a call\" is a meeting push. Ask a simple question that invites a conversation.");

  // ---- Concise but substantive.
  const [minWords, maxWords] = first ? [60, 150] : [25, 100];
  if (words < minWords) add("too_short", "warning", `The email is ${words} words. A first email needs enough substance (about 70 to 130 words).`);
  if (words > maxWords) add("too_long", words > maxWords + 40 ? "error" : "warning", `The email is ${words} words. Keep it concise (about ${first ? "70 to 130" : "40 to 90"}).`);
  if (paragraphs.some((p) => wordCount(p) > 70)) add("long_paragraph", "warning", "A paragraph is too long. Use short paragraphs, one idea each.");

  // ---- 8. Signature: consistent identity (checked once per run on the configured signature).
  const sig = input.signature.trim();
  const brand = squash(input.companyName).split(" ")[0];
  if (first && (!sig || (brand && !squash(sig).includes(brand)) || !/(?:https?:\/\/|\bwww\.|\b[a-z0-9-]+\.[a-z]{2,}\b)/i.test(sig))) {
    add("signature_incomplete", "warning", `The signature should carry the sender, ${input.companyName} and the website. Update the signature document in Instructions.`);
  }

  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.length - errors;
  return { score: Math.max(0, 100 - errors * 20 - warnings * 6), passed: errors === 0, issues };
}

/** Evaluate a drafted email using the same inputs the drafter saw. */
export function assessDraft(input: DraftInput, output: DraftOutput, companyName: string): QualityReport {
  const pitchedId = input.qualification?.service?.serviceId ?? output.selectedServices[0]?.serviceId;
  const service = input.services.find((s) => s.id === pitchedId) ?? null;
  return evaluateDraftQuality({
    subject: output.subject,
    bodyText: output.bodyText,
    step: input.step.step,
    companyName,
    persona: input.persona,
    lead: input.lead,
    service,
    catalogue: input.services,
    signature: input.instructions.signature,
    stepGuidance: input.step.guidance,
    pitchAngle: output.pitchAngle,
  });
}

/** Feedback handed back to the model when a draft misses the standard. */
export function qualityFeedback(report: QualityReport): string {
  const lines = report.issues.map((i) => `- [${i.severity}] ${i.message}`).join("\n");
  return `The previous draft did not meet our outreach standard (score ${report.score}/100):\n${lines}\nRewrite it following the eight-part standard, fix every error, and keep everything that was already good.`;
}
