import { expect, it } from 'vitest';
import { fetchJobText } from '../src/chat/jobpage';

// Reads a LinkedIn job the way the API reads a visitor's link, from a runner (Azure IPs). Not part of the gating test
// set (eval.yml). No fixed posting: it takes an open job from LinkedIn's public job search. The search pages are
// rate limited more than a single job's page, so it tries two of them.
const SEARCHES = [
  'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=developer&location=Belgium',
  'https://www.linkedin.com/jobs/search?keywords=developer&location=Belgium',
];

async function openJobId(): Promise<string | undefined> {
  for (const url of SEARCHES) {
    const res = await fetch(url, { headers: { 'user-agent': 'ask-cv job page reader' } });
    const id = res.ok ? /jobPosting:(\d{5,15})/.exec(await res.text())?.[1] : undefined;
    if (id) return id;
    console.warn(`${url}: ${res.status}, no job id`);
  }
}

it('reads a LinkedIn job posting from its guest page', async () => {
  const id = await openJobId();
  expect(id, 'no open job found in the search pages').toBeDefined();

  const page = await fetchJobText(`https://www.linkedin.com/jobs/view/${id}/`);
  if (!page.ok) {
    // Why: LinkedIn's status (429 or 999 is a refusal) and the start of what it sent.
    const res = await fetch(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`, { headers: { 'user-agent': 'ask-cv job page reader' } });
    console.warn(`job ${id}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
  expect(page).toMatchObject({ ok: true, url: `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}` });
  expect(page.ok && page.text.length).toBeGreaterThan(300);
});
