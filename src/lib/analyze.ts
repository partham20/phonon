import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { config } from "./config";
import type { Analysis, Segment } from "./types";

const AnalysisSchema = z.object({
  title: z.string().describe("Short title, max 8 words, in English"),
  summary: z.string().describe("3-6 sentence summary in English"),
  mood: z.string().describe("One or two words for the owner's mood/tone, e.g. calm, rushed, irritated"),
  topics: z.array(z.string()).describe("2-6 short topic tags, lowercase English"),
  items: z.array(
    z.object({
      kind: z.enum(["todo", "shopping", "promise", "decision"]),
      text: z.string().describe("The item in plain English; keep product names as said"),
      who: z.string().nullable().describe("Who owns it / who made the promise, using the speaker names given"),
      due: z.string().nullable().describe("Due date/time as said, else null"),
      at_s: z.number().nullable().describe("Start time in seconds of the segment where it was said"),
    }),
  ),
});

const SYSTEM = `You analyse transcripts of everyday conversations recorded (with consent) by their owner, a Tamil and English speaker in India.
Transcripts may be in Tamil script, English, or Tanglish (Tamil in Latin script mixed with English). Understand all three.
Extract only what was actually said. Never invent items. Kinds:
- todo: a task someone should do
- shopping: something to buy (one item per entry, include quantity if said)
- promise: someone committed to do something for someone else (who = the person promising)
- decision: something agreed or decided
Write all output text in English.`;

export function formatTranscript(segments: (Segment & { person?: string | null })[], owner: string): string {
  const name = (s: Segment & { person?: string | null }) => s.person || `Speaker ${s.speaker}`;
  return [
    `Owner of this recording: ${owner}`,
    ...segments.map((s) => `[${s.start.toFixed(1)}s] ${name(s)}: ${s.text}`),
  ].join("\n");
}

export interface Analyzer {
  analyze(transcript: string): Promise<Analysis>;
  daily(date: string, material: string): Promise<string>;
}

export class ClaudeAnalyzer implements Analyzer {
  private client = new Anthropic();

  async analyze(transcript: string): Promise<Analysis> {
    const res = await this.client.beta.messages.parse({
      model: config.claudeModel,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(AnalysisSchema) },
      system: SYSTEM,
      messages: [{ role: "user", content: transcript }],
    });
    if (res.stop_reason === "refusal") throw new Error("Claude declined to analyse this transcript");
    if (!res.parsed_output) throw new Error(`Claude returned no analysis (stop: ${res.stop_reason})`);
    return res.parsed_output;
  }

  async daily(date: string, material: string): Promise<string> {
    const res = await this.client.beta.messages.create({
      model: config.claudeModel,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system:
        "You write a short daily digest in Markdown from a person's recorded conversations. Sections: ## Summary (3-5 bullets), ## To-do, ## Shopping, ## Promises, ## Decisions, ## Reflection (1-3 sentences on mood and patterns). Omit empty sections. English only. Use only what is given.",
      messages: [{ role: "user", content: `Date: ${date}\n\n${material}` }],
    });
    if (res.stop_reason === "refusal") throw new Error("Claude declined to write the daily summary");
    return res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
  }
}

export class MockAnalyzer implements Analyzer {
  async analyze(transcript: string): Promise<Analysis> {
    const items: Analysis["items"] = [];
    if (/paal|milk/i.test(transcript))
      items.push({ kind: "shopping", text: "Milk, 2 packets", who: null, due: null, at_s: 4.5 });
    if (/thakkali|tomato/i.test(transcript))
      items.push({ kind: "shopping", text: "Tomatoes, 1 kg", who: null, due: null, at_s: 4.5 });
    if (/promise/i.test(transcript))
      items.push({ kind: "promise", text: "Buy groceries before 7 pm", who: "Speaker 0", due: "7 pm", at_s: 10.1 });
    return { title: "Groceries before office", summary: "Mock summary.", mood: "calm", topics: ["groceries"], items };
  }
  async daily(date: string): Promise<string> {
    return `# ${date}\n\n## Summary\n- Mock daily summary.`;
  }
}

export function analyzer(): Analyzer {
  return config.llm === "mock" ? new MockAnalyzer() : new ClaudeAnalyzer();
}
