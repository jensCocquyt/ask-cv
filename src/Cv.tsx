import { Fragment } from 'react';
import type { Degree, Role, SkillEntry } from './content';

// "The CV at a glance". data-passage holds the passage id the assistant cites (see api/src/chat/content.ts).

/** "February 2024 – now" → "2024 – now", "April 2018 – October 2018" → "2018" */
export function years(period: string) {
  return period.replace(/[A-Za-z]+ (\d{4})/g, '$1').replace(/^(\d{4}) – \1$/, '$1');
}

/** The years of a role. "now" gets the highlighter. */
function Years({ period }: { period: string }) {
  const text = years(period);
  if (!text.endsWith('now')) return <>{text}</>;
  return (
    <>
      {text.slice(0, -'now'.length)}
      <span className="mark">now</span>
    </>
  );
}

function byArea(skills: SkillEntry[]) {
  const areas = new Map<string, SkillEntry[]>();
  for (const entry of skills) areas.set(entry.area, [...(areas.get(entry.area) ?? []), entry]);
  return [...areas];
}

function Chevron() {
  return (
    <svg className="chevron" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2 4.5 6 8.5 10 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function Skills({ skills }: { skills: SkillEntry[] }) {
  return (
    <ul className="skill-rows">
      {byArea(skills).map(([area, entries]) => (
        <li className="skill-row" key={area}>
          <span className="skill-area">{area}</span>
          <span>
            {entries.map((entry, i) => (
              <Fragment key={entry.id}>
                {i > 0 && ', '}
                <span id={`skills.${entry.id}`} tabIndex={-1} data-passage={`skills.${entry.id}`}>
                  {entry.skills.join(', ')}
                </span>
              </Fragment>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** True for a client reached through the employer listed above it: "via Codacious" under Codacious. */
function underEmployer(experience: Role[], index: number) {
  const employers = experience.slice(0, index).filter((role) => !role.relation?.startsWith('via'));
  return experience[index].relation === `via ${employers.at(-1)?.company}`;
}

function RoleRow({ role, client }: { role: Role; client: boolean }) {
  const passage = `experience.${role.id}`;
  // The line shows what was built. A role without it shows its first responsibility, which the open row repeats in the list.
  const lead = role.built ?? role.responsibilities?.[0];
  const viaEmployer = role.relation?.startsWith('via');
  return (
    <li className={client ? 'row role-row client' : 'row role-row'} id={passage} tabIndex={-1}>
      <details>
        <summary>
          <span className="role-line">
            <span className="date">
              <Years period={role.period} />
            </span>
            <strong className="company">{role.company}</strong>
            <span className="built" data-passage={role.built && `${passage}.built`}>
              {lead}
            </span>
            <Chevron />
          </span>
        </summary>
        <div className="role-detail">
          <p className="meta">
            <span data-passage={`${passage}.role`}>{role.role}</span>
            {viaEmployer && (
              <>
                {' · '}
                <span data-passage={`${passage}.relation`}>{role.relation}</span>
              </>
            )}
            {' · '}
            <span data-passage={`${passage}.period`}>{role.period}</span>
          </p>
          {role.responsibilities && (
            <ul data-passage={`${passage}.responsibilities`}>
              {role.responsibilities.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {role.stack && (
            <p className="stack" data-passage={`${passage}.stack`}>
              {role.stack.join(' · ')}
            </p>
          )}
          {role.note && (
            <p className="meta" data-passage={`${passage}.note`}>
              {role.note}
            </p>
          )}
        </div>
      </details>
    </li>
  );
}

export function Cv({ experience, skills, education }: { experience: Role[]; skills: SkillEntry[]; education: Degree[] }) {
  return (
    <section className="cv" aria-labelledby="cv-title">
      <h2 id="cv-title">The CV at a glance</h2>
      <section aria-labelledby="skills-title">
        <h3 id="skills-title">Skills</h3>
        <Skills skills={skills} />
      </section>
      <section aria-labelledby="experience-title">
        <h3 id="experience-title">Experience</h3>
        <ul className="rows">
          {experience.map((role, i) => (
            <RoleRow key={role.id} role={role} client={underEmployer(experience, i)} />
          ))}
        </ul>
      </section>
      <section aria-labelledby="education-title">
        <h3 id="education-title">Education</h3>
        <ul className="rows">
          {education.map((degree) => (
            <li className="row degree-row" key={degree.id} id={`education.${degree.id}`} tabIndex={-1} data-passage={`education.${degree.id}`}>
              <span className="date">{degree.period}</span>
              <strong>{degree.degree}</strong>
              <span className="meta">{degree.school}</span>
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}
