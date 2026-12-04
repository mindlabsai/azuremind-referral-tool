import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@react-pdf/renderer"],
  // unpdf is the serverless PDF text path for intake (no DOMMatrix / canvas).
  serverExternalPackages: ["unpdf", "pdfjs-dist", "mammoth"],
  // Collateral PDFs are posted as base64. A 10MB scan is ~13.5MB encoded,
  // and the default 10MB proxy buffer truncates the JSON (generation 500).
  experimental: {
    proxyClientMaxBodySize: "48mb",
  },
};

export default nextConfig;
