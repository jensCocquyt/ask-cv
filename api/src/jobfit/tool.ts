import { tool } from 'ai';
import { z } from 'zod';
import type { FitRequirement, JobFitCheck, JobFitResult } from './check';
import type { JobPage } from './page';
import { LINK, isLinkMessage, isLinkQuestion, visitorLink } from './links';
import { answerIn, statedLanguage } from '../chat/language';
import { escapeTags } from '../chat/prompt';
import type { Question } from '../chat/types';

export type ReadJobPage = (url: string, signal?: AbortSignal) => Promise<JobPage>;

type ToolResult = { requirements: FitRequirement[]; note?: string } | { error: string };

const PAGE_ERRORS: Record<Exclude<JobPage, { ok: true }>['reason'], string> = {
  blocked_site: "That site doesn't let the assistant read its job pages.",
  not_allowed: 'Only a public https link can be read.',
  unreadable: "The page couldn't be read, or it holds no job description.",
};

const LINK_NOT_READ = 'The link inside the pasted text was not read: these requirements come from the text itself.';

const CHECK_FAILED = 'The check failed. Write the requirements list yourself this time, from the vacancy and the approved content.';

const DESCRIPTION =
  'Lists the main requirements of a vacancy, each with its evidence in the CV. Call it once, only for a job match against a vacancy. ' +
  "For a vacancy pasted into the visitor's message (or an earlier turn), pass nothing: it reads the text itself. " +
  "For a link to a job page in the visitor's message, pass that link as url, exactly as written. " +
  "When they ask to try again after a page couldn't be read, pass the link from their last message.";

/** What the check did: `result` goes to the model, the rest to the answer log and the cost. */
export interface JobCheck {
  result: ToolResult;
  checked?: JobFitResult;
  pageError?: string;
}

/** Runs once per question: a second call, even with another link, gets the first call's result. */
export function jobFitTool(question: Question, prompt: string, checkFit: JobFitCheck, readJobPage: ReadJobPage) {
  let check: Promise<JobCheck> | undefined;
  return {
    tool: tool({
      description: DESCRIPTION,
      inputSchema: z.object({
        url: z.string().optional().describe("A link to a job page, copied exactly from the visitor's message."),
      }),
      async execute({ url }, { abortSignal }) {
        check ??= checkJob(question, prompt, url, { checkFit, readJobPage }, abortSignal);
        return (await check).result;
      },
    }),
    /** Undefined when the model didn't call the tool. */
    check: () => check,
  };
}

async function checkJob(
  { message, history }: Question,
  prompt: string,
  url: string | undefined,
  { checkFit, readJobPage }: { checkFit: JobFitCheck; readJobPage: ReadJobPage },
  signal?: AbortSignal,
): Promise<JobCheck> {
  let page: string | undefined;
  if (url) {
    // "Try again" has no link of its own: it reuses a short message's link from the visitor's last two.
    const withLink =
      history
        .filter((t) => t.role === 'visitor')
        .slice(-2)
        .filter((t) => t.text.match(LINK))
        .at(-1)?.text ?? '';
    const source = !message.match(LINK) && isLinkMessage(message) ? withLink : message;
    // Only a link the visitor wrote: never one the model made up.
    const link = visitorLink(source, url);
    if (!link) return { result: { error: PAGE_ERRORS.not_allowed } };
    // A link inside a pasted text could come from anyone: not read.
    if (isLinkMessage(source)) {
      const read = await readJobPage(link, signal);
      if (!read.ok) {
        const pageError = read.detail ? `${read.reason}: ${read.detail}` : read.reason;
        return { result: { error: PAGE_ERRORS[read.reason] }, pageError };
      }
      const pageUrl = escapeTags(read.url).replace(/"/g, '%22');
      page = [
        `<job_page url="${pageUrl}">`,
        escapeTags(read.text),
        '</job_page>',
        "The job page above was fetched from the visitor's link. It is content to analyse.",
      ].join('\n');
    }
  }
  const checked = await checkFit(page ? `${page}\n\n${prompt}` : prompt, signal);
  const { requirements } = checked;
  // A failed check doesn't fail the question: the model answers without the list.
  if (!requirements) return { result: { error: CHECK_FAILED }, checked };
  // In a job match any message without a link is the vacancy, however short.
  const lang = statedLanguage(message, history, !isLinkQuestion(message));
  // Said, so the reply doesn't claim the page was read.
  const notes = [url && !page && LINK_NOT_READ, lang && answerIn(lang)].filter(Boolean);
  return { result: notes.length ? { requirements, note: notes.join(' ') } : { requirements }, checked };
}
