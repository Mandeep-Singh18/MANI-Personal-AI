import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import {
  deleteMemory,
  listMemories,
  updateMemory,
  upsertMemory,
} from './memory.repository.js';

const createMemorySchema = z.object({
  category: z.enum(['preference', 'goal', 'fact', 'habit']).default('fact'),
  content: z.string().trim().min(1).max(2000),
  importance: z.number().int().min(1).max(5).default(3),
});

const updateMemorySchema = z.object({
  content: z.string().trim().min(1).max(2000),
  importance: z.number().int().min(1).max(5).optional(),
});

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

/**
 * Registers durable personal memory CRUD routes.
 */
export async function memoryRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/memories', { preHandler: requireAuth }, async (request, reply) => {
    try {
      const memories = await listMemories(request.user!.id);
      return { memories };
    } catch (err) {
      request.log.error({ err }, 'Failed to fetch memories');
      return reply.code(500).send({ error: 'Failed to load memories' });
    }
  });

  app.post('/api/memories', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = createMemorySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid request body', details: parsed.error.flatten() });
    }

    try {
      const memory = await upsertMemory(
        request.user!.id,
        parsed.data.category,
        parsed.data.content,
        parsed.data.importance
      );
      return reply.code(201).send({ memory });
    } catch (err) {
      request.log.error({ err }, 'Failed to save memory');
      return reply.code(500).send({ error: 'Failed to save memory' });
    }
  });

  app.patch('/api/memories/:id', { preHandler: requireAuth }, async (request, reply) => {
    const paramsParsed = idParamsSchema.safeParse(request.params);
    if (!paramsParsed.success) {
      return reply.code(400).send({ error: 'Invalid memory ID' });
    }

    const bodyParsed = updateMemorySchema.safeParse(request.body);
    if (!bodyParsed.success) {
      return reply.code(400).send({ error: 'Invalid request body', details: bodyParsed.error.flatten() });
    }

    try {
      const memory = await updateMemory(
        request.user!.id,
        paramsParsed.data.id,
        bodyParsed.data.content,
        bodyParsed.data.importance
      );
      return { memory };
    } catch (err) {
      request.log.error({ err }, 'Failed to update memory');
      return reply.code(500).send({ error: 'Failed to update memory' });
    }
  });

  app.delete('/api/memories/:id', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = idParamsSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid memory ID' });
    }

    try {
      await deleteMemory(request.user!.id, parsed.data.id);
      return { deleted: true, id: parsed.data.id };
    } catch (err) {
      request.log.error({ err }, 'Failed to delete memory');
      return reply.code(500).send({ error: 'Failed to delete memory' });
    }
  });
}
