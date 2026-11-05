/** @type {import('next').NextConfig} */
const isDev = process.env.NODE_ENV === "development";

const CONTENT_SECURITY_POLICIES = `connect-src 'self'; media-src 'self'; frame-ancestors 'self' https://app.frontapp.com ${
  isDev ? "http://localhost:3000 http://localhost:3011 http://localhost:3012 chrome-extension://okjldflokifdjecnhbmkdanjjbnmlihg http://localhost:16011" : "https://uday.prossimatech.com https://uday.prossimatech.com https://uday.prossimatech.com https://uday.prossimatech.com https://uday.prossimatech.com https://*.uday.prossimatech.com chrome-extension://okjldflokifdjecnhbmkdanjjbnmlihg chrome-extension://fnkfcndbgingjcbdhaofkcnhcjpljhdn"
} moz-extension:;`;

const nextConfig = {
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Access-Control-Allow-Origin",
            value: isDev ? "http://localhost:3000" : "https://uday.prossimatech.com",
          },
          {
            key: "Content-Security-Policy",
            value: CONTENT_SECURITY_POLICIES,
          },
        ],
      },
      // Allow CORS for static files.
      {
        source: "/_next/static/:path*",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
    ];
  },
};

export default nextConfig;
