import { generateWithFailover } from '../../providers/llm/index.js';
import type { CoachLanguage, CoachMode } from './coach.prompts.js';

export interface TranscriptTurn {
  role: 'user' | 'assistant';
  text: string;
  durationMs?: number;
  timestamp: string;
}

export interface CoachFeedback {
  scores: {
    clarity: number;
    structure: number;
    grammar: number;
    wordChoice: number;
    examples: number;
  };
  fillerWords: Record<string, number>;
  estimatedWpm: number | null;
  strengths: string[];
  improvements: string[];
  betterPhrasing: Array<{
    original: string;
    improved: string;
    reason: string;
  }>;
  nextFocus: string;
}

const FILLER_PHRASES = [
  'toh matlab',
  'you know',
  'actually',
  'basically',
  'literally',
  'matlab',
  'yaar',
  'like',
  'um',
  'uh',
];

/**
 * Deterministically counts English and Hinglish filler words across user turns only.
 */
export function analyzeFillerWords(turns: TranscriptTurn[]): Record<string, number> {
  const userText = turns
    .filter((t) => t.role === 'user')
    .map((t) => t.text.toLowerCase())
    .join(' ');

  const counts: Record<string, number> = {};
  for (const phrase of FILLER_PHRASES) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'gi');
    const matches = userText.match(regex);
    if (matches && matches.length > 0) {
      counts[phrase] = matches.length;
    }
  }
  return counts;
}

/**
 * Deterministically computes words-per-minute when durationMs is available on user turns.
 */
export function calculateEstimatedWpm(turns: TranscriptTurn[]): number | null {
  const timedTurns = turns.filter(
    (t) => t.role === 'user' && typeof t.durationMs === 'number' && t.durationMs > 0
  );
  if (timedTurns.length === 0) return null;

  const totalWords = timedTurns.reduce(
    (sum, t) => sum + t.text.trim().split(/\s+/).filter(Boolean).length,
    0
  );
  const totalMinutes =
    timedTurns.reduce((sum, t) => sum + (t.durationMs ?? 0), 0) / 60000;

  if (totalMinutes <= 0) return null;
  return Math.round(totalWords / totalMinutes);
}

/**
 * Evaluates a completed Coach session using deterministic metrics + evidence-only LLM rubric.
 */
export async function evaluateCoachSession(
  mode: CoachMode,
  language: CoachLanguage,
  topic: string,
  transcript: TranscriptTurn[]
): Promise<CoachFeedback> {
  const fillerWords = analyzeFillerWords(transcript);
  const estimatedWpm = calculateEstimatedWpm(transcript);

  const userTurns = transcript.filter((t) => t.role === 'user');
  if (userTurns.length === 0) {
    return {
      scores: { clarity: 1, structure: 1, grammar: 1, wordChoice: 1, examples: 1 },
      fillerWords,
      estimatedWpm,
      strengths: [],
      improvements: ['No user responses were recorded in this session.'],
      betterPhrasing: [],
      nextFocus: 'Complete at least 2–3 spoken or typed turns before ending a session.',
    };
  }

  const formattedTranscript = transcript
    .map((t) => `${t.role === 'user' ? 'USER' : 'JARVIS'}: ${t.text}`)
    .join('\n');

  const systemPrompt = `You are a candid, evidence-based Communication & Interview Coach.
Analyze ONLY the observable text in the USER turns below.
STRICT HONESTY RULES:
- Judge ONLY clarity, sentence structure, grammar, word choice, and concrete examples.
- NEVER make unsupported claims about the user's personality, emotions, or "confidence level".
- Cite exact phrases from the user's transcript for "betterPhrasing" rewrites.

Return ONLY valid JSON with no markdown fences:
{
  "scores": {
    "clarity": 1..10,
    "structure": 1..10,
    "grammar": 1..10,
    "wordChoice": 1..10,
    "examples": 1..10
  },
  "strengths": ["..."],
  "improvements": ["..."],
  "betterPhrasing": [
    { "original": "...", "improved": "...", "reason": "..." }
  ],
  "nextFocus": "one concrete focus for the next practice session"
}`;

  const { reply } = await generateWithFailover(
    [
      {
        role: 'user',
        content: `Mode: ${mode}\nLanguage: ${language}\nTopic: ${topic}\nFiller counts: ${JSON.stringify(
          fillerWords
        )}\n\nTranscript:\n${formattedTranscript}`,
      },
    ],
    systemPrompt
  );

  const cleaned = reply.replace(/```json|```/gi, '').trim();
  const parsed = JSON.parse(cleaned) as Omit<CoachFeedback, 'fillerWords' | 'estimatedWpm'>;

  const clamp = (n: unknown) =>
    typeof n === 'number' ? Math.max(1, Math.min(10, Math.round(n))) : 5;

  return {
    scores: {
      clarity: clamp(parsed.scores?.clarity),
      structure: clamp(parsed.scores?.structure),
      grammar: clamp(parsed.scores?.grammar),
      wordChoice: clamp(parsed.scores?.wordChoice),
      examples: clamp(parsed.scores?.examples),
    },
    fillerWords,
    estimatedWpm,
    strengths: Array.isArray(parsed.strengths) ? parsed.strengths : [],
    improvements: Array.isArray(parsed.improvements) ? parsed.improvements : [],
    betterPhrasing: Array.isArray(parsed.betterPhrasing) ? parsed.betterPhrasing : [],
    nextFocus: typeof parsed.nextFocus === 'string' ? parsed.nextFocus : '',
  };
}
