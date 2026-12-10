// Engine: sémantika skip, vyhození hráčů (tokeny, hromadně), hlášení, jména při joinu.
import { describe, expect, it } from 'vitest';
import type { ApiException } from '../../src/server/errors.ts';
import { makeGame } from '../helpers.ts';

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as ApiException).code;
  }
  return 'NO_ERROR';
}

describe('skip: question_intro → answering, answering → reveal', () => {
  it('v question_intro (introSec 3) zkrátí úvod a otevře odpovídání, neuzavře otázku', () => {
    const { game, clock } = makeGame({ config: { introSec: 3 } });
    const a = game.addPlayer({ name: 'Anna' });
    game.act('start');
    expect(game.status).toBe('question_intro');
    game.act('skip');
    expect(game.status).toBe('answering');
    expect(game.records.size).toBe(0); // nic se nevyhodnotilo
    game.submitAnswer(a.id, 0, 0); // odpovídat se dá
    clock.advance(0);
  });

  it('v answering skip okamžitě uzavře otázku (reveal); neodpovězení hráči dostanou 0 bodů', () => {
    const { game } = makeGame({ config: { introSec: 3 } });
    game.addPlayer({ name: 'Anna' });
    const b = game.addPlayer({ name: 'Boris' });
    game.act('start');
    game.act('skip'); // intro → answering
    game.act('skip'); // answering → reveal
    expect(game.status).toBe('reveal');
    expect(game.stats.get(b.id)?.points).toBe(0);
    expect(game.allowedActions).not.toContain('skip');
  });

  it('introSec 0: úvod trvá 0 ms (phaseEndsAt == phaseStartedAt) a hra přejde do answering sama → skip hned po startu ukončí otázku', () => {
    const { game, clock } = makeGame({ config: { introSec: 0 } });
    game.addPlayer({ name: 'Anna' });
    game.act('start');
    expect(game.status).toBe('question_intro');
    expect(game.phaseEndsAt).toBe(game.phaseStartedAt);
    // reálně uplyne aspoň jeden tik smyčky (HTTP round-trip) → časovač 0 ms už přepnul do answering
    clock.advance(0);
    expect(game.status).toBe('answering');
    expect(game.allowedActions).toContain('skip');
    game.act('skip');
    expect(game.status).toBe('reveal');
  });

  it('skip ve stavu, který ho nezná, je ACTION_NOT_ALLOWED', () => {
    const { game } = makeGame();
    game.addPlayer({ name: 'Anna' });
    expect(codeOf(() => game.act('skip'))).toBe('ACTION_NOT_ALLOWED'); // lobby
  });
});

describe('vyhození hráčů', () => {
  it('kicked removePlayer si zapamatuje token (PLAYER_KICKED), obyčejné odebrání bota ne', () => {
    const { game } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    const b = game.addPlayer({ name: 'Bot Bob' }, { isBot: true });
    game.removePlayer(a.id, { kicked: true });
    expect(game.isKickedToken(a.token)).toBe(true);
    expect(game.removeBots()).toBe(1);
    expect(game.isKickedToken(b.token)).toBe(false);
  });

  it('kickPlayers: počet skutečně vyhozených, neznámá a duplicitní id se přeskočí, událost nese kicked', () => {
    const { game } = makeGame();
    const ids = ['Anna', 'Boris', 'Cyril', 'Dana'].map((n) => game.addPlayer({ name: n }).id);
    const left: unknown[] = [];
    game.onEvent((e) => {
      if (e.type === 'player_left') left.push(e.data);
    });
    expect(game.kickPlayers([ids[0] as string, ids[1] as string, ids[1] as string, 'p_neexistuje'])).toBe(2);
    expect(game.playerCount).toBe(2);
    expect(left).toHaveLength(2);
    expect(left[0]).toMatchObject({ kicked: true });
  });

  it('kickPlayers přežije restart serveru (tokeny vyhozených jsou ve snapshotu)', () => {
    const { game, manager, db, clock } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    game.addPlayer({ name: 'Boris' });
    game.kickPlayers([a.id]);
    manager.shutdown();
    const restored = new (manager.constructor as typeof import('../../src/server/engine/manager.ts').GameManager)({ db, clock });
    restored.restoreAll();
    expect(restored.isKickedToken(a.token)).toBe(true);
    expect(restored.findPlayerByToken(a.token)).toBeUndefined();
  });

  it('kick uprostřed odpovídání: když zbylí hráči už odpověděli, otázka se uzavře', () => {
    const { game } = makeGame();
    const a = game.addPlayer({ name: 'Anna' });
    const b = game.addPlayer({ name: 'Boris' });
    game.act('start');
    game.act('skip');
    game.submitAnswer(a.id, 0, 0);
    game.kickPlayers([b.id]);
    expect(game.status).toBe('reveal');
  });
});

describe('strop hráčů z jedné IP', () => {
  it('countPlayersFromIp počítá jen lidi se stejnou IP', () => {
    const { game } = makeGame();
    game.addPlayer({ name: 'Anna' }, { ip: '10.0.0.5' });
    game.addPlayer({ name: 'Boris' }, { ip: '10.0.0.5' });
    game.addPlayer({ name: 'Cyril' }, { ip: '10.0.0.6' });
    game.addPlayer({ name: 'Bot Bob' }, { isBot: true, ip: '10.0.0.5' });
    expect(game.countPlayersFromIp('10.0.0.5')).toBe(2);
    expect(game.countPlayersFromIp('10.0.0.9')).toBe(0);
  });
});

describe('hlášení: fronta a vyprázdnění', () => {
  it('clearAnnouncements zruší frontu i zobrazované hlášení', () => {
    const { game } = makeGame();
    const first = game.announce({ text: 'Ahoj' });
    game.announce({ text: 'Druhé' });
    expect(game.isAnnouncementActive(first.id)).toBe(true);
    expect(game.clearAnnouncements()).toBe(2);
    expect(game.activeAnnouncement).toBeNull();
    expect(game.announcementQueueLength).toBe(0);
    expect(game.clearAnnouncements()).toBe(0);
  });

  it('během otázky hlášení čeká (announcementsAreBlocked)', () => {
    const { game } = makeGame();
    game.addPlayer({ name: 'Anna' });
    game.act('start');
    const r = game.announce({ text: 'Až po otázce' });
    expect(game.announcementsAreBlocked).toBe(true);
    expect(game.isAnnouncementActive(r.id)).toBe(false);
    expect(r.position).toBe(1);
  });
});

describe('jména při joinu', () => {
  it('odmítne jméno z výplňových znaků a jméno bez 2 viditelných znaků', () => {
    const { game } = makeGame();
    expect(codeOf(() => game.addPlayer({ name: 'ㅤㅤㅤ' }))).toBe('INVALID_NAME');
    expect(codeOf(() => game.addPlayer({ name: 'Aㅤ' }))).toBe('INVALID_NAME');
    expect(codeOf(() => game.addPlayer({ name: '.. ..' }))).toBe('INVALID_NAME');
    expect(game.addPlayer({ name: '🐙🐙' }).name).toBe('🐙🐙');
  });

  it('kolize i přes homoglyfy, NFKC a diakritiku → NAME_TAKEN s návrhem', () => {
    const { game } = makeGame();
    game.addPlayer({ name: 'Admin' });
    expect(codeOf(() => game.addPlayer({ name: 'Аdmin' }))).toBe('NAME_TAKEN'); // cyrilické А
    expect(codeOf(() => game.addPlayer({ name: 'Αdmin' }))).toBe('NAME_TAKEN'); // řecká Alfa
    expect(codeOf(() => game.addPlayer({ name: 'ＡＤＭＩＮ' }))).toBe('NAME_TAKEN'); // celá šířka
    expect(codeOf(() => game.addPlayer({ name: 'Ádmin' }))).toBe('NAME_TAKEN'); // diakritika
    expect(codeOf(() => game.addPlayer({ name: 'A d m i n' }))).toBe('NAME_TAKEN');
  });
});
