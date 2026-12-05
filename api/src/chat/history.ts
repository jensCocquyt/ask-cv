import { randomBytes } from 'node:crypto';
import { odata, type TableClient } from '@azure/data-tables';
import type { ChatConfig } from './config';
import type { ChatReply, Turn } from './types';

// Earlier turns of a visit, kept in the "turns" table so the browser can't write the assistant's side.
// One partition per visit, one row per answered question. Rows are deleted with the counters, after two days.

export interface History {
  /** The last few turns of this conversation, oldest first. */
  read(conversation: number): Promise<Turn[]>;
  add(conversation: number, question: string, reply: ChatReply): Promise<unknown>;
}

type Limits = ChatConfig['limits'];

// Declined or failed answers say nothing the next question can build on.
const SKIP = new Set<ChatReply['tag']>(['no_answer', 'outside', 'limit']);

/** The last MAX_HISTORY_TURNS question/answer pairs, each text cut to MAX_HISTORY_CHARS. */
export function recentTurns(turns: Turn[], limits: Limits): Turn[] {
  if (!limits.historyTurns) return [];
  return turns.slice(-limits.historyTurns * 2).map((t) => ({ role: t.role, text: t.text.slice(0, limits.historyChars) }));
}

const EVIDENCE = { backed: 'in the CV', thin: 'some experience', none: 'not in the CV' };

/**
 * The answer as the visitor saw it: a job match with its requirements, so a follow-up can refer to them.
 * A requirement comes from the vacancy, so it is kept short and on one line.
 */
function kept(reply: ChatReply): string {
  const lines = reply.requirements.slice(0, 10).map((r) => `- ${r.text.replace(/\s+/g, ' ').slice(0, 200)}: ${EVIDENCE[r.evidence]}`);
  return [reply.answer, ...lines].join('\n');
}

export function tableHistory(table: TableClient, visit: string, limits: Limits, now = () => new Date()): History {
  return {
    async read(conversation) {
      if (!limits.historyTurns) return [];
      // "." sorts right after "-", so the range is exactly this conversation's rows.
      const filter = odata`PartitionKey eq ${visit} and RowKey ge ${`${conversation}-`} and RowKey lt ${`${conversation}.`}`;
      const pairs: { rowKey: string; question: string; answer: string }[] = [];
      for await (const r of table.listEntities<{ question: string; answer: string }>({ queryOptions: { filter } })) {
        pairs.push({ rowKey: r.rowKey!, question: r.question, answer: r.answer });
      }
      pairs.sort((a, b) => (a.rowKey < b.rowKey ? -1 : 1));
      const turns = pairs.flatMap((p): Turn[] => [{ role: 'visitor', text: p.question }, { role: 'assistant', text: p.answer }]);
      return recentTurns(turns, limits);
    },
    async add(conversation, question, reply) {
      if (!limits.historyTurns || SKIP.has(reply.tag)) return;
      await table.createEntity({
        partitionKey: visit,
        // The suffix keeps two requests in the same millisecond from colliding.
        rowKey: `${conversation}-${now().toISOString()}-${randomBytes(3).toString('hex')}`,
        question: question.slice(0, limits.historyChars),
        answer: kept(reply).slice(0, limits.historyChars),
      });
    },
  };
}
