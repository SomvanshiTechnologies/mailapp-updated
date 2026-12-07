/**
 * Somvanshi Technologies' outreach standard: the single definition used by BOTH the drafting prompt and the
 * automated draft-quality checks, so what the model is told and what we verify cannot drift apart.
 *
 * It encodes eight parts of a first email (subject, opening, who we are, prospect-specific context, value
 * proposition, consultative positioning, CTA, signature) and the style around them: consultative, professional,
 * confident, concise, and honest about what the research does and does not support.
 */

export const DEFAULT_COMPANY_NAME = process.env.OUTREACH_COMPANY_NAME?.trim() || "Somvanshi Technologies";

/** The standard as the drafting model sees it. */
/**
 * A reference email for a lead where a relevant service is matched but the research is thin: neutral and honest
 * about what we know, role-relevant, one low-pressure question. Shown to the model as the quality bar, to be
 * adapted to the actual lead and service (never copied).
 */
export const OUTREACH_EXAMPLE = `Example of the quality bar (body only; adapt to the actual lead and service, never copy):
Subject: Exploring AI-driven engineering productivity

Dear Neha,

I hope you're doing well.

I'm reaching out from Somvanshi Technologies, where we work on AI-led enterprise transformation and intelligent automation.

Given your focus on Engineering Productivity at Wipro, I wanted to introduce our work in applying AI to streamline workflows and improve operational efficiency across technology teams.

We'd be happy to share a perspective on how AI-driven approaches could be applied to engineering workflows, tailored to your team's context and priorities.

Would you be open to a brief conversation next week?`;

export function outreachStandardPrompt(companyName: string = DEFAULT_COMPANY_NAME): string {
  return `## Outreach standard
You write like a thoughtful enterprise sales representative at ${companyName}, not like a template. Great enterprise cold emails are not long or fancy: they give clear business context, credible positioning, one piece of relevant value, and a low-friction next step.

Every FIRST email has these eight parts, in this order:

1. Subject line: short (2 to 6 words), relevant and not clickbait. Name the topic, for example "IT service desk automation". No question marks, exclamation marks, ALL CAPS, or hooks like "Quick question".
2. Opening: the greeting line ("Hi Priya," or "Dear Priya,"), then a professional, natural, direct opening sentence such as "I hope you're doing well." No filler and no fake personalisation. Never write "I noticed your website", "I came across your company" or similar.
3. Who we are and why we are writing: introduce ${companyName} and the relevant expertise, briefly (one sentence).
4. Prospect-specific business context: connect to a company initiative, business context or role-relevant opportunity that the VERIFIED evidence supports. If the evidence is weak or absent, do not pretend to know the company: say neutrally and honestly why the topic is relevant to their role, or simply ask.
5. Relevant value proposition: what we can help with, as 2 to 4 relevant capabilities of the ONE recommended service. Never list several services or dump the catalogue.
6. Consultative positioning: offer a perspective, a use case or a discussion tailored to their context. Never claim results, numbers, customers, case studies or guarantees that are not in the service's proof points or the verified evidence.
7. CTA: exactly one simple, low-pressure question that invites a conversation, tailored to their context (for example "Would it be useful to compare notes on how this could look for your team?"). No deadlines, no "book a call", no pressure.
8. Signature: added automatically (sender, company, website). Do not write it.

Style: consultative, professional and confident. Concise but substantive: about 70 to 130 words in short paragraphs, plain words, short sentences. No hype (revolutionary, game-changing, cutting-edge, best-in-class, synergy, unlock, supercharge).

Facts and pain points:
- State only what the VERIFIED evidence supports as fact about the company. Inferences must be hedged or asked as a question. Assumptions never appear.
- Never invent a pain point and never assert one ("Many companies struggle with...", "teams like yours...", "this slows you down"). Ask, or leave it out.
- Never claim to know something about them that the evidence does not contain.

Follow-ups (step 2 and later): do not re-introduce the company or repeat the first email. Add one new angle (a use case, a relevant capability, a different question), keep it to about 40 to 90 words, and end with one low-pressure question.

${OUTREACH_EXAMPLE}`;
}

/**
 * Phrases the standard rules out. "error" phrases are the generic openers and claims the standard names explicitly;
 * "warning" phrases are filler and hype that weaken an email but do not make it wrong.
 */
export const BANNED_PHRASES: Array<{ pattern: RegExp; label: string; severity: "error" | "warning" }> = [
  { pattern: /\bi (?:noticed|saw|spotted|came across|stumbled (?:up)?on|was (?:browsing|looking at)) (?:your|the) (?:web ?site|company|page|profile|linkedin)/i, label: "I noticed / came across your website", severity: "error" },
  { pattern: /\bi (?:came across|stumbled (?:up)?on) /i, label: "I came across", severity: "error" },
  { pattern: /\bmany (?:companies|teams|organi[sz]ations|businesses|institutions|schools|leaders)\b[^.?!]{0,60}\b(?:struggle|tell us|face|find it|are (?:facing|dealing))/i, label: "Many companies struggle with / tell us", severity: "error" },
  { pattern: /\b(?:teams|companies|leaders) like yours\b/i, label: "teams like yours", severity: "error" },
  { pattern: /\bin today'?s (?:fast[- ]paced|digital|competitive|ever[- ]changing)\b/i, label: "in today's fast-paced world", severity: "error" },
  { pattern: /\btouch base\b|\bcircle back\b|\bpick your brain\b|\bjust (?:wanted|checking)\b/i, label: "filler (touch base / circle back / just wanted)", severity: "warning" },
  { pattern: /\bquick (?:call|chat|question|sync)\b/i, label: "quick call / question", severity: "warning" },
  { pattern: /\b(?:revolutioni[sz]\w*|game[- ]chang\w*|cutting[- ]edge|best[- ]in[- ]class|world[- ]class|next[- ]level|synerg\w*|supercharge\w*|unlock\w*|seamless\w*|turnkey|state[- ]of[- ]the[- ]art)\b/i, label: "hype wording", severity: "warning" },
];

/** Things only a person who already knows the company could write: errors when the evidence contains nothing. */
export const KNOWLEDGE_CLAIMS = /\b(?:congratulations|i (?:saw|read|heard|follow)|your (?:recent|latest|new|growth|expansion|launch|announcement|journey)|as you (?:know|grow|scale|expand)|since you (?:launched|started|opened))\b/i;

/** Assertions about the prospect's problems. Fine as a question; an error as a statement the evidence does not back. */
export const PAIN_ASSERTIONS = /\b(?:struggl\w+|challenges? (?:with|in|of)|pain points?|slows? (?:you|them|your \w+) down|tell us that|are (?:facing|dealing with|battling)|you(?:'re| are) (?:probably|likely|surely)|bottlenecks?)\b/i;

/** Claims of results or social proof. Errors unless a proof point or verified evidence contains them. */
export const RESULT_CLAIMS = /\b(?:guarantee\w*|proven|case stud(?:y|ies)|clients like|customers (?:include|such as)|trusted by|used by|helped \w+(?: \w+)? (?:to )?(?:reduce|increase|cut|save|grow|improve))\b/i;

/** Pressure that the "low-friction CTA" rule forbids outright. */
export const HARD_PRESSURE = /\b(?:act now|limited time|this week only|by (?:monday|tuesday|wednesday|thursday|friday|eod|end of (?:day|week))|asap|urgent\w*|don'?t miss|last chance)\b/i;

/** Asking for a meeting is allowed to be implied, but "book / schedule a call" is not a low-pressure question. */
export const MEETING_PUSH = /\b(?:book|schedule|set up|grab) (?:a |an |the |some )?(?:\w+ )?(?:call|meeting|demo|slot)\b/i;

export const SUBJECT_CLICKBAIT = /\b(?:quick (?:question|call|chat)|urgent|important|last chance|free|opportunity for you|don'?t miss|you won'?t believe|re:|fwd:)/i;
