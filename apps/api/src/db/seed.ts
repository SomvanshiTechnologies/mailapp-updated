import { fileURLToPath } from "node:url";
import path from "node:path";
import { getConfig } from "../config.js";
import { createDb } from "./client.js";
import { instructionDocs, users } from "./schema.js";
import { hashPassword } from "../modules/auth/password.js";

export const DEFAULT_INSTRUCTIONS = [
  {
    kind: "tone" as const,
    title: "Default tone",
    content: `Consultative, professional and confident. Write like a thoughtful enterprise sales representative, not like a template.
- Plain words and short sentences. Say what we do and why it may matter to them.
- No hype words (revolutionary, game-changing, cutting-edge, best-in-class, synergy, unlock).
- No exclamation marks. No emojis.
- Never assert a problem the prospect has unless the research shows it. Ask, or leave it out.`,
  },
  {
    kind: "format" as const,
    title: "Default format",
    content: `- Subject: 2-6 words naming the topic, for example "IT service desk automation". No question marks, no hooks.
- Greeting on its own line ("Hi Priya," or "Dear Priya,"), then a natural opening such as "I hope you're doing well."
- Introduce the company and its relevant expertise in one sentence.
- One paragraph of prospect-specific context, only from verified research; if the evidence is thin, a neutral and honest role-based line.
- One relevant service as 2-4 capabilities, then an offer of a perspective tailored to their context. No claimed results.
- Exactly one call to action, a simple low-pressure question. 70-130 words in total.
- No bullet points, no bold, no links in the body. Do not include a signature; it is added automatically.`,
  },
  {
    kind: "rules" as const,
    title: "Default rules",
    content: `- Never invent facts, numbers, customer names, case studies or quotes.
- Never say "I noticed your website", "I came across your company" or "Many companies struggle with...".
- Never mention pricing or discounts.
- Never claim we have worked with the recipient's competitors unless a proof point says so explicitly.
- Do not reference private or sensitive information about the person.
- Follow-ups must add something new (a use case, a different angle) rather than repeating the first email.`,
  },
  {
    kind: "signature" as const,
    title: "Default signature",
    content: `Warm regards,
Somvanshi Technologies
https://somvanshitechnologies.com/`,
  },
];

export async function seed(connectionString: string, opts: { adminEmail?: string; adminPassword?: string; log?: (m: string) => void } = {}): Promise<void> {
  const log = opts.log ?? console.log;
  const handle = createDb(connectionString, { max: 2 });
  try {
    const existingUsers = await handle.db.select({ id: users.id }).from(users).limit(1);
    if (existingUsers.length === 0) {
      if (!opts.adminEmail || !opts.adminPassword) {
        log("No users exist and SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD not set; skipping admin creation");
      } else {
        await handle.db.insert(users).values({
          email: opts.adminEmail.toLowerCase(),
          name: "Administrator",
          passwordHash: await hashPassword(opts.adminPassword),
          role: "admin",
        });
        log(`Created admin user ${opts.adminEmail}`);
      }
    } else {
      log("Users already exist; skipping admin creation");
    }
    const docs = await handle.db.select({ id: instructionDocs.id }).from(instructionDocs).limit(1);
    if (docs.length === 0) {
      await handle.db.insert(instructionDocs).values(DEFAULT_INSTRUCTIONS.map((d) => ({ ...d, version: 1, isActive: true })));
      log(`Seeded ${DEFAULT_INSTRUCTIONS.length} default instruction documents`);
    }
  } finally {
    await handle.close();
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  const cfg = getConfig();
  seed(cfg.DATABASE_URL, { adminEmail: cfg.SEED_ADMIN_EMAIL, adminPassword: cfg.SEED_ADMIN_PASSWORD })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
