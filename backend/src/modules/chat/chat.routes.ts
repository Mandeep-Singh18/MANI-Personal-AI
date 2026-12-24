import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../config/supabase.js';
import { requireAuth } from '../../middleware/auth.js';
import { enforceQuota } from '../../middleware/quota.js';
import { buildSystemPrompt } from '../conversations/identity.js';
import { generateWithFailover, type LLMMessage } from '../../providers/llm/index.js';
import { getRelevantMemories } from '../memory/memory.repository.js';
import { extractAndSaveMemory } from '../memory/memory.extractor.js';

const chatBodySchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(8000),
  provider: z.enum(['gemini', 'groq']).optional(),
});

const conversationParamsSchema = z.object({
  id: z.string().uuid(),
});

/**
 * Registers conversation listing and JARVIS chat routes.
 */
export async function chatRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/conversations', { preHandler: requireAuth }, async (request, reply) => {
    const user = request.user!;
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('conversations')
      .select('id, title, created_at, updated_at')
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false });

    if (error) {
      request.log.error({ err: error }, 'Failed to fetch conversations');
      return reply.code(500).send({ error: 'Failed to load conversations' });
    }

    return { conversations: data ?? [] };
  });

  app.get('/api/conversations/:id/messages', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = conversationParamsSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid conversation ID' });
    }

    const user = request.user!;
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('messages')
      .select('id, role, content, provider, created_at')
      .eq('conversation_id', parsed.data.id)
      .eq('user_id', user.id)
      .order('created_at', { ascending: true });

    if (error) {
      request.log.error({ err: error }, 'Failed to fetch messages');
      return reply.code(500).send({ error: 'Failed to load messages' });
    }

    return { messages: data ?? [] };
  });

  app.delete('/api/conversations/:id', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = conversationParamsSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid conversation ID' });
    }

    const user = request.user!;
    const supabase = getSupabaseAdmin();

    const { error } = await supabase
      .from('conversations')
      .delete()
      .eq('id', parsed.data.id)
      .eq('user_id', user.id);

    if (error) {
      request.log.error({ err: error }, 'Failed to delete conversation');
      return reply.code(500).send({ error: 'Failed to delete conversation' });
    }

    return { deleted: true, id: parsed.data.id };
  });

  app.post('/api/chat', { preHandler: [requireAuth, enforceQuota] }, async (request, reply) => {
    const parsed = chatBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid request body', details: parsed.error.flatten() });
    }

    const user = request.user!;
    const supabase = getSupabaseAdmin();
    let conversationId = parsed.data.conversationId;

    // Create a new conversation if none was provided
    if (!conversationId) {
      const title = parsed.data.message.slice(0, 60);
      const { data: conv, error: convError } = await supabase
        .from('conversations')
        .insert({ user_id: user.id, title })
        .select('id')
        .single();

      if (convError || !conv) {
        request.log.error({ err: convError }, 'Failed to create conversation');
        return reply.code(500).send({ error: 'Failed to create conversation' });
      }
      conversationId = conv.id;
    }

    // Load relevant memories and recent conversation history in parallel
    const [relevantMemories, historyRes] = await Promise.all([
      getRelevantMemories(user.id, parsed.data.message, 8),
      supabase
        .from('messages')
        .select('role, content')
        .eq('conversation_id', conversationId)
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    const systemPrompt = buildSystemPrompt(relevantMemories);

    const historyMessages: LLMMessage[] = (historyRes.data ?? [])
      .reverse()
      .map((m) => ({ role: m.role as LLMMessage['role'], content: m.content }));

    const llmMessages: LLMMessage[] = [
      ...historyMessages,
      { role: 'user', content: parsed.data.message },
    ];

    // Save user message
    const { error: userMsgError } = await supabase.from('messages').insert({
      conversation_id: conversationId,
      user_id: user.id,
      role: 'user',
      content: parsed.data.message,
    });

    if (userMsgError) {
      request.log.error({ err: userMsgError }, 'Failed to save user message');
      return reply.code(500).send({ error: 'Failed to save message' });
    }

    // Generate AI reply with Gemini -> Groq failover
    let llmResult: { reply: string; provider: 'gemini' | 'groq' };
    try {
      llmResult = await generateWithFailover(llmMessages, systemPrompt);
    } catch (err) {
      request.log.error({ err }, 'LLM generation failed');
      return reply.code(502).send({
        error: 'LLM provider error',
        message: err instanceof Error ? err.message : 'Failed to generate response',
      });
    }

    // Save assistant message & bump conversation updated_at
    const { error: assistantMsgError } = await supabase.from('messages').insert({
      conversation_id: conversationId,
      user_id: user.id,
      role: 'assistant',
      content: llmResult.reply,
      provider: llmResult.provider,
    });

    if (assistantMsgError) {
      request.log.error({ err: assistantMsgError }, 'Failed to save assistant message');
    }

    await supabase
      .from('conversations')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', conversationId)
      .eq('user_id', user.id);

    // Run memory extraction asynchronously after returning the reply
    void extractAndSaveMemory(user.id, parsed.data.message).catch((err) => {
      request.log.warn({ err }, 'Background memory extraction failed');
    });

    return {
      conversationId,
      reply: llmResult.reply,
      provider: llmResult.provider,
    };
  });
}
