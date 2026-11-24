import { describe, expect, it } from 'vitest';
import { years } from './Cv';

describe('years', () => {
  it('keeps only the years of a period', () => {
    expect(years('February 2024 – now')).toBe('2024 – now');
    expect(years('2010 – 2013')).toBe('2010 – 2013');
    expect(years('April 2018 – October 2018')).toBe('2018');
  });
});
