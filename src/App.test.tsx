import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { content } from './content';

describe('App', () => {
  it('shows the name and intro from content.json', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: content.identity.name })).toBeInTheDocument();
    expect(screen.getByText(content.identity.intro)).toBeInTheDocument();
  });

  it('lists every role, skill area and degree', () => {
    render(<App />);
    const experience = screen.getByRole('heading', { name: 'Experience' }).closest('section')!;
    expect(experience.querySelectorAll('details')).toHaveLength(content.experience.length);
    expect(screen.getByText('Professional Bachelor Informatics')).toBeInTheDocument();
    const skills = screen.getByRole('heading', { name: 'Skills' }).closest('section')!;
    expect(skills.querySelectorAll('.skill-row')).toHaveLength(new Set(content.skills.map((s) => s.area)).size);
  });

  it('puts skills first and shows what was built on each role line', () => {
    render(<App />);
    const titles = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(titles).toEqual(['Skills', 'Experience', 'Education']);
    const orise = content.experience[0];
    expect(document.getElementById(`experience.${orise.id}`)!.querySelector('summary')).toHaveTextContent(orise.built!);
    // No `built`: the first responsibility is on the line, and the whole list stays one passage in the opened row.
    const codacious = content.experience.find((role) => !role.built)!;
    const row = document.getElementById(`experience.${codacious.id}`)!;
    expect(row.querySelector('summary')).toHaveTextContent(codacious.responsibilities![0]);
    expect(row.querySelector('summary [data-passage]')).toBeNull();
    const cited = row.querySelectorAll(`[data-passage="experience.${codacious.id}.responsibilities"]`);
    expect(cited).toHaveLength(1);
    expect(cited[0].querySelectorAll('li')).toHaveLength(codacious.responsibilities!.length);
  });

  it('highlights "now" on the current role only', () => {
    render(<App />);
    const marks = document.querySelectorAll('.mark');
    expect(marks).toHaveLength(content.experience.filter((role) => role.period.endsWith('now')).length);
    expect(document.getElementById(`experience.${content.experience[0].id}`)!.querySelector('.date .mark')).toHaveTextContent('now');
  });

  it('marks a client only under the employer it was reached through', () => {
    render(<App />);
    const marked = content.experience.filter((role) => document.getElementById(`experience.${role.id}`)!.classList.contains('client'));
    expect(marked.map((role) => role.relation)).toEqual(marked.map(() => 'via Codacious'));
    expect(marked.length).toBe(content.experience.filter((role) => role.relation === 'via Codacious').length);
    expect(document.getElementById('experience.codacious')).not.toHaveClass('client');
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

  it('offers the CV PDF as a download and keeps the Ask button', () => {
    render(<App />);
    expect(screen.getByRole('button', { name: 'Ask about Jens' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download CV' })).toHaveAttribute('href', '/jens-cocquyt-cv.pdf');
    expect(screen.getByRole('link', { name: 'Download CV' })).toHaveAttribute('download');
  });

  it('links Contact to the footer and the footer to email, LinkedIn and GitHub', () => {
    render(<App />);
    expect(screen.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '#contact');
    expect(document.getElementById('contact')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: content.contact.call_to_action })).toHaveAttribute('href', `mailto:${content.contact.email}`);
    expect(screen.getByRole('link', { name: 'LinkedIn' }).getAttribute('href')).toMatch(/^https:\/\/www\.linkedin\.com\//);
    expect(screen.getByRole('link', { name: 'GitHub' }).getAttribute('href')).toMatch(/^https:\/\/github\.com\//);
  });
});
