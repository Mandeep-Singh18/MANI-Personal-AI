import { getSupabaseAdmin } from '../../config/supabase.js';

export type MemoryCategory = 'preference' | 'goal' | 'fact' | 'habit';

export interface MemoryRecord {
  id: string;
  category: MemoryCategory;
  content: string;
  importance: number;
  created_at: string;
  updated_at: string;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'you', 'are', 'from', 'have',
  'what', 'when', 'where', 'which', 'about', 'into', 'your', 'just', 'like',
  'mein', 'hai', 'hain', 'kya', 'kaise', 'karna', 'rahi', 'raha',
]);

function extractKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOP_WORDS.has(w))
    )
  ).slice(0, 6);
}

/**
 * Retrieves memories matching keywords in queryText, falling back to top-importance memories.
 */
export async function getRelevantMemories(
  userId: string,
  queryText: string,
  limit = 8
): Promise<string[]> {
  const supabase = getSupabaseAdmin();
  const keywords = extractKeywords(queryText);

  if (keywords.length > 0) {
    const orFilter = keywords.map((kw) => `content.ilike.%${kw}%`).join(',');
    const { data: matched, error } = await supabase
      .from('memories')
      .select('category, content')
      .eq('user_id', userId)
      .or(orFilter)
      .order('importance', { ascending: false })
      .order('updated_at', { ascending: false })
      .limit(limit);

    if (!error && matched && matched.length > 0) {
      return matched.map((m) => `[${m.category}] ${m.content}`);
    }
  }

  const { data: fallback, error: fbError } = await supabase
    .from('memories')
    .select('category, content')
    .eq('user_id', userId)
    .order('importance', { ascending: false })
    .order('updated_at', { ascending: false })
    .limit(limit);

  if (fbError || !fallback) return [];
  return fallback.map((m) => `[${m.category}] ${m.content}`);
}

export async function listMemories(userId: string): Promise<MemoryRecord[]> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('memories')
    .select('id, category, content, importance, created_at, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as MemoryRecord[];
}

/**
 * Inserts a memory while avoiding exact or near-duplicate entries for the user.
 */
export async function upsertMemory(
  userId: string,
  category: MemoryCategory,
  content: string,
  importance = 3
): Promise<MemoryRecord> {
  const supabase = getSupabaseAdmin();
  const normalized = content.trim().toLowerCase();

  const { data: existing } = await supabase
    .from('memories')
    .select('id, category, content, importance, created_at, updated_at')
    .eq('user_id', userId);

  const duplicate = (existing ?? []).find((m) => {
    const prev = (m.content as string).trim().toLowerCase();
    return prev === normalized || prev.includes(normalized) || normalized.includes(prev);
  });

  if (duplicate) {
    const { data: updated, error } = await supabase
      .from('memories')
      .update({
        category,
        content: content.trim(),
        importance: Math.max(duplicate.importance as number, importance),
        updated_at: new Date().toISOString(),
      })
      .eq('id', duplicate.id)
      .eq('user_id', userId)
      .select('id, category, content, importance, created_at, updated_at')
      .single();

    if (error) throw new Error(error.message);
    return updated as MemoryRecord;
  }

  const { data: inserted, error } = await supabase
    .from('memories')
    .insert({
      user_id: userId,
      category,
      content: content.trim(),
      importance,
    })
    .select('id, category, content, importance, created_at, updated_at')
    .single();

  if (error) throw new Error(error.message);
  return inserted as MemoryRecord;
}

export async function updateMemory(
  userId: string,
  memoryId: string,
  content: string,
  importance?: number
): Promise<MemoryRecord> {
  const supabase = getSupabaseAdmin();
  const patch: Record<string, unknown> = {
    content: content.trim(),
    updated_at: new Date().toISOString(),
  };
  if (importance !== undefined) {
    patch.importance = importance;
  }

  const { data, error } = await supabase
    .from('memories')
    .update(patch)
    .eq('id', memoryId)
    .eq('user_id', userId)
    .select('id, category, content, importance, created_at, updated_at')
    .single();

  if (error) throw new Error(error.message);
  return data as MemoryRecord;
}

export async function deleteMemory(userId: string, memoryId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('memories')
    .delete()
    .eq('id', memoryId)
    .eq('user_id', userId);

  if (error) throw new Error(error.message);
}
