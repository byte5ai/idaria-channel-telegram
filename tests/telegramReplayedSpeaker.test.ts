/**
 * One history serves every agent of a chat (`/agent` switches agents, the
 * history stays). Each stored answer keeps the agent that gave it, and the
 * replayed history hands that speaker on, so the agent answering next does not
 * take another agent's answer for its own.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { harness, privateText, speakerA, speakerB } from './fakes.js';

type Replayed = { userMessage: string; assistantAnswer: string; speaker?: unknown };

const priorTurnsOf = (turn: unknown): Replayed[] =>
  ((turn as { priorTurns?: Replayed[] }).priorTurns ?? []);

describe('replayed history names the speaker of each answer', () => {
  it('passes the agent that gave each earlier answer', async () => {
    const h = harness();
    h.answers.push(
      { text: 'Ich kann nicht im Web suchen.', speaker: speakerB },
      { text: 'Morgen wird es sonnig.', speaker: speakerA },
      { text: 'Gern.', speaker: speakerA },
    );
    await h.bot.handleUpdate(privateText('Wie wird das Wetter morgen?', 77));
    await h.bot.handleUpdate(privateText('Und jetzt?', 77));
    await h.bot.handleUpdate(privateText('Danke.', 77));

    assert.equal(h.turns.length, 3);
    assert.deepEqual(priorTurnsOf(h.turns[1]), [
      {
        userMessage: 'Wie wird das Wetter morgen?',
        assistantAnswer: 'Ich kann nicht im Web suchen.',
        speaker: { kind: 'agent', agentId: speakerB.agentId, slug: speakerB.slug, displayName: speakerB.displayName },
      },
    ]);
    assert.deepEqual(
      priorTurnsOf(h.turns[2]).map((t) => t.speaker),
      [
        { kind: 'agent', agentId: speakerB.agentId, slug: speakerB.slug, displayName: speakerB.displayName },
        { kind: 'agent', agentId: speakerA.agentId, slug: speakerA.slug, displayName: speakerA.displayName },
      ],
    );
  });

  it('a system notice stays out of the history', async () => {
    const h = harness();
    h.answers.push(
      { text: 'Du sprichst jetzt mit Ben.', speaker: { kind: 'system' } } as never,
      { text: 'Hallo.', speaker: speakerB },
    );
    await h.bot.handleUpdate(privateText('/agent Ben', 78));
    await h.bot.handleUpdate(privateText('Hallo', 78));
    assert.deepEqual(priorTurnsOf(h.turns[1]), []);
  });
});
