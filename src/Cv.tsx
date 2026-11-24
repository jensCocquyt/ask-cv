import type { Degree, Role, SkillEntry } from './content';

// "The CV at a glance". data-passage holds the passage id the assistant cites (see api/src/chat/content.ts).

/** "February 2024 – now" → "2024 – now", "April 2018 – October 2018" → "2018" */
export function years(period: string) {
  return period.replace(/[A-Za-z]+ (\d{4})/g, '$1').replace(/^(\d{4}) – \1$/, '$1');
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

function RoleRow({ role }: { role: Role }) {
  const passage = `experience.${role.id}`;
  return (
    <li className="row role-row" id={passage} tabIndex={-1}>
      <details>
        <summary>
          <span className="role-line">
            <span className="date">{years(role.period)}</span>
            <span className="role-name">
              <strong>{role.company}</strong> · <span data-passage={`${passage}.role`}>{role.role}</span>
              {role.relation?.startsWith('via') && (
                <span className="meta">
                  {' · '}
                  <span data-passage={`${passage}.relation`}>{role.relation}</span>
                </span>
              )}
            </span>
            <Chevron />
          </span>
        </summary>
        <div className="role-detail">
          <p className="meta" data-passage={`${passage}.period`}>
            {role.period}
          </p>
          {role.built && <p data-passage={`${passage}.built`}>{role.built}</p>}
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
      <div className="cv-columns">
        <div className="cv-wide">
          <section aria-labelledby="experience-title">
            <h3 id="experience-title">Experience</h3>
            <ul className="rows">
              {experience.map((role) => (
                <RoleRow key={role.id} role={role} />
              ))}
            </ul>
          </section>
        </div>
        <div className="cv-narrow">
          <section aria-labelledby="skills-title">
            <h3 id="skills-title">Skills</h3>
            <ul className="rows">
              {byArea(skills).map(([area, entries]) => (
                <li className="row skill-row" key={area}>
                  <span className="skill-area">{area}</span>
                  <span>
                    {entries.map((entry) => (
                      <span className="skill-entry" key={entry.id} id={`skills.${entry.id}`} tabIndex={-1} data-passage={`skills.${entry.id}`}>
                        {entry.skills.join(', ')}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="education-title">
            <h3 id="education-title">Education</h3>
            <ul className="rows">
              {education.map((degree) => (
                <li className="row split-row" key={degree.id} id={`education.${degree.id}`} tabIndex={-1} data-passage={`education.${degree.id}`}>
                  <strong>{degree.degree}</strong>
                  <span className="meta">
                    {degree.school}, <span className="date">{degree.period}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </section>
  );
}
