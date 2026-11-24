import { StrictMode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SendQuestion } from './SendQuestion';

describe('SendQuestion', () => {
  it('takes no focus on mount, and gives it back to the opener on cancel', () => {
    render(
      <StrictMode>
        <SendQuestion label="Send Jens this question" question="Q?" />
      </StrictMode>,
    );
    const opener = screen.getByRole('button', { name: 'Send Jens this question' });
    expect(opener).not.toHaveFocus();

    fireEvent.click(opener);
    expect(screen.getByLabelText('Your question')).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Send Jens this question' })).toHaveFocus();
  });

  it('blocks a blank question', () => {
    render(<SendQuestion label="Send Jens this question" question="Q?" />);
    fireEvent.click(screen.getByRole('button', { name: 'Send Jens this question' }));
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Send to Jens' })).toBeDisabled();
  });
});
