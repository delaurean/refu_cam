import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // permite probar el servidor de desarrollo desde el móvil en la red local
  allowedDevOrigins: ["192.168.*.*", "172.*.*.*", "10.*.*.*", "*.local"],
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
