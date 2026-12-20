import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== 'production';

// Qué puede cargar la página: todo sale del propio dominio (las fuentes las
// empaqueta next/font). Next.js necesita scripts y estilos en línea; en
// desarrollo además 'unsafe-eval' para la recarga en caliente. El worker que
// pasa las fotos HEIC a JPEG viene empaquetado con la app y arranca desde un
// blob: (por eso worker-src blob:).
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  // Nadie puede meter la app dentro de otra página (clickjacking)
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Siempre por HTTPS
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  // camera=(self): la cámara para tickets se abre dentro de la app (CameraCapture)
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(self), payment=(), usb=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

// Versión publicada (el commit en Vercel): la app que quedó abierta la compara
// con la del servidor para avisar que hay una nueva
const appVersion = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || 'dev';

const nextConfig: NextConfig = {
  // Optimizaciones de rendimiento
  compress: true,
  poweredByHeader: false,

  env: {
    NEXT_PUBLIC_APP_VERSION: appVersion,
  },

  // Optimizar imports de paquetes grandes
  experimental: {
    optimizePackageImports: ['lucide-react', 'date-fns'],
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      // Los datos de las APIs son personales: nunca se guardan en cachés intermedias
      {
        source: '/api/:path*',
        headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
      },
      // Headers de cache para assets estáticos
      {
        source: '/:all*(svg|jpg|png|webp|ico)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=0, must-revalidate',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
