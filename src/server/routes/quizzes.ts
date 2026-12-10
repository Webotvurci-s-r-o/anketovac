// REST: kvízy a otázky (vše admin).
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { QuestionInputSchema, QuizInputSchema } from '../../shared/schemas.ts';
import { validateQuiz } from '../../shared/validate.ts';
import { ApiException } from '../errors.ts';
import { requireAdmin } from './auth.ts';
import type { AppContext } from './context.ts';

const SECURITY = [{ bearerAuth: [] }];
const IdParams = z.object({ id: z.string().min(1).describe('ID nebo slug kvízu') });
const QuestionParams = IdParams.extend({ qid: z.string().min(1).describe('ID otázky') });

export function quizRoutes(app: FastifyInstance, ctx: AppContext): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const admin = (req: Parameters<typeof requireAdmin>[1]) => requireAdmin(ctx, req);

  r.get('/quizzes', { schema: { tags: ['Kvízy'], summary: 'Seznam kvízů', security: SECURITY } }, async (req) => {
    admin(req);
    return { quizzes: ctx.quizzes.list() };
  });

  r.post(
    '/quizzes',
    { schema: { tags: ['Kvízy'], summary: 'Vytvoří celý kvíz jedním voláním', security: SECURITY, body: QuizInputSchema } },
    async (req, reply) => {
      admin(req);
      const quiz = ctx.quizzes.create(req.body);
      return reply.code(201).send(quiz);
    },
  );

  r.post(
    '/quizzes/validate',
    {
      schema: {
        tags: ['Kvízy'],
        summary: 'Zvaliduje kvíz bez uložení (vždy 200, výsledek v `valid`)',
        description: 'Tělo je libovolný JSON ve formátu kvízu. Vrací `{ valid, errors[{path,message}], warnings[], summary }`.',
        security: SECURITY,
        body: z.any(),
      },
    },
    async (req) => {
      admin(req);
      return validateQuiz(req.body).result;
    },
  );

  r.post(
    '/quizzes/import',
    {
      schema: {
        tags: ['Kvízy'],
        summary: 'Importuje kvíz (formát souboru). Kolize slugu řeší `onConflict`',
        description: '`onConflict`: `rename` (výchozí, přidá příponu -2), `replace` (přepíše kvíz se stejným slugem, pokud není ze souboru), `error` (409).',
        security: SECURITY,
        body: QuizInputSchema,
        querystring: z.object({ onConflict: z.enum(['rename', 'replace', 'error']).optional() }),
      },
    },
    async (req, reply) => {
      admin(req);
      const mode = req.query.onConflict ?? 'rename';
      const slug = req.body.slug;
      if (mode === 'replace' && slug) {
        const existing = ctx.quizzes.find(slug);
        if (existing && existing.slug === slug) {
          const quiz = ctx.quizzes.replace(existing.id, req.body);
          return reply.code(200).send({ quiz, replaced: true });
        }
      }
      const quiz = ctx.quizzes.create(req.body, { slugMode: mode === 'error' ? 'error' : 'rename' });
      return reply.code(201).send({ quiz, replaced: false });
    },
  );

  r.get('/quizzes/:id', { schema: { tags: ['Kvízy'], summary: 'Detail kvízu včetně správných odpovědí', security: SECURITY, params: IdParams } }, async (req) => {
    admin(req);
    return ctx.quizzes.get(req.params.id);
  });

  r.put(
    '/quizzes/:id',
    { schema: { tags: ['Kvízy'], summary: 'Přepíše celý kvíz', security: SECURITY, params: IdParams, body: QuizInputSchema } },
    async (req) => {
      admin(req);
      return ctx.quizzes.replace(req.params.id, req.body);
    },
  );

  r.delete('/quizzes/:id', { schema: { tags: ['Kvízy'], summary: 'Smaže kvíz', security: SECURITY, params: IdParams } }, async (req) => {
    admin(req);
    ctx.quizzes.delete(req.params.id);
    return { deleted: true, id: req.params.id };
  });

  r.get(
    '/quizzes/:id/export',
    { schema: { tags: ['Kvízy'], summary: 'Export kvízu ve formátu souboru (bez ID otázek)', security: SECURITY, params: IdParams } },
    async (req) => {
      admin(req);
      return ctx.quizzes.export(req.params.id);
    },
  );

  r.post(
    '/quizzes/:id/duplicate',
    {
      schema: {
        tags: ['Kvízy'],
        summary: 'Zduplikuje kvíz (kopie je vždy editovatelná)',
        security: SECURITY,
        params: IdParams,
        body: z.object({ title: z.string().min(1).max(100).optional() }).optional(),
      },
    },
    async (req, reply) => {
      admin(req);
      const quiz = ctx.quizzes.duplicate(req.params.id, req.body?.title);
      return reply.code(201).send(quiz);
    },
  );

  // --- otázky ---
  r.post(
    '/quizzes/:id/questions',
    {
      schema: {
        tags: ['Otázky'],
        summary: 'Přidá otázku (na konec, nebo na `position`)',
        security: SECURITY,
        params: IdParams,
        querystring: z.object({ position: z.coerce.number().int().min(0).optional() }),
        body: QuestionInputSchema,
      },
    },
    async (req, reply) => {
      admin(req);
      const { question, quiz } = ctx.quizzes.addQuestion(req.params.id, req.body, req.query.position);
      return reply.code(201).send({ question, questionCount: quiz.questions.length });
    },
  );

  r.put(
    '/quizzes/:id/questions/:qid',
    { schema: { tags: ['Otázky'], summary: 'Přepíše otázku', security: SECURITY, params: QuestionParams, body: QuestionInputSchema } },
    async (req) => {
      admin(req);
      const { question } = ctx.quizzes.updateQuestion(req.params.id, req.params.qid, req.body);
      return { question };
    },
  );

  r.delete('/quizzes/:id/questions/:qid', { schema: { tags: ['Otázky'], summary: 'Smaže otázku', security: SECURITY, params: QuestionParams } }, async (req) => {
    admin(req);
    const quiz = ctx.quizzes.deleteQuestion(req.params.id, req.params.qid);
    return { deleted: true, questionCount: quiz.questions.length };
  });

  r.post(
    '/quizzes/:id/questions/reorder',
    {
      schema: {
        tags: ['Otázky'],
        summary: 'Změní pořadí otázek',
        security: SECURITY,
        params: IdParams,
        body: z.object({ order: z.array(z.string().min(1)).min(1) }),
      },
    },
    async (req) => {
      admin(req);
      if (!req.body.order.length) throw new ApiException(400, 'INVALID_ORDER', 'Pořadí nesmí být prázdné.');
      return ctx.quizzes.reorder(req.params.id, req.body.order);
    },
  );
}
