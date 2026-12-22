import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Road } from '@/components/lease-builder/Road';
import { STEP_LOOKS } from '@/components/lease-builder/step-looks';
import { STEP, STEP_COUNT, WIZARD_STEPS } from '@/lib/lease-create/types';

const road = (step: number, done: number[]) =>
  renderToStaticMarkup(
    <Road step={step} done={WIZARD_STEPS.map((_, index) => done.includes(index))} />,
  );
const states = (html: string) =>
  [...html.matchAll(/<i data-hue="(\w+)"(?: data-state="(\w+)")?>/g)].map(([, , state]) => state);

it('gives every step its own colour', () => {
  expect(STEP_LOOKS).toHaveLength(STEP_COUNT);
  expect(new Set(STEP_LOOKS.map(({ hue }) => hue)).size).toBe(STEP_COUNT);
});

it('fills the steps that are finished and rides to the one that is open', () => {
  const html = road(STEP.people, [STEP.term, STEP.people, STEP.agreement]);
  // Rent still has something to finish; People is where the rocket is.
  expect(states(html)).toEqual(['done', undefined, 'here', undefined, 'done', undefined]);
  expect(html).toContain(`left:${(2.5 / 6) * 100}%`);
  expect(html).not.toContain('data-ready');
});

it('ends the road with the rocket ready to go', () => {
  const html = road(STEP.review, [0, 1, 2, 3, 4]);
  expect(states(html)).toEqual(Array(STEP_COUNT).fill('done'));
  expect(html).toContain('left:100%');
  expect(html).toContain('data-ready="true"');
});
