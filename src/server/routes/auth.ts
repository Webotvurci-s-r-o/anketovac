// Autentizace: admin (Bearer ADMIN_TOKEN) a hráč (Bearer playerToken z POST /join).
import { timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { Game, GamePlayer } from '../engine/game.ts';
import { ApiException, forbidden, unauthorized } from '../errors.ts';
import type { AppContext } from './context.ts';

export function bearerToken(req: FastifyRequest, allowQuery = false): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (match) return (match[1] as string).trim();
  }
  if (allowQuery) {
    const q = (req.query as Record<string, unknown> | undefined)?.token;
    if (typeof q === 'string' && q) return q;
  }
  return null;
}

export function tokensEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function isAdminToken(ctx: AppContext, token: string | null): boolean {
  return token !== null && ctx.adminToken !== '' && tokensEqual(token, ctx.adminToken);
}

export function isAdmin(ctx: AppContext, req: FastifyRequest, allowQuery = false): boolean {
  return isAdminToken(ctx, bearerToken(req, allowQuery));
}

export function requireAdmin(ctx: AppContext, req: FastifyRequest, allowQuery = false): void {
  if (!isAdmin(ctx, req, allowQuery)) throw unauthorized('Tahle akce chce admin token (Authorization: Bearer <ADMIN_TOKEN>).');
}

export function requirePlayer(ctx: AppContext, req: FastifyRequest): { game: Game; player: GamePlayer } {
  const token = bearerToken(req);
  if (!token) throw unauthorized('Chybí token hráče (Authorization: Bearer <token>).');
  const found = ctx.manager.findPlayerByToken(token);
  if (!found) throw invalidPlayerToken(ctx, token);
  found.game.markSeen(found.player.id);
  return found;
}

export const playerReplaced = (): ApiException =>
  new ApiException(401, 'PLAYER_REPLACED', 'Do hry ses vrátil z jiného zařízení, tady už tvoje připojení neplatí.');

export const playerKicked = (): ApiException => new ApiException(401, 'PLAYER_KICKED', 'Kapitán tě vyhodil ze hry.');

/** 401 pro neplatný token hráče; vyhozený hráč dostane `PLAYER_KICKED`, ať mu UI může říct proč. */
export function invalidPlayerToken(ctx: AppContext, token: string): ApiException {
  if (ctx.manager.isKickedToken(token)) return playerKicked();
  if (ctx.manager.isReplacedToken(token)) return playerReplaced();
  return unauthorized('Token hráče je neplatný — možná hra skončila nebo byla smazána.');
}

/** Hráč musí patřit do hry `gameId` (id nebo kód). */
export function requirePlayerOf(ctx: AppContext, req: FastifyRequest, gameIdOrCode: string): { game: Game; player: GamePlayer } {
  const found = requirePlayer(ctx, req);
  const target = ctx.manager.find(gameIdOrCode);
  if (!target || target.id !== found.game.id) throw forbidden('WRONG_GAME', 'Tvůj token patří do jiné hry.');
  return found;
}

/** Hook, který pustí dál jen admina (běží před validací těla → 401 má přednost před 400). */
export function adminHook(ctx: AppContext, allowQuery = false) {
  return async (req: FastifyRequest): Promise<void> => {
    requireAdmin(ctx, req, allowQuery);
  };
}
