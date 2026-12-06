import { expect, it } from 'vitest';
import { fetchJobText } from '../src/chat/jobpage';

// A live LinkedIn posting, read the way the API reads a visitor's link. Not part of the gating test set (eval.yml).
// When it fails because the posting is gone, replace the id with any open job on LinkedIn.
const JOB = 'https://www.linkedin.com/jobs/view/4471123622/';

it('reads a LinkedIn job posting from its guest page', async () => {
  const page = await fetchJobText(JOB);
  expect(page).toMatchObject({ ok: true, url: 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/4471123622' });
  expect(page.ok && page.text.length).toBeGreaterThan(500);
});
