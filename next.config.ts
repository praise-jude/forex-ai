import type { NextConfig } from "next";

// The microphone stays allowed for this site itself: the JUDE voice assistant uses it.
// The CSP deliberately leaves scripts and styles alone, so it can't break the app.
const SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self)" },
  { key: "Content-Security-Policy", value: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  // Drops the X-Powered-By response header on every request -- free, no functional effect.
  poweredByHeader: false,
  // Strips console.log/warn/debug/info from production client bundles (console.error is
  // kept, so a genuine runtime error is still visible) -- pure size/noise reduction, no
  // behavior change, since these were only ever printing to a browser console.
  compiler: {
    removeConsole: { exclude: ["error"] },
  },
};

export default nextConfig;
