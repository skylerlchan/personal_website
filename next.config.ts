import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The styles travel inside the page: no second trip before the first paint.
  experimental: { inlineCss: true },
  // Any private address, so the phone still works after the Wi-Fi hands the Mac a new one.
  allowedDevOrigins: ["10.*.*.*", "100.*.*.*", "172.*.*.*", "192.168.*.*", "*.ts.net", "*.local"],
  // The round "N" badge sits on top of the page's own buttons on a phone.
  devIndicators: false,
  turbopack: {
    root: ".",
  },
  // Old profile files with a job title, company name and graduation year that are no longer true. Crawlers still ask for them.
  redirects: async () =>
    ["/ai-context.json", "/llm-bio.md", "/api/llm-context", "/data/:file(education|interests-philosophy|projects-detailed|skills-taxonomy|work-experience).json"].map((source) => ({
      source,
      destination: "/llms.txt",
      permanent: false,
    })),
  // The scene's own bundle has a new name whenever it changes (scripts/dot.mjs), so nobody needs to ask for it twice.
  headers: async () => [{ source: "/dot/:file*.js", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }],
  images: {
    formats: ["image/webp", "image/avif"],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
  },
};

export default nextConfig;
