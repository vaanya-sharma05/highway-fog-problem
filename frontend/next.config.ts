import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: false, // Prevents double Leaflet container init in dev
};

export default nextConfig;
