import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { content } from './content';

describe('App', () => {
  it('shows the name and intro from content.json', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: content.identity.name })).toBeInTheDocument();
    expect(screen.getByText(content.identity.intro)).toBeInTheDocument();
  });

  it('shows the portrait in the header', () => {
    render(<App />);
    expect(screen.getByRole('img', { name: `Portrait of ${content.identity.name}` })).toHaveAttribute('src', '/portrait.jpg');
  });

  it('lists every role, skill area and degree', () => {
    render(<App />);
    const experience = screen.getByRole('heading', { name: 'Experience' }).closest('section')!;
    expect(experience.querySelectorAll('details')).toHaveLength(content.experience.length);
    expect(screen.getByText('Professional Bachelor Informatics')).toBeInTheDocument();
    const skills = screen.getByRole('heading', { name: 'Skills' }).closest('section')!;
    const shown = content.skills.filter((s) => s.skills.length > 0 && !('draft' in s));
    expect(skills.querySelectorAll('.skill-row')).toHaveLength(new Set(shown.map((s) => s.area)).size);
  });

  it('marks the skills used only in side projects', () => {
    render(<App />);
    expect(document.getElementById('skills.ai')).toHaveTextContent('Coding agents, plus RAG, tool calling and LLM evals in side projects');
  });

  it('puts skills first and shows what was built on each role line', () => {
    render(<App />);
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual(['Skills', 'Experience', 'Education', 'Languages']);
    const orise = content.experience[0];
    expect(document.getElementById(`experience.${orise.id}`)!.querySelector('summary')).toHaveTextContent(orise.built!);
    // No `built`: the first responsibility is on the line and the card lists the rest.
    const codacious = content.experience.find((role) => !role.built && role.responsibilities!.length > 1)!;
    const row = document.getElementById(`experience.${codacious.id}`)!;
    expect(row.querySelector('summary')).toHaveTextContent(codacious.responsibilities![0]);
    const rest = [...row.querySelectorAll('.duties li')].map((li) => li.textContent);
    expect(rest).toEqual(codacious.responsibilities!.slice(1));
  });

  it('opens a role into a card with the role title, period and stack tags', () => {
    render(<App />);
    const orise = content.experience[0];
    const card = document.getElementById(`experience.${orise.id}`)!.querySelector('.role-card')!;
    expect(card).toHaveTextContent(orise.role);
    expect(card).toHaveTextContent(orise.period);
    expect(card.querySelectorAll('.duties li')).toHaveLength(orise.responsibilities!.length);
    expect([...card.querySelectorAll('.stack li')].map((li) => li.textContent)).toEqual(orise.stack);
    // One responsibility, already on the line: no list in the card.
    const single = content.experience.find((role) => !role.built && role.responsibilities!.length === 1)!;
    const singleRow = document.getElementById(`experience.${single.id}`)!;
    expect(singleRow.querySelector('.duties')).toBeNull();
    expect(singleRow.querySelector('.built')).toHaveTextContent(single.responsibilities![0]);
  });

  it('marks a client only under the employer it was reached through', () => {
    render(<App />);
    const marked = content.experience.filter((role) => document.getElementById(`experience.${role.id}`)!.classList.contains('client'));
    expect(marked.map((role) => role.relation)).toEqual(marked.map(() => 'via Codacious'));
    expect(marked.length).toBe(content.experience.filter((role) => role.relation === 'via Codacious').length);
    expect(document.getElementById('experience.codacious')).not.toHaveClass('client');
  });

  it('leaves draft and assistant-only skills off the page', () => {
    render(<App />);
    expect(document.body).not.toHaveTextContent('Scrum');
    expect(document.body).not.toHaveTextContent('REST APIs');
    expect(document.querySelector('.skill-rows')).not.toHaveTextContent('NgRx');
    expect(content.skills.map((s) => s.id)).not.toContain('engineering-delivery');
  });

  it('keeps every role closed and labels the current one freelance', () => {
    render(<App />);
    const [current] = content.experience;
    expect(document.querySelectorAll('.rows details[open]')).toHaveLength(0);
    expect(document.getElementById(`experience.${current.id}`)!.querySelector('.role-head')).toHaveTextContent(
      `${current.role} · freelance`,
    );
    expect(document.getElementById('experience.codacious')!.querySelector('.role-head')).not.toHaveTextContent('employer');
  });

  it('shows no row for an area whose skills are all for the assistant', () => {
    render(<App />);
    expect(document.querySelector('.skill-rows')).not.toHaveTextContent('Engineering');
    expect(document.body).not.toHaveTextContent('monorepos');
  });

  it('lists the spoken languages', () => {
    render(<App />);
    expect(document.getElementById('identity.spoken-languages')).toHaveTextContent(content.identity.spoken_languages.join(' · '));
  });

  it('puts the years first on a degree row', () => {
    render(<App />);
    const degree = content.education[0];
    expect(document.getElementById(`education.${degree.id}`)!.firstElementChild).toHaveTextContent(degree.period);
  });

  it('keeps assistant-only content and the phone number off the page', () => {
    const { container } = render(<App />);
    expect(container).not.toHaveTextContent('vinyl');
    expect(container).not.toHaveTextContent('Rosalía');
    expect(container).not.toHaveTextContent('Selected work');
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
  });

  it('keeps "full-stack" in the eyebrow on one line', () => {
    render(<App />);
    expect(screen.getByText('full-stack')).toHaveClass('no-break');
  });

  it('offers the CV PDF as a download and keeps the Ask button', () => {
    render(<App />);
    expect(screen.getByRole('button', { name: 'Ask about me' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download CV' })).toHaveAttribute('href', '/jens-cocquyt-cv.pdf');
    expect(screen.getByRole('link', { name: 'Download CV' })).toHaveAttribute('download');
  });

  it('links both "Email me" links to email, and opens LinkedIn and GitHub in a new tab', () => {
    render(<App />);
    const email = screen.getAllByRole('link', { name: content.contact.call_to_action });
    expect(email).toHaveLength(2);
    for (const link of email) expect(link).toHaveAttribute('href', `mailto:${content.contact.email}`);
    expect(screen.getByRole('link', { name: /^LinkedIn/ }).getAttribute('href')).toMatch(/^https:\/\/www\.linkedin\.com\//);
    expect(screen.getByRole('link', { name: /^GitHub/ }).getAttribute('href')).toMatch(/^https:\/\/github\.com\//);
    for (const name of ['LinkedIn (opens in a new tab)', 'GitHub (opens in a new tab)']) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('target', '_blank');
      expect(screen.getByRole('link', { name })).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });
});

describe('App with the chat off', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('shows the CV without the Ask button or the bot check', () => {
    vi.stubEnv('VITE_CHAT_ENABLED', 'false');
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: content.identity.name })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask about me' })).not.toBeInTheDocument();
    expect(document.getElementById('turnstile-box')).toBeNull();
  });

  it('stays on for any value but "false"', () => {
    vi.stubEnv('VITE_CHAT_ENABLED', 'true');
    render(<App />);
    expect(screen.getByRole('button', { name: 'Ask about me' })).toBeInTheDocument();
  });
});
