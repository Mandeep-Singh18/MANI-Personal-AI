import Fastify from 'fastify';
import cors from '@fastify/cors';
import { env, isSupabaseConfigured } from './config/env.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { chatRoutes } from './modules/chat/chat.routes.js';
import { memoryRoutes } from './modules/memory/memory.routes.js';
import { tasksRoutes } from './modules/tasks/tasks.routes.js';
import { learningRoutes } from './modules/learning/learning.routes.js';
import { coachRoutes } from './modules/communication/coach.routes.js';
import { privacyRoutes } from './modules/privacy/privacy.routes.js';
import { attachVoiceGateway } from './modules/voice/voice.gateway.js';

/**
 * Builds and configures the Fastify application instance.
 */
export function buildServer() {
  const app = Fastify({
    logger: true,
  });

  app.register(cors, {
    origin: env.CORS_ORIGIN,
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type'],
  });

  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'jarvis-backend',
      supabaseConfigured: isSupabaseConfigured(),
      timestamp: new Date().toISOString(),
    };
  });

  app.register(authRoutes);
  app.register(chatRoutes);
  app.register(memoryRoutes);
  app.register(tasksRoutes);
  app.register(learningRoutes);
  app.register(coachRoutes);
  app.register(privacyRoutes);

  attachVoiceGateway(app);

  return app;
}

async function start() {
  const app = buildServer();
  try {
    await app.listen({ port: env.PORT, host: '0.0.0.0' });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
