import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App', () => {
  it('shows the name as the page title', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'Jens Cocquyt' })).toBeInTheDocument();
  });
});
