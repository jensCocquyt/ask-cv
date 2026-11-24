import { randomBytes } from 'node:crypto';
import type { TableClient } from '@azure/data-tables';
import type { Outcome } from './handle';
import type { ChatReply, Question } from './types';

// The question log (MIL-22): every question with its reply, gate result and cost, kept for review
// in the "questions" table, one partition per UTC day. Rows older than QUESTION_RETENTION_DAYS are purged.

/** Table storage caps a string property at 64 KiB (32K UTF-16 characters). */
const clip = (text: string) => text.slice(0, 30_000);

/** Valid JSON under the property limit: long texts are cut, and items past the limit are left out. */
function requirementsJson(requirements: ChatReply['requirements']) {
  const items = requirements.map((r) => ({ text: r.text.slice(0, 500), evidence: r.evidence }));
  while (items.length && JSON.stringify(items).length > 30_000) items.pop();
  return items.length ? JSON.stringify(items) : '';
}

export function questionRow(visit: string, question: Question, outcome: Outcome, now = new Date()) {
  const { reply, cost, gate, limit } = outcome;
  return {
    partitionKey: now.toISOString().slice(0, 10),
    // Sorts by time within the day.
    rowKey: `${now.toISOString()}-${randomBytes(3).toString('hex')}`,
    visit,
    message: clip(question.message),
    pasted: question.pasted,
    historyTurns: question.history.length,
    tag: reply.tag,
    answer: clip(reply.answer),
    passages: [...new Set([...reply.citations.map((c) => c.passageId)])].join(' '),
    requirements: requirementsJson(reply.requirements),
    gatePass: gate?.pass ?? null,
    gateScores: gate ? JSON.stringify(gate.scores) : '',
    limit: limit ?? '',
    /** Micro-dollars; -1 when unknown. */
    cost: cost ?? -1,
  };
}

export function questionLog(table: TableClient, visit: string) {
  return (question: Question, outcome: Outcome) => table.createEntity(questionRow(visit, question, outcome));
}
