// Registrace všech REST routes pod /api/v1.
import type { FastifyInstance } from 'fastify';
import { adminHook } from './auth.ts';
import type { AppContext } from './context.ts';
import { eventRoutes } from './events.ts';
import { gameRoutes } from './games.ts';
import { mechanicsRoutes } from './mechanics.ts';
import { crewRoutes } from './crew.ts';
import { dynamicsRoutes } from './dynamics.ts';
import { playerRoutes } from './player.ts';
import { quizRoutes } from './quizzes.ts';
import { systemRoutes } from './system.ts';

export async function registerApiRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await app.register(
    async (api) => {
      systemRoutes(api, ctx);
      gameRoutes(api, ctx);
      playerRoutes(api, ctx);
      mechanicsRoutes(api, ctx);
      crewRoutes(api, ctx);
      dynamicsRoutes(api, ctx);
      eventRoutes(api, ctx);
      // Kvízy: celé jen pro admina (hook běží před validací těla → 401 má přednost před 400).
      await api.register(async (quizScope) => {
        quizScope.addHook('onRequest', adminHook(ctx));
        quizRoutes(quizScope, ctx);
      });
    },
    { prefix: '/api/v1' },
  );
}
