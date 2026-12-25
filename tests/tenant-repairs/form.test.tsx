// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asPhoto } from '@/app/(tenant)/repairs/new/Photos';
import { ReportForm } from '@/app/(tenant)/repairs/new/ReportForm';
import { MAX_FILE_BYTES } from '@/lib/storage/types';

const manager = { name: 'Jordan Mills', email: 'jordan@example.test', phone: null };
const words = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'What happened?' });
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });
const answers = (form: HTMLFormElement) => Object.fromEntries(new FormData(form));

beforeEach(() => {
  let photo = 0;
  URL.createObjectURL = vi.fn(() => `blob:photo-${++photo}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('the form for a repair', () => {
  it('is sent whole by the browser, with the usual answers in it', () => {
    render(<ReportForm manager={manager} />);
    const form = words().form!;
    expect(form.method).toBe('post');
    expect(form.getAttribute('action')).toBe('/repairs/submit');
    expect(form.enctype).toBe('multipart/form-data');
    expect(form.noValidate).toBe(true);
    // What it is has to be chosen. The rest is what most people mean.
    expect(answers(form)).toMatchObject({ entry: 'key', urgency: 'NORMAL', description: '' });
    expect(answers(form)).not.toHaveProperty('category');
    expect(answers(form)).not.toHaveProperty('where');
    fireEvent.click(radio('Heat'));
    fireEvent.click(radio('Kitchen'));
    fireEvent.click(radio('No rush'));
    fireEvent.click(screen.getByRole('switch', { name: 'Come in if I’m out' }));
    fireEvent.change(words(), { target: { value: 'The heater stays cold.' } });
    expect(answers(form)).toMatchObject({
      category: 'Heat',
      where: 'Kitchen',
      urgency: 'LOW',
      entry: 'home',
      description: 'The heater stays cold.',
    });
  });

  it('says everything that is missing, and starts with the first of it', () => {
    render(<ReportForm manager={manager} />);
    const form = words().form!;
    fireEvent.change(words(), { target: { value: '   ' } });
    expect(fireEvent.submit(form)).toBe(false);
    expect(screen.getAllByRole('alert').map((one) => one.textContent)).toEqual([
      'Choose what it is.',
      'Describe what happened.',
    ]);
    expect(document.activeElement).toBe(radio('Water'));
    fireEvent.click(radio('Power'));
    expect(screen.getByRole('alert').textContent).toBe('Describe what happened.');
    expect(fireEvent.submit(form)).toBe(false);
    expect(document.activeElement).toBe(words());
    expect(words().getAttribute('aria-invalid')).toBe('true');
    expect(radio('Power').checked).toBe(true);
    fireEvent.change(words(), { target: { value: 'Bathroom fan rattles.' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(words().getAttribute('aria-invalid')).toBe('false');
  });

  it('is sent once, and can be sent again after coming back to it', () => {
    render(<ReportForm manager={manager} />);
    const form = words().form!;
    fireEvent.click(radio('Water'));
    fireEvent.change(words(), { target: { value: 'Kitchen sink leaks' } });
    expect(fireEvent.submit(form)).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Sending…' }).disabled).toBe(true);
    expect(form.getAttribute('aria-busy')).toBe('true');
    expect(fireEvent.submit(form)).toBe(false);
    fireEvent(
      window,
      Object.assign(new Event('pageshow'), { persisted: true }) as PageTransitionEvent,
    );
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false);
    expect(fireEvent.submit(form)).toBe(true);
  });

  it('lets a room be taken back', async () => {
    render(<ReportForm manager={manager} />);
    await userEvent.click(radio('Bathroom'));
    expect(radio('Bathroom').checked).toBe(true);
    await userEvent.click(radio('Bathroom'));
    expect(radio('Bathroom').checked).toBe(false);
    expect(answers(words().form!)).not.toHaveProperty('where');
  });

  it('asks for a call as well when it cannot wait', () => {
    const { rerender } = render(<ReportForm manager={{ ...manager, phone: '(512) 555-0100' }} />);
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(radio('Now'));
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Call Jordan Mills too: (512) 555-0100');
    expect(within(status).getByRole('link').getAttribute('href')).toBe('tel:5125550100');
    rerender(<ReportForm manager={manager} />);
    expect(screen.getByRole('status').textContent).toBe('Call your property manager too.');
    fireEvent.click(radio('Today'));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('photos of a repair', () => {
  const file = (name: string, type = 'image/jpeg', size?: number) => {
    const made = new File(['x'], name, { type });
    if (size) Object.defineProperty(made, 'size', { value: size });
    return made;
  };
  const choose = (...files: File[]) =>
    fireEvent.change(screen.getByLabelText('Choose photos'), { target: { files } });
  const added = () => screen.queryAllByRole('button', { name: /^Remove / });

  it('stop at five, and say how many were left out', async () => {
    render(<ReportForm manager={manager} />);
    choose(...Array.from({ length: 6 }, (_, index) => file(`photo-${index}.jpg`)));
    expect(added()).toHaveLength(5);
    expect(screen.getByRole('alert').textContent).toBe('Up to 5 photos. 1 not added.');
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo-2.jpg' }));
    expect(added()).toHaveLength(4);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    const more = screen.getByRole('button', { name: 'Add more' });
    await waitFor(() => expect(document.activeElement).toBe(more));
  });

  it('are refused here when the server would refuse them', () => {
    render(<ReportForm manager={manager} />);
    choose(
      file('notes.txt', 'text/plain'),
      file('huge.jpg', 'image/jpeg', MAX_FILE_BYTES + 1),
      file('sink.png', 'image/png'),
    );
    expect(screen.getByRole('alert').textContent).toBe(
      'notes.txt isn’t a JPG, PNG or HEIC photo.\nhuge.jpg is larger than 25 MB.',
    );
    expect(added().map((one) => one.getAttribute('aria-label'))).toEqual(['Remove sink.png']);
    expect(screen.getByLabelText('Choose photos').getAttribute('accept')).toContain('.heic');
  });

  it('from an iPhone get their type when the browser does not know it', () => {
    const given = file('IMG_0042.HEIC', '');
    const sent = asPhoto(given) as File;
    expect(sent.name).toBe('IMG_0042.HEIC');
    expect(sent.type).toBe('image/heic');
    const known = file('sink.png', 'image/png');
    expect(asPhoto(known)).toBe(known);
    expect(asPhoto(file('lease.pdf', 'application/pdf'))).toContain('isn’t a JPG, PNG or HEIC');
  });
});
