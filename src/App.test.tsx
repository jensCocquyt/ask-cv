import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { compileContent } from '../api/src/chat/content';
import { App } from './App';
import { content } from './content';

describe('App', () => {
  it('shows the name and intro from content.yaml', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: content.identity.name })).toBeInTheDocument();
    expect(screen.getByText(content.identity.intro)).toBeInTheDocument();
  });

  it('lists every role, skill area and degree', () => {
    render(<App />);
    const experience = screen.getByRole('heading', { name: 'Experience' }).closest('section')!;
    expect(experience.querySelectorAll('details')).toHaveLength(content.experience.length);
    expect(screen.getByText('Professional Bachelor in Informatics')).toBeInTheDocument();
    const skills = screen.getByRole('heading', { name: 'Skills' }).closest('section')!;
    expect(skills.querySelectorAll('.skill-row')).toHaveLength(new Set(content.skills.map((s) => s.area)).size);
  });

  it('keeps assistant-only content and the phone number off the page', () => {
    const { container } = render(<App />);
    expect(container).not.toHaveTextContent('vinyl');
    expect(container).not.toHaveTextContent('Rosalía');
    expect(container).not.toHaveTextContent('Selected work');
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
  });

  it('links Contact to the footer and the footer to email, LinkedIn and GitHub', () => {
    render(<App />);
    expect(screen.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '#contact');
    expect(document.getElementById('contact')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: content.contact.call_to_action })).toHaveAttribute('href', `mailto:${content.contact.email}`);
    expect(screen.getByRole('link', { name: 'LinkedIn' }).getAttribute('href')).toMatch(/^https:\/\/www\.linkedin\.com\//);
    expect(screen.getByRole('link', { name: 'GitHub' }).getAttribute('href')).toMatch(/^https:\/\/github\.com\//);
  });

  it('tags CV text only with passage ids the assistant can cite', () => {
    const { container } = render(<App />);
    const cited = new Set(compileContent(readFileSync('docs/content.yaml', 'utf8')).passages.map((p) => p.id));
    const tagged = [...container.querySelectorAll('[data-passage]')].map((el) => el.getAttribute('data-passage'));
    expect(tagged.length).toBeGreaterThan(0);
    expect(tagged.filter((id) => !cited.has(id!))).toEqual([]);
  });
});
