import type { NextConfig } from 'next';

/** `within` says which pages can show this one inside of them. */
export function contentSecurityPolicy(
  nodeEnv = process.env.NODE_ENV,
  within: "'none'" | "'self'" = "'none'",
): string {
  const developmentEval = nodeEnv === 'development' ? " 'unsafe-eval'" : '';
  return `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors ${within}; form-action 'self'; script-src 'self' 'unsafe-inline'${developmentEval}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'`;
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // `next dev` works under the name localhost only otherwise. The browser tests use the number.
  allowedDevOrigins: ['127.0.0.1'],
  // `next dev` puts instructions for AI tools into the project otherwise.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // What passes the proxy is cut off after 10 MB otherwise, in the middle of a file. The most that
    // anybody can send at once is a repair with five photos of 25 MB.
    proxyClientMaxBodySize: '130mb',
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy(),
          },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      // A lease that was uploaded is shown on its own page.
      {
        source: '/api/files/:id/preview',
        headers: [
          { key: 'Content-Security-Policy', value: contentSecurityPolicy(undefined, "'self'") },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
    ];
  },
};

export default nextConfig;
