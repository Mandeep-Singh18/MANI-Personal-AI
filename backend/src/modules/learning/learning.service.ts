import { getSupabaseAdmin } from '../../config/supabase.js';
import { generateWithFailover } from '../../providers/llm/index.js';
import { TavilyAdapter } from '../../providers/search/TavilyAdapter.js';

export type LearningStage = 'teaching' | 'testing' | 'completed';

export interface CurriculumStep {
  step: number;
  title: string;
  summary: string;
  completed: boolean;
}

export interface LearningSource {
  title: string;
  url: string;
}

export interface LearningTopicRecord {
  id: string;
  user_id: string;
  topic: string;
  stage: LearningStage;
  curriculum: CurriculumStep[];
  current_step: number;
  weak_areas: string[];
  sources: LearningSource[];
  next_review_at: string;
  created_at: string;
  updated_at: string;
}

const searchProvider = new TavilyAdapter();

function parseJsonResponse<T>(raw: string): T {
  const cleaned = raw.replace(/```json|```/gi, '').trim();
  return JSON.parse(cleaned) as T;
}

function computeNextReviewAt(completedCount: number): string {
  const days = completedCount <= 1 ? 1 : completedCount <= 3 ? 3 : 7;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export async function listTopics(userId: string) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('learning_topics')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });

  if (error) throw new Error(error.message);

  const now = Date.now();
  return ((data ?? []) as LearningTopicRecord[]).map((t) => {
    const total = t.curriculum.length || 1;
    const completed = t.curriculum.filter((s) => s.completed).length;
    return {
      ...t,
      progressPercent: Math.round((completed / total) * 100),
      dueForReview: new Date(t.next_review_at).getTime() <= now,
    };
  });
}

export async function startTopic(userId: string, topic: string) {
  const searchResults = await searchProvider.search(topic, 4);
  const sources: LearningSource[] = searchResults.map((r) => ({ title: r.title, url: r.url }));
  const contextSnippets =
    searchResults.length > 0
      ? searchResults.map((r, i) => `[${i + 1}] ${r.title}: ${r.content}`).join('\n')
      : 'No live web sources available; rely on core first-principles knowledge.';

  const systemPrompt = `You are JARVIS, a direct, insightful technical mentor.
Create a focused 5-to-7 step beginner-to-advanced learning path for the requested topic, plus a concise Step 1 lesson.
RULES:
- Never claim the curriculum is exhaustive or covers every possible detail.
- Step 1 lesson must teach from first principles in clear English/Hinglish with one concrete example.
- Return ONLY valid JSON with no markdown fences:
{
  "curriculum": [
    { "step": 1, "title": "...", "summary": "..." }
  ],
  "step1Lesson": "..."
}`;

  const { reply } = await generateWithFailover(
    [
      {
        role: 'user',
        content: `Topic: ${topic}\n\nReference snippets:\n${contextSnippets}`,
      },
    ],
    systemPrompt
  );

  const parsed = parseJsonResponse<{
    curriculum: Array<{ step: number; title: string; summary: string }>;
    step1Lesson: string;
  }>(reply);

  const curriculum: CurriculumStep[] = (parsed.curriculum ?? []).slice(0, 7).map((s, idx) => ({
    step: s.step ?? idx + 1,
    title: s.title,
    summary: s.summary,
    completed: false,
  }));

  if (curriculum.length === 0) {
    throw new Error('Failed to generate a structured curriculum');
  }

  const lessonNote =
    sources.length === 0
      ? `\n\n*(Note: Live web sources were unavailable—this lesson uses JARVIS's built-in knowledge.)*`
      : '';
  const lesson = `${parsed.step1Lesson.trim()}${lessonNote}`;

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('learning_topics')
    .insert({
      user_id: userId,
      topic: topic.trim(),
      stage: 'teaching',
      curriculum,
      current_step: 0,
      weak_areas: [],
      sources,
      next_review_at: computeNextReviewAt(0),
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Failed to save learning topic');
  }

  return {
    topic: data as LearningTopicRecord,
    lesson,
  };
}

export async function submitStepInteraction(
  userId: string,
  topicId: string,
  userMessage: string
) {
  const supabase = getSupabaseAdmin();
  const { data: existing, error } = await supabase
    .from('learning_topics')
    .select('*')
    .eq('id', topicId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!existing) throw new Error('Learning topic not found');

  const record = existing as LearningTopicRecord;
  const currentStepObj = record.curriculum[record.current_step];

  if (record.stage === 'completed' || !currentStepObj) {
    const { reply } = await generateWithFailover(
      [{ role: 'user', content: userMessage }],
      `You are JARVIS, a direct technical mentor. The user completed "${record.topic}". Weak areas noted: ${
        record.weak_areas.join(', ') || 'None'
      }. Answer their question or help them revise concisely.`
    );
    return { reply, topic: record };
  }

  if (record.stage === 'teaching') {
    const systemPrompt = `You are JARVIS, a direct technical mentor teaching Step ${currentStepObj.step}: "${currentStepObj.title}" of "${record.topic}".
Summary: ${currentStepObj.summary}

Decide whether the user is asking a doubt (action: "explain") OR is ready to be tested / asking to move forward (action: "ask_check").
If "ask_check", ask ONE focused conceptual or practical check question (never dump multiple questions).
Return ONLY valid JSON with no markdown fences:
{
  "action": "explain" | "ask_check",
  "reply": "..."
}`;

    const { reply: raw } = await generateWithFailover(
      [{ role: 'user', content: userMessage }],
      systemPrompt
    );
    const parsed = parseJsonResponse<{ action: 'explain' | 'ask_check'; reply: string }>(raw);

    const nextStage: LearningStage = parsed.action === 'ask_check' ? 'testing' : 'teaching';

    const { data: updated, error: upErr } = await supabase
      .from('learning_topics')
      .update({
        stage: nextStage,
        updated_at: new Date().toISOString(),
      })
      .eq('id', topicId)
      .eq('user_id', userId)
      .select('*')
      .single();

    if (upErr || !updated) throw new Error(upErr?.message || 'Failed to update topic');
    return { reply: parsed.reply, topic: updated as LearningTopicRecord };
  }

  // stage === 'testing'
  const nextStepObj = record.curriculum[record.current_step + 1];
  const systemPrompt = `You are JARVIS, a candid, witty, first-principles technical mentor.
The user is answering a check question for Step ${currentStepObj.step}: "${currentStepObj.title}" of "${record.topic}".
Summary: ${currentStepObj.summary}
${
  nextStepObj
    ? `Next step if they pass: Step ${nextStepObj.step} — "${nextStepObj.title}" (${nextStepObj.summary}).`
    : 'This is the final step. If they pass, congratulate them briefly and give one practical capstone mini-project.'
}

Evaluate their answer candidly:
- If weak/incomplete ("passed": false): explain the exact gap, provide a short "weakAreaLabel" (2-5 words), and ask ONE targeted follow-up check question.
- If solid ("passed": true): confirm what they got right, and teach the next step concisely (with one concrete example)—or present the capstone mini-project if this was the final step.

Return ONLY valid JSON with no markdown fences:
{
  "passed": true | false,
  "weakAreaLabel": "string or empty",
  "reply": "..."
}`;

  const { reply: raw } = await generateWithFailover(
    [{ role: 'user', content: userMessage }],
    systemPrompt
  );
  const parsed = parseJsonResponse<{
    passed: boolean;
    weakAreaLabel?: string;
    reply: string;
  }>(raw);

  const curriculum = [...record.curriculum];
  let currentStep = record.current_step;
  let stage: LearningStage = record.stage;
  let weakAreas = [...record.weak_areas];
  let nextReviewAt = record.next_review_at;

  if (parsed.passed) {
    curriculum[currentStep] = { ...curriculum[currentStep], completed: true };
    const completedCount = curriculum.filter((s) => s.completed).length;
    nextReviewAt = computeNextReviewAt(completedCount);

    if (currentStep + 1 < curriculum.length) {
      currentStep += 1;
      stage = 'teaching';
    } else {
      stage = 'completed';
    }
  } else if (parsed.weakAreaLabel?.trim()) {
    const label = parsed.weakAreaLabel.trim();
    if (!weakAreas.some((w) => w.toLowerCase() === label.toLowerCase())) {
      weakAreas.push(label);
    }
  }

  const { data: updated, error: upErr } = await supabase
    .from('learning_topics')
    .update({
      curriculum,
      current_step: currentStep,
      stage,
      weak_areas: weakAreas,
      next_review_at: nextReviewAt,
      updated_at: new Date().toISOString(),
    })
    .eq('id', topicId)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (upErr || !updated) throw new Error(upErr?.message || 'Failed to save evaluation');

  return {
    reply: parsed.reply,
    topic: updated as LearningTopicRecord,
  };
}
