import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
];

/** Hostnames from ALLOWED_ORIGINS (e.g. the laptop's IP or a tunnel), so phones can use `next dev`. */
const devHosts = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((o) => {
    try {
      return new URL(o.trim()).hostname;
    } catch {
      return '';
    }
  })
  .filter(Boolean);

const nextConfig: NextConfig = {
  // Development only: Next blocks its dev assets for any host but localhost unless listed.
  allowedDevOrigins: devHosts,
  // Produces a small self-contained server for the Cloud Run container image.
  output: 'standalone',
  poweredByHeader: false,
  serverExternalPackages: ['mongoose', 'mailparser', '@google-cloud/storage'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
