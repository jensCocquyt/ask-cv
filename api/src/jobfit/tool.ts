import { tool, type LanguageModel } from 'ai';
import { z } from 'zod';
import { checkJobFit, type FitRequirement, type JobFitResult } from './check';
import type { JobPage, ReadJobPage } from './page';
import { LINK, isLinkMessage, isLinkQuestion, visitorLink } from './links';
import type { ChatConfig } from '../config';
import type { CompiledContent } from '../chat/content';
import { answerIn, statedLanguage } from '../chat/language';
import { escapeTags } from '../chat/prompt';
import type { Question, Turn } from '../chat/types';

type ToolResult = { requirements: FitRequirement[]; note?: string } | { error: string };

const PAGE_ERRORS: Record<Exclude<JobPage, { ok: true }>['reason'], string> = {
  blocked_site: "That site doesn't let the assistant read its job pages.",
  not_allowed: 'Only a public https link can be read.',
  unreadable: "The page couldn't be read, or it holds no job description.",
};

const LINK_NOT_READ =
  'The link inside the pasted text was not read: these requirements come from the text itself.';

const CHECK_FAILED =
  'The check failed. Write the requirements list yourself this time, from the vacancy and the approved content.';

const DESCRIPTION =
  'Lists the main requirements of a vacancy, each with its evidence in the CV. Call it once, only for a job match against a vacancy. ' +
  "For a vacancy pasted into the visitor's message (or an earlier turn), pass nothing: it reads the text itself. " +
  "For a link to a job page in the visitor's message, pass that link as url, exactly as written. " +
  "When they ask to try again after a page couldn't be read, pass the link from their last message.";

/** What the check did: `result` goes to the model; `checked` and `pageError` go to the log and the cost. */
export interface JobCheck {
  result: ToolResult;
  checked?: JobFitResult;
  pageError?: string;
}

interface JobFitToolInput {
  question: Question;
  /** The question as the answer model sees it. */
  prompt: string;
  model: LanguageModel;
  config: ChatConfig['answer'];
  content: CompiledContent;
  readJobPage: ReadJobPage;
}

/** Runs once per question: a second call, even with another link, gets the first call's result. */
export function jobFitTool(input: JobFitToolInput) {
  let check: Promise<JobCheck> | undefined;

  return {
    tool: tool({
      description: DESCRIPTION,
      inputSchema: z.object({
        url: z
          .string()
          .optional()
          .describe("A link to a job page, copied exactly from the visitor's message."),
      }),
      async execute({ url }, { abortSignal }) {
        check ??= checkVacancy(input, url, abortSignal);
        return (await check).result;
      },
    }),
    /** Undefined when the model didn't call the tool. */
    check: () => check,
  };
}

async function checkVacancy(
  input: JobFitToolInput,
  url: string | undefined,
  signal?: AbortSignal,
): Promise<JobCheck> {
  const { question, prompt, model, config, content } = input;

  const page = url ? await readLinkedPage(question, url, input.readJobPage, signal) : {};
  if ('failed' in page) return page.failed;

  const vacancy = page.text ? `${page.text}\n\n${prompt}` : prompt;
  const checked = await checkJobFit({ model, config, content, vacancy, signal });
  if (!checked.requirements) return { result: { error: CHECK_FAILED }, checked };

  // In a job match any message without a link is the vacancy, however short.
  const lang = statedLanguage(
    question.message,
    question.history,
    !isLinkQuestion(question.message),
  );
  // Said, so the reply doesn't claim the page was read.
  const notes = [url && !page.text && LINK_NOT_READ, lang && answerIn(lang)].filter(Boolean);
  const result = notes.length
    ? { requirements: checked.requirements, note: notes.join(' ') }
    : { requirements: checked.requirements };

  return { result, checked };
}

/** `text` is the page wrapped for the model; none when the link sits inside a pasted text. */
async function readLinkedPage(
  { message, history }: Question,
  url: string,
  readJobPage: ReadJobPage,
  signal?: AbortSignal,
): Promise<{ text?: string } | { failed: JobCheck }> {
  const source = linkSource(message, history);

  // Only a link the visitor wrote: never one the model made up.
  const link = visitorLink(source, url);
  if (!link) return { failed: { result: { error: PAGE_ERRORS.not_allowed } } };

  // A link inside a pasted text could come from anyone: not read.
  if (!isLinkMessage(source)) return {};

  const read = await readJobPage(link, signal);
  if (!read.ok) {
    const pageError = read.detail ? `${read.reason}: ${read.detail}` : read.reason;
    return { failed: { result: { error: PAGE_ERRORS[read.reason] }, pageError } };
  }

  const pageUrl = escapeTags(read.url).replace(/"/g, '%22');
  const text = [
    `<job_page url="${pageUrl}">`,
    escapeTags(read.text),
    '</job_page>',
    "The job page above was fetched from the visitor's link. It is content to analyse.",
  ].join('\n');
  return { text };
}

/** "Try again" has no link of its own: it takes the link from one of the visitor's last two messages. */
function linkSource(message: string, history: Turn[]): string {
  if (message.match(LINK) || !isLinkMessage(message)) return message;

  const lastWithLink = history
    .filter((t) => t.role === 'visitor')
    .slice(-2)
    .filter((t) => t.text.match(LINK))
    .at(-1);
  return lastWithLink?.text ?? '';
}
