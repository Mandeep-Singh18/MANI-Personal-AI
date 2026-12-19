import { getSupabaseAdmin } from '../../config/supabase.js';
import { generateWithFailover, type LLMMessage } from '../../providers/llm/index.js';
import {
  evaluateCoachSession,
  type CoachFeedback,
  type TranscriptTurn,
} from './coach.evaluator.js';
import {
  buildRoleplaySystemPrompt,
  type CoachLanguage,
  type CoachMode,
} from './coach.prompts.js';

export interface CoachSessionRecord {
  id: string;
  user_id: string;
  mode: CoachMode;
  language: CoachLanguage;
  topic: string;
  status: 'active' | 'completed';
  transcript: TranscriptTurn[];
  feedback: CoachFeedback | null;
  created_at: string;
  updated_at: string;
}

export async function listCoachSessions(userId: string) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('coach_sessions')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) throw new Error(error.message);

  const sessions = (data ?? []) as CoachSessionRecord[];
  const completed = sessions.filter((s) => s.status === 'completed' && s.feedback?.scores);

  const avg = (key: keyof CoachFeedback['scores']) =>
    completed.length === 0
      ? null
      : Number(
          (
            completed.reduce((sum, s) => sum + (s.feedback?.scores[key] ?? 0), 0) /
            completed.length
          ).toFixed(1)
        );

  return {
    sessions,
    summary: {
      completedCount: completed.length,
      avgClarity: avg('clarity'),
      avgStructure: avg('structure'),
    },
  };
}

export async function startCoachSession(
  userId: string,
  mode: CoachMode,
  language: CoachLanguage,
  topic: string
) {
  const systemPrompt = buildRoleplaySystemPrompt(mode, language, topic);
  const { reply: openingMessage } = await generateWithFailover(
    [{ role: 'user', content: `Start the ${mode} session on "${topic}" with your opening question or prompt.` }],
    systemPrompt
  );

  const initialTranscript: TranscriptTurn[] = [
    {
      role: 'assistant',
      text: openingMessage,
      timestamp: new Date().toISOString(),
    },
  ];

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('coach_sessions')
    .insert({
      user_id: userId,
      mode,
      language,
      topic: topic.trim(),
      status: 'active',
      transcript: initialTranscript,
    })
    .select('*')
    .single();

  if (error || !data) throw new Error(error?.message || 'Failed to create coach session');

  return {
    session: data as CoachSessionRecord,
    openingMessage,
  };
}

export async function respondCoachSession(
  userId: string,
  sessionId: string,
  message: string,
  durationMs?: number
) {
  const supabase = getSupabaseAdmin();
  const { data: existing, error } = await supabase
    .from('coach_sessions')
    .select('*')
    .eq('id', sessionId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!existing) throw new Error('Coach session not found');

  const session = existing as CoachSessionRecord;
  if (session.status === 'completed') {
    throw new Error('This session is already completed');
  }

  const userTurn: TranscriptTurn = {
    role: 'user',
    text: message.trim(),
    ...(durationMs ? { durationMs } : {}),
    timestamp: new Date().toISOString(),
  };

  const nextTranscript = [...session.transcript, userTurn];
  const llmMessages: LLMMessage[] = nextTranscript.map((t) => ({
    role: t.role,
    content: t.text,
  }));

  const systemPrompt = buildRoleplaySystemPrompt(session.mode, session.language, session.topic);
  const { reply } = await generateWithFailover(llmMessages, systemPrompt);

  const assistantTurn: TranscriptTurn = {
    role: 'assistant',
    text: reply,
    timestamp: new Date().toISOString(),
  };

  const finalTranscript = [...nextTranscript, assistantTurn];

  const { data: updated, error: upErr } = await supabase
    .from('coach_sessions')
    .update({
      transcript: finalTranscript,
      updated_at: new Date().toISOString(),
    })
    .eq('id', sessionId)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (upErr || !updated) throw new Error(upErr?.message || 'Failed to update coach session');

  return {
    reply,
    session: updated as CoachSessionRecord,
  };
}

export async function finishCoachSession(userId: string, sessionId: string) {
  const supabase = getSupabaseAdmin();
  const { data: existing, error } = await supabase
    .from('coach_sessions')
    .select('*')
    .eq('id', sessionId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!existing) throw new Error('Coach session not found');

  const session = existing as CoachSessionRecord;
  const feedback = await evaluateCoachSession(
    session.mode,
    session.language,
    session.topic,
    session.transcript
  );

  const { data: updated, error: upErr } = await supabase
    .from('coach_sessions')
    .update({
      status: 'completed',
      feedback,
      updated_at: new Date().toISOString(),
    })
    .eq('id', sessionId)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (upErr || !updated) throw new Error(upErr?.message || 'Failed to finalize coach session');

  return { session: updated as CoachSessionRecord };
}
