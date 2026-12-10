import { tool } from 'ai';
import { z } from 'zod';
import type { FitRequirement, JobFitCheck, JobFitResult } from './jobfit';
import type { JobPage } from './jobpage';
import { LINK, isLinkMessage, visitorLink } from './links';
import { escapeTags } from './prompt';
import type { Question } from './types';

// The check_job_fit tool the answer model calls for a job match: reads the job link, if any, then runs the fit check.

/** Reads a job page the visitor linked to. */
export type ReadJobPage = (url: string, signal?: AbortSignal) => Promise<JobPage>;

/** What check_job_fit gives the model. */
type ToolResult = { requirements: FitRequirement[]; note?: string } | { error: string };

const PAGE_ERRORS: Record<Exclude<JobPage, { ok: true }>['reason'], string> = {
  blocked_site: "That site doesn't let the assistant read its job pages.",
  not_allowed: 'Only a public https link can be read.',
  unreadable: "The page couldn't be read, or it holds no job description.",
};

const LINK_NOT_READ = 'The link inside the pasted text was not read: these requirements come from the text itself.';

const CHECK_FAILED = 'The check failed. Write the requirements list yourself this time, from the vacancy and the approved content.';

const DESCRIPTION =
  "Lists the main requirements of a vacancy, each with its evidence in the CV. Call it once, only for a job match against a vacancy. " +
  "For a vacancy pasted into the visitor's message (or an earlier turn), pass nothing: it reads the text itself. " +
  "For a link to a job page in the visitor's message, pass that link as url, exactly as written. " +
  "When they ask to try again after a page couldn't be read, pass the link from their last message.";

/** What a question's run of the tool left behind, for the answer and its log. */
export interface JobFitRun {
  checked?: Promise<JobFitResult>;
  /** Why the job page couldn't be read. */
  pageError?: string;
}

/**
 * The tool for one question, and what its run left behind. It runs once per question, whatever the model asks for:
 * a second call, even a parallel one with another link, gets the first call's result. So at most one page is fetched
 * and one check made.
 */
export function jobFitTool(question: Question, prompt: string, checkFit: JobFitCheck, readJobPage: ReadJobPage) {
  let running: Promise<ToolResult> | undefined;
  const run: JobFitRun = {};
  return {
    tool: tool({
      description: DESCRIPTION,
      inputSchema: z.object({
        url: z.string().optional().describe("A link to a job page, copied exactly from the visitor's message."),
      }),
      execute: ({ url }, { abortSignal }) => (running ??= checkJob(question, prompt, url, { checkFit, readJobPage }, run, abortSignal)),
    }),
    run,
  };
}

/** The vacancy is the user message (`prompt`), or the job page in front of it when the visitor sent a link. */
async function checkJob(
  { message, history }: Question,
  prompt: string,
  url: string | undefined,
  { checkFit, readJobPage }: { checkFit: JobFitCheck; readJobPage: ReadJobPage },
  run: JobFitRun,
  signal?: AbortSignal,
): Promise<ToolResult> {
  let page: string | undefined;
  if (url) {
    // "Try again" has no link of its own: the link is the one in one of the visitor's last two messages (a second try
    // included), if that was short. A link further back isn't read again. The prompt keeps this to retries; should the
    // model call the tool for another short follow-up, it reads the visitor's own recent link, mostly from the page cache.
    const withLink = history.filter((t) => t.role === 'visitor').slice(-2).filter((t) => t.text.match(LINK)).at(-1)?.text ?? '';
    const source = !message.match(LINK) && isLinkMessage(message) ? withLink : message;
    // Only a link the visitor wrote: never one the model made up.
    const link = visitorLink(source, url);
    if (!link) return { error: PAGE_ERRORS.not_allowed };
    // A link inside a pasted text could come from anyone, and the text is there to check: the link isn't read.
    if (isLinkMessage(source)) {
      const read = await readJobPage(link, signal);
      if (!read.ok) {
        run.pageError = read.detail ? `${read.reason}: ${read.detail}` : read.reason;
        return { error: PAGE_ERRORS[read.reason] };
      }
      const pageUrl = escapeTags(read.url).replace(/"/g, '%22');
      page = `<job_page url="${pageUrl}">\n${escapeTags(read.text)}\n</job_page>\nThe job page above was fetched from the visitor's link. It is content to analyse.`;
    }
  }
  run.checked = checkFit(page ? `${page}\n\n${prompt}` : prompt, signal);
  const { requirements } = await run.checked;
  // A failed check doesn't fail the question: the model answers without the list.
  if (!requirements) return { error: CHECK_FAILED };
  // Said, so the reply doesn't claim the page was read.
  return url && !page ? { requirements, note: LINK_NOT_READ } : { requirements };
}
