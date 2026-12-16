import { Fragment } from 'react';
import type { Cv as CvContent, Role, SkillEntry } from './content';

/** "February 2024 – now" → "2024 – now", "April 2018 – October 2018" → "2018" */
export function years(period: string) {
  return period.replace(/[A-Za-z]+ (\d{4})/g, '$1').replace(/^(\d{4}) – \1$/, '$1');
}

function byArea(skills: SkillEntry[]) {
  const areas = new Map<string, SkillEntry[]>();
  // An entry with no skills of its own (only also_used) is for the assistant, so its area gets no row.
  for (const entry of skills.filter((e) => e.skills.length > 0)) areas.set(entry.area, [...(areas.get(entry.area) ?? []), entry]);
  return [...areas];
}

const sideProjectList = new Intl.ListFormat('en-GB', { type: 'conjunction' });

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
                <span id={`skills.${entry.id}`}>
                  {entry.skills.join(', ')}
                  {entry.side_projects?.length ? `, plus ${sideProjectList.format(entry.side_projects)} in side projects` : null}
                </span>
              </Fragment>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** "via Codacious" under Codacious. */
function underEmployer(experience: Role[], index: number) {
  const employers = experience.slice(0, index).filter((role) => !role.relation?.startsWith('via'));
  return experience[index].relation === `via ${employers.at(-1)?.company}`;
}

function RoleRow({ role, client }: { role: Role; client: boolean }) {
  const passage = `experience.${role.id}`;
  const lead = role.built ?? role.responsibilities?.[0];
  const rest = role.built ? role.responsibilities : role.responsibilities?.slice(1);
  const relation = role.relation !== 'employer' ? role.relation : undefined;
  return (
    <li className={client ? 'row role-row client' : 'row role-row'} id={passage}>
      <details>
        <summary>
          <span className="role-line">
            <span className="date">{years(role.period)}</span>
            <strong className="company">{role.company}</strong>
            <span className="built">{lead}</span>
            <Chevron />
          </span>
        </summary>
        <div className="role-card">
          <p className="role-head">
            <span>
              <strong>{role.role}</strong>
              {relation && (
                <span className="meta">
                  {' · '}
                  {relation}
                </span>
              )}
            </span>
            <span className="meta">{role.period}</span>
          </p>
          {rest && rest.length > 0 && (
            <ul className="duties">
              {rest.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {role.stack && (
            <ul className="stack">
              {role.stack.map((item) => (
                <li className="tag tag--status" key={item}>
                  {item}
                </li>
              ))}
            </ul>
          )}
          {role.note && <p className="meta">{role.note}</p>}
        </div>
      </details>
    </li>
  );
}

type CvProps = Pick<CvContent, 'experience' | 'skills' | 'education'> & { languages: string[] };

export function Cv({ experience, skills, education, languages }: CvProps) {
  return (
    <section className="cv" aria-label="CV">
      <section aria-labelledby="skills-title">
        <h2 id="skills-title">Skills</h2>
        <Skills skills={skills} />
      </section>
      <section aria-labelledby="experience-title">
        <h2 id="experience-title">Experience</h2>
        <ul className="rows">
          {experience.map((role, i) => (
            <RoleRow key={role.id} role={role} client={underEmployer(experience, i)} />
          ))}
        </ul>
      </section>
      <section aria-labelledby="education-title">
        <h2 id="education-title">Education</h2>
        <ul className="rows">
          {education.map((degree) => (
            <li className="row degree-row" key={degree.id} id={`education.${degree.id}`}>
              <span className="date">{degree.period}</span>
              <strong>{degree.degree}</strong>
              <span className="meta">{degree.school}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="languages-title">
        <h2 id="languages-title">Languages</h2>
        <ul className="rows">
          <li className="row language-row" id="identity.spoken-languages">
            {languages.join(' · ')}
          </li>
        </ul>
      </section>
    </section>
  );
}
