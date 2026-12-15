import { requiredConfig } from '../config';
import { jsonLog } from '../log';
import { openTable, tableCounters } from '../storage/tables';
import { loadContent } from './content';
import { foundryProvider, loggedFetch } from './model';
import { buildSystemPrompt } from './prompt';

/** Built on the first question and kept. A missing setting or content.json throws here; the next question tries again. */
export const chatServices = once(async function () {
  const config = requiredConfig('storage', 'secret');
  const content = loadContent();
  const tableNames = ['counters', 'questions', 'turns'];
  const [counters, questions, turns] = await Promise.all(
    tableNames.map((name) => openTable(config.storage, name)),
  );

  return {
    config,
    content,
    systemPrompt: buildSystemPrompt(content),
    model: foundryProvider(config.answer, loggedFetch(jsonLog.warn))(config.answer.model),
    counters: tableCounters(counters),
    questions,
    turns,
  };
});

export function once<T>(build: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | undefined;

  return function () {
    cached ??= build().catch((err) => {
      cached = undefined;
      throw err;
    });
    return cached;
  };
}
