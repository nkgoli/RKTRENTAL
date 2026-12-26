import path from 'node:path';
import type { NextConfig } from 'next';

export function contentSecurityPolicy(nodeEnv = process.env.NODE_ENV): string {
  const developmentEval = nodeEnv === 'development' ? " 'unsafe-eval'" : '';
  return `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-inline'${developmentEval}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'`;
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  experimental: {
    // What passes the middleware is cut off after 10 MB otherwise, in the middle of a file. The most
    // that anybody can send at once is a repair with five photos of 25 MB.
    middlewareClientMaxBodySize: '130mb',
  },
  webpack(config, { dir, isServer }) {
    if (!isServer)
      config.module.rules.push(
        {
          test: /[\\/]next[\\/]dist[\\/]compiled[\\/]react-dom[\\/]cjs[\\/]react-dom-client\.production\.js$/,
          loader: path.join(dir, 'scripts/react-streaming-fix.mjs'),
        },
        {
          test: /[\\/]next[\\/]dist[\\/]client[\\/]components[\\/](layout-router|router-reducer[\\/]reducers[\\/](server-patch|navigate)-reducer)\.js$/,
          loader: path.join(dir, 'scripts/next-router-fix.mjs'),
        },
      );
    return config;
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
    ];
  },
};

export default nextConfig;
