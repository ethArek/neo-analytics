import {
  countInclusiveDays,
  formatDate,
  normalizeIsoDate,
  parseDate,
  validateOptionalDateRange,
  yesterdayInTimeZone,
} from './date-utils';

describe('date-utils', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('formats dates in the selected timezone', () => {
    const input = new Date('2024-05-01T23:30:00.000Z');

    expect(formatDate(input, 'UTC')).toBe('2024-05-01');
    expect(formatDate(input, 'Asia/Tokyo')).toBe('2024-05-02');
  });

  it('falls back to empty date parts when formatter parts are missing', () => {
    const fakeParts: Intl.DateTimeFormatPart[] = [
      {
        type: 'year',
        value: '2024',
      },
    ];
    const partsSpy = jest
      .spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
      .mockReturnValue(fakeParts);

    expect(formatDate(new Date('2024-05-01T00:00:00.000Z'), 'UTC')).toBe('2024--');
    expect(partsSpy).toHaveBeenCalled();
  });

  it('parses YYYY-MM-DD into a UTC date', () => {
    const parsed = parseDate('2024-05-09');

    expect(parsed.toISOString()).toBe('2024-05-09T00:00:00.000Z');
  });

  it('rejects invalid YYYY-MM-DD values', () => {
    expect(() => parseDate('2024-02-30')).toThrow(
      'Invalid date "2024-02-30". Expected YYYY-MM-DD.',
    );
    expect(() => parseDate('2024/05/09')).toThrow(
      'Invalid date "2024/05/09". Expected YYYY-MM-DD.',
    );
  });

  it('normalizes ISO dates and rejects invalid dates', () => {
    expect(normalizeIsoDate(' 2026-03-07 ')).toBe('2026-03-07');
    expect(normalizeIsoDate('2026-02-30')).toBeNull();
    expect(normalizeIsoDate('03-07-2026')).toBeNull();
  });

  it('counts inclusive day coverage', () => {
    expect(countInclusiveDays('2026-03-07', '2026-03-10')).toBe(4);
    expect(countInclusiveDays('2026-03-10', '2026-03-07')).toBe(0);
  });

  it('rejects date ranges where from is after to', () => {
    expect(() => validateOptionalDateRange('2024-05-10', '2024-05-09')).toThrow(
      'The "from" date must be on or before the "to" date.',
    );
  });

  it('returns yesterday for a timezone using deterministic system time', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2024-05-11T08:00:00.000Z'));

    expect(yesterdayInTimeZone('UTC')).toBe('2024-05-10');
  });
});
