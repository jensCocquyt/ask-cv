import { expect, it } from 'vitest';
import { fetchJobText } from '../src/chat/jobpage';

// Reads a LinkedIn job the way the API reads a visitor's link, from a runner (Azure IPs). Not part of the gating test
// set (eval.yml). No fixed posting: it takes the first open job from LinkedIn's public guest search.
const SEARCH = 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=developer&location=Belgium';

it('reads a LinkedIn job posting from its guest page', async () => {
  const res = await fetch(SEARCH, { headers: { 'user-agent': 'ask-cv job page reader' } });
  expect(res.status).toBe(200);
  const id = /urn:li:jobPosting:(\d+)/.exec(await res.text())?.[1];
  expect(id).toBeDefined();

  const page = await fetchJobText(`https://www.linkedin.com/jobs/view/${id}/`);
  expect(page).toMatchObject({ ok: true, url: `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}` });
  expect(page.ok && page.text.length).toBeGreaterThan(300);
});
