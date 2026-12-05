import { generateWithFailover } from '../../providers/llm/index.js';
import { upsertMemory, type MemoryCategory } from './memory.repository.js';

const EXTRACTION_SYSTEM_PROMPT = `You are a strict memory extraction filter for a personal AI assistant.
Analyze the user's message and decide if it contains a NEW, DURABLE personal fact, goal, project detail, habit, or preference worth remembering long-term.

RULES:
- NEVER extract passwords, API keys, tokens, bank/financial details, or one-off temporary questions.
- Return ONLY valid JSON with no markdown fences:
  If nothing durable: {"shouldSave": false}
  If durable: {"shouldSave": true, "category": "goal"|"preference"|"fact"|"habit", "content": "concise third-person or user-centric fact", "importance": 1..5}`;

interface ExtractionResult {
  shouldSave: boolean;
  category?: MemoryCategory;
  content?: string;
  importance?: number;
}

/**
 * Asynchronously extracts and saves a durable memory from a user message.
 * Skips trivial short messages (< 4 words) to protect free-tier quota.
 */
export async function extractAndSaveMemory(userId: string, message: string): Promise<void> {
  const wordCount = message.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount < 4) return;

  try {
    const { reply } = await generateWithFailover(
      [{ role: 'user', content: message }],
      EXTRACTION_SYSTEM_PROMPT
    );

    const cleaned = reply.replace(/```json|```/gi, '').trim();
    const parsed = JSON.parse(cleaned) as ExtractionResult;

    if (!parsed.shouldSave || !parsed.content) return;

    const validCategories: MemoryCategory[] = ['preference', 'goal', 'fact', 'habit'];
    const category: MemoryCategory = validCategories.includes(parsed.category as MemoryCategory)
      ? (parsed.category as MemoryCategory)
      : 'fact';

    const importance =
      typeof parsed.importance === 'number' && parsed.importance >= 1 && parsed.importance <= 5
        ? Math.round(parsed.importance)
        : 3;

    await upsertMemory(userId, category, parsed.content, importance);
  } catch (err) {
    console.warn('[Memory Extractor] Skipped extraction due to error:', err);
  }
}
