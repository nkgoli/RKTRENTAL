import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ company: vi.fn(), own: vi.fn(), form: vi.fn() }));
vi.mock('@/lib/auth/access', () => ({
  requireManagerRole: async () => ({ organizationId: 'org', subjectId: 'jordan', name: 'Jordan' }),
}));
vi.mock('@/lib/auth/own-details', () => ({ ownDetails: mocks.own }));
vi.mock('@/lib/company/load', () => ({ loadCompany: mocks.company }));
vi.mock('@/components/company/CompanyForm', () => ({
  CompanyForm: (props: object) => {
    mocks.form(props);
    return null;
  },
}));
import { AuthCard } from '@/app/(auth)/AuthCard';
import CompanyPage from '@/app/(manager)/company/page';
import { Brand, Mark } from '@/components/company/Logo';
import { Frame } from '@/components/rent/Frame';
import { company } from '../support/company';

const wide = { href: '/logo/one.png?v=1', width: 600, height: 100 };
const sign = { ...wide, width: 240, height: 240 };
const html = (view: React.ReactElement) => renderToStaticMarkup(view);
const words = (view: React.ReactElement) => html(view).replace(/<[^>]+>/g, '');

describe('whose page it is', () => {
  it('is said by a logo, by a sign with the name beside it, or by the name', () => {
    const of = (logo: typeof wide | null) =>
      html(<Mark company={{ name: 'Harbor Homes', logo }} />);
    expect(of(wide)).toContain(
      '<img src="/logo/one.png?v=1" alt="Harbor Homes" width="200" height="33"/>',
    );
    expect(of(wide)).not.toContain('Harbor Homes</');
    expect(of(sign)).toContain('<img src="/logo/one.png?v=1" alt="" width="40" height="40"/>');
    expect(of(sign)).toContain('<span>Harbor Homes</span>');
    expect(of(null)).toBe('Harbor Homes');
  });

  it('is the app’s until the company has said more than its name', () => {
    const brand = (one?: Parameters<typeof Brand>[0]['company']) =>
      words(<Brand company={one}>RocketRental</Brand>);
    expect(brand()).toBe('RocketRental');
    expect(brand(null)).toBe('RocketRental');
    expect(brand(company())).toBe('RocketRental');
    expect(brand(company('Harbor Homes', { phone: '(512) 555-0188' }))).toBe('Harbor Homes');
    expect(words(<AuthCard title="Sign in">…</AuthCard>)).toBe('RocketRentalSign in…');
    expect(
      words(
        <AuthCard title="Welcome" company={company('Harbor Homes', { logo: sign })}>
          …
        </AuthCard>,
      ),
    ).toBe('Harbor HomesWelcome…');
  });

  it('is the landlord’s around the homes they offer', () => {
    const page = html(
      <Frame landlord={{ name: 'Harbor Homes', slug: 'harbor-homes', logo: wide }}>A home</Frame>,
    );
    expect(page).toMatch(/<a href="\/rent\/harbor-homes"><span[^>]*><img [^>]*alt="Harbor Homes"/);
  });
});

describe('the Company page', () => {
  const open = async () => {
    renderToStaticMarkup(await CompanyPage());
    return mocks.form.mock.lastCall![0];
  };

  it('has no name for whoever does business in their own', async () => {
    const jordan = company('Jordan Mills', { phone: '(512) 555-0188' });
    mocks.company.mockResolvedValue(jordan);
    mocks.own.mockResolvedValue({ name: 'Jordan Mills', phone: '', company: '', isCalled: true });
    expect(await open()).toEqual({ company: { ...jordan, name: '' }, ownName: 'Jordan Mills' });
    mocks.company.mockResolvedValue(company());
    mocks.own.mockResolvedValue({
      ...{ name: 'Jordan Mills', phone: '', company: 'Harbor Homes', isCalled: false },
    });
    expect(await open()).toEqual({ company: company(), ownName: 'Jordan Mills' });
    expect(mocks.company).toHaveBeenLastCalledWith('org');
  });
});
