// Throwaway: how often check_job_fit's verdicts change between runs, per effort.
import { checkJobFit } from '../src/jobfit/check';
import { foundryModel } from '../src/chat/model';
import { readConfig } from '../src/config';
import { loadCases, loadEvalContent } from './cases';

const RUNS = Number(process.env.RUNS ?? 5);
const efforts = (process.env.EFFORTS ?? 'low,medium').split(',') as ('low' | 'medium')[];
const content = loadEvalContent();
const base = readConfig(process.env).answer;
const model = foundryModel(base);

const cases = loadCases()
  .filter((c) => c.evidence)
  .map((c) => ({ id: c.id, message: c.message, evidence: c.evidence! }));
cases.push({
  id: 'ghent-customers',
  message: `Would Jens fit this role?

Software Engineer, Ghent
- You talk to customers to understand their needs
- You mentor junior developers
- Experience with IoT or industrial data
- 5+ years of .NET
- TypeScript and Angular`,
  evidence: { mentor: 'backed', iot: 'backed', '\\.net': 'backed', angular: 'backed' },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  for (const effort of efforts) {
    const config = { ...base, jobFitEffort: effort };
    let expected = 0;
    let right = 0;
    let flips = 0;
    let failed = 0;
    const times: number[] = [];
    for (const c of cases) {
      const seen = new Map<string, string[]>();
      for (let i = 0; i < RUNS; i++) {
        const started = Date.now();
        const out = await checkJobFit({ model, config, content, vacancy: c.message });
        times.push(Date.now() - started);
        if (!out.requirements) {
          failed++;
          console.log(`  ${c.id} run ${i}: failed ${out.error}`);
          continue;
        }
        for (const r of out.requirements) {
          const key = r.text.toLowerCase();
          seen.set(key, [...(seen.get(key) ?? []), r.evidence]);
        }
        for (const [pattern, want] of Object.entries(c.evidence)) {
          const hit = out.requirements.find((r) => new RegExp(pattern, 'i').test(r.text));
          expected++;
          if (hit && new RegExp(`^(${want})$`).test(hit.evidence)) right++;
          else console.log(`  ${c.id} run ${i}: ${pattern} -> ${hit ? `${hit.text}: ${hit.evidence}` : 'missing'} (want ${want})`);
        }
        await sleep(1500);
      }
      for (const [text, verdicts] of seen) {
        if (new Set(verdicts).size > 1) {
          flips++;
          console.log(`  flip ${c.id}: "${text}" ${verdicts.join(' ')}`);
        }
      }
    }
    times.sort((a, b) => a - b);
    const q = (p: number) => (times[Math.floor(p * (times.length - 1))] / 1000).toFixed(1);
    console.log(
      `RESULT effort ${effort}: expected verdicts ${right}/${expected}, requirements that flipped ${flips}, failed checks ${failed}, check time median ${q(0.5)} s, p90 ${q(0.9)} s, max ${q(1)} s`,
    );
  }
}

main();
