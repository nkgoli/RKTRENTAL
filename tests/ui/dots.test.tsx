// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Dots } from '@/components/ui/Dots';

afterEach(cleanup);

const facts = (container: HTMLElement) =>
  [...container.querySelectorAll('.dots > span > span, [class*="dots"] > span > span')].map(
    (fact) => fact.textContent,
  );

describe('facts with dots between them', () => {
  it('reads as one line and keeps every fact whole', () => {
    const { container } = render(<Dots items={['Maple Court', 'Unit 4B', '$1,850']} />);
    expect(container.textContent).toBe('Maple Court · Unit 4B · $1,850');
    expect(facts(container)).toEqual(['Maple Court', '· Unit 4B', '· $1,850']);
  });

  it('takes a finished line apart', () => {
    const { container } = render(<Dots items="Maple Court · Unit 4B" />);
    expect(container.textContent).toBe('Maple Court · Unit 4B');
    expect(facts(container)).toHaveLength(2);
  });

  it('leaves out what is missing', () => {
    const { container } = render(<Dots items={[null, 'Unit 4B', false, '', '$1,850']} />);
    expect(container.textContent).toBe('Unit 4B · $1,850');
  });

  it('takes links beside words', () => {
    const { container } = render(
      <Dots
        items={[
          <a key="unit" href="/unit">
            Unit 4B
          </a>,
          'vacant',
        ]}
      />,
    );
    expect(container.textContent).toBe('Unit 4B · vacant');
    expect(container.querySelector('a')?.textContent).toBe('Unit 4B');
  });

  it('is plain text for a single fact, and nothing for none', () => {
    expect(render(<Dots items={['Unit 4B', null]} />).container.innerHTML).toBe('Unit 4B');
    cleanup();
    expect(render(<Dots items={[null]} />).container.innerHTML).toBe('');
  });
});
