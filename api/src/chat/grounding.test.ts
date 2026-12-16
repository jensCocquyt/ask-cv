import { parsePartialJson } from 'ai';
import { describe, expect, it } from 'vitest';
import type { CompiledContent } from './content';
import { FIXED } from './replies';
import { textFeed, groundReply, type ModelReply } from './grounding';

const content: CompiledContent = {
  passages: [
    {
      id: 'experience.orise.what-you-built',
      kind: 'cv',
      location: 'Experience · Orise',
      label: 'What you built',
      text: 'Real-time monitoring.',
    },
    {
      id: 'personal.music',
      kind: 'personal',
      location: 'Approved personal facts',
      label: 'Music',
      text: 'Jazz.',
    },
  ],
  offLimits: ['rates'],
};

// In the order the model writes the fields.
const reply = (over: Partial<ModelReply>): ModelReply => ({
  tag: 'from_cv',
  passage_ids: ['experience.orise.what-you-built'],
  answer: 'Jens built real-time monitoring platforms.',
  requirements: [],
  ...over,
});

describe('groundReply', () => {
  it('gives the reply for the panel and keeps the passages apart', () => {
    expect(groundReply(reply({}), content)).toEqual({
      reply: {
        tag: 'from_cv',
        answer: 'Jens built real-time monitoring platforms.',
        requirements: [],
        suggestions: [],
      },
      passages: ['experience.orise.what-you-built'],
    });
  });

  it('drops unknown ids and keeps the valid ones', () => {
    const out = groundReply(
      reply({ passage_ids: ['made.up', 'experience.orise.what-you-built'] }),
      content,
    );
    expect(out?.passages).toEqual(['experience.orise.what-you-built']);
  });

  it('gives no answer for "From the CV" without a valid passage', () => {
    expect(groundReply(reply({ passage_ids: [] }), content)).toBeNull();
    expect(groundReply(reply({ passage_ids: ['made.up'] }), content)).toBeNull();
  });

  it('shows "From the CV" resting only on personal passages as "Personal"', () => {
    expect(groundReply(reply({ passage_ids: ['personal.music'] }), content)).toMatchObject({
      reply: { tag: 'personal' },
      passages: ['personal.music'],
    });
  });

  it('needs a personal passage for a personal answer', () => {
    expect(
      groundReply(reply({ tag: 'personal', passage_ids: ['personal.music'] }), content)?.reply.tag,
    ).toBe('personal');
    expect(
      groundReply(
        reply({ tag: 'personal', passage_ids: ['experience.orise.what-you-built'] }),
        content,
      ),
    ).toBeNull();
  });

  it('keeps "Not in the CV" without passages', () => {
    const out = groundReply(
      reply({
        tag: 'not_in_cv',
        answer: "The CV doesn't say.",
        passage_ids: ['experience.orise.what-you-built'],
      }),
      content,
    );
    expect(out).toMatchObject({ reply: { tag: 'not_in_cv' }, passages: [] });
  });

  it('keeps an answer about the assistant itself as written, without passages', () => {
    const out = groundReply(
      reply({
        tag: 'assistant',
        answer: 'Ik antwoord in het Nederlands of Engels.',
        passage_ids: [],
      }),
      content,
    );
    expect(out).toMatchObject({
      reply: { tag: 'assistant', answer: 'Ik antwoord in het Nederlands of Engels.' },
      passages: [],
    });
  });

  it('drops an answer about the assistant that cites passages', () => {
    expect(
      groundReply(
        reply({
          tag: 'assistant',
          answer: 'I built the Orise platform.',
          passage_ids: ['experience.orise'],
        }),
        content,
      ),
    ).toBeNull();
  });

  it('replaces an "outside" reply with the fixed copy and suggestions in the visitor\'s language, whatever the model wrote', () => {
    expect(
      groundReply(reply({ tag: 'outside', passage_ids: [], answer: 'x' }), content, undefined, 'nl')
        ?.reply.answer,
    ).toBe(FIXED.nl.outside);
    const out = groundReply(
      reply({ tag: 'outside', answer: 'Paris.', passage_ids: ['experience.orise.what-you-built'] }),
      content,
    );
    expect(out).toEqual({
      reply: {
        tag: 'outside',
        answer: FIXED.en.outside,
        requirements: [],
        suggestions: FIXED.en.tryInstead,
      },
      passages: [],
    });
  });

  it('gives no answer for a job-match verdict without requirements', () => {
    expect(
      groundReply(reply({ tag: 'checked_against_cv', passage_ids: [], requirements: [] }), content),
    ).toBeNull();
  });

  it('takes the job-match list from check_job_fit when it ran', () => {
    const fit = [
      {
        text: 'Real-time systems',
        evidence: 'backed' as const,
        passage_ids: ['experience.orise.what-you-built'],
      },
    ];
    const out = groundReply(
      reply({ tag: 'checked_against_cv', passage_ids: [], requirements: [] }),
      content,
      fit,
    );
    expect(out?.reply.requirements).toEqual([{ text: 'Real-time systems', evidence: 'backed' }]);
    expect(out?.passages).toEqual(['experience.orise.what-you-built']);
  });

  it("gives no answer when check_job_fit found no requirements, rather than the model's own list", () => {
    const own = [
      {
        text: 'Anything',
        evidence: 'backed' as const,
        passage_ids: ['experience.orise.what-you-built'],
      },
    ];
    expect(
      groundReply(
        reply({ tag: 'checked_against_cv', passage_ids: [], requirements: own }),
        content,
        [],
      ),
    ).toBeNull();
  });

  it('holds the job-match list to fifteen short requirements', () => {
    const fit = Array.from({ length: 30 }, (_, i) => ({
      text: `Requirement ${i} ${'x'.repeat(500)}`,
      evidence: 'none' as const,
      passage_ids: [],
    }));
    const listed =
      groundReply(
        reply({ tag: 'checked_against_cv', passage_ids: [], requirements: [] }),
        content,
        fit,
      )?.reply.requirements ?? [];
    expect(listed).toHaveLength(15);
    expect(Math.max(...listed.map((r) => r.text.length))).toBeLessThanOrEqual(120);
  });

  it('drops job-match evidence without a passage', () => {
    const out = groundReply(
      reply({
        tag: 'checked_against_cv',
        passage_ids: [],
        requirements: [
          {
            text: 'Real-time systems',
            evidence: 'backed',
            passage_ids: ['experience.orise.what-you-built'],
          },
          { text: 'Kubernetes', evidence: 'thin', passage_ids: ['made.up'] },
          { text: 'Go', evidence: 'none', passage_ids: [] },
        ],
      }),
      content,
    );
    expect(out?.reply.requirements).toEqual([
      { text: 'Real-time systems', evidence: 'backed' },
      { text: 'Kubernetes', evidence: 'none' },
      { text: 'Go', evidence: 'none' },
    ]);
    expect(out?.passages).toEqual(['experience.orise.what-you-built']);
  });
});

describe('textFeed', () => {
  /** Feeds the JSON in pieces of this size, each read as the AI SDK reads the unfinished reply. */
  async function fed(json: string, size = 3) {
    const pieces: string[] = [];
    const feed = textFeed(content);
    for (let end = size; end < json.length + size; end += size) {
      const { value } = await parsePartialJson(json.slice(0, end));
      const text = value && typeof value === 'object' ? feed(value) : '';
      if (text) pieces.push(text);
    }
    return pieces;
  }
  const text = async (json: string) => (await fed(json)).join('');

  it('shows nothing of a "From the CV" or "Personal" answer without a valid passage', async () => {
    expect(await text(JSON.stringify(reply({ passage_ids: ['made.up'] })))).toBe('');
    // Shown: groundReply keeps it as "Personal".
    expect(await text(JSON.stringify(reply({ passage_ids: ['personal.music'] })))).toBe(
      reply({}).answer,
    );
    expect(await text(JSON.stringify(reply({ tag: 'personal', passage_ids: [] })))).toBe('');
    expect(
      await text(JSON.stringify(reply({ tag: 'personal', passage_ids: ['personal.music'] }))),
    ).toBe(reply({}).answer);
    // CV and personal passages together: shown, and groundReply keeps it as "From the CV".
    expect(
      await text(
        JSON.stringify(
          reply({ passage_ids: ['experience.orise.what-you-built', 'personal.music'] }),
        ),
      ),
    ).toBe(reply({}).answer);
  });

  it('shows the whole answer however the model output is cut into pieces', async () => {
    // Quotes, a line break, an escaped backslash, an accent and an emoji: every escape the JSON can hold.
    const answer = 'He said "yes".\nPath C:\\dev, caf\u00e9 \u{1F600} done';
    const compact = JSON.stringify(reply({ answer }));
    const escaped = compact.replace(
      /[\u0080-\uffff]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
    for (const json of [compact, JSON.stringify(reply({ answer }), null, 2), escaped]) {
      for (let size = 1; size <= json.length; size++) {
        const pieces = await fed(json, size);
        expect(pieces.join(''), `pieces of ${size}`).toBe(answer);
        // Never half an emoji on screen.
        expect(pieces.some((piece) => /[\uD800-\uDBFF]$/.test(piece))).toBe(false);
      }
    }
  });

  it('shows an answer about the assistant only when it cites nothing', async () => {
    expect(
      await text(
        JSON.stringify(reply({ tag: 'assistant', passage_ids: [], answer: 'No idea, honestly.' })),
      ),
    ).toBe('No idea, honestly.');
    expect(
      await text(
        JSON.stringify(
          reply({ tag: 'assistant', passage_ids: ['experience.orise'], answer: 'I built it.' }),
        ),
      ),
    ).toBe('');
  });

  it('shows "Not in the CV" and job-match answers as they come', async () => {
    expect(
      await text(
        JSON.stringify(reply({ tag: 'not_in_cv', passage_ids: [], answer: "The CV doesn't say." })),
      ),
    ).toBe("The CV doesn't say.");
    expect(
      await text(JSON.stringify(reply({ tag: 'checked_against_cv', passage_ids: [] }), null, 2)),
    ).toBe(reply({}).answer);
  });

  it('never shows the text of an "outside" reply', async () => {
    expect(
      await text(
        JSON.stringify(reply({ tag: 'outside', passage_ids: [], answer: 'Paris is the capital.' })),
      ),
    ).toBe('');
  });

  it('shows nothing for an unknown tag or passages written after the answer', async () => {
    expect(
      await text(
        '{"tag":"made_up","passage_ids":["experience.orise.what-you-built"],"answer":"Unknown tag."}',
      ),
    ).toBe('');
    // Written in another order, the passages can't be checked first, so nothing is shown early.
    expect(
      await text(
        '{"tag":"from_cv","answer":"Early.","passage_ids":["experience.orise.what-you-built"]}',
      ),
    ).toBe('');
  });
});
