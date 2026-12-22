import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@/styles/globals.css';
import '@/styles/accessibility.css';
import '@/styles/redisgn.css';
import '@/styles/hero-density.css';
import '@/styles/color.css';

export const metadata: Metadata = {
  title: 'RocketRental',
  description: 'Rental property management for managers and tenants',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
