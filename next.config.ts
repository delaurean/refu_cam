import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // no anunciar que la web usa Next.js
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: [
          // el navegador no adivina tipos de archivo (evita que un archivo se ejecute como script)
          { key: "X-Content-Type-Options", value: "nosniff" },
          // a otras webs solo les llega el dominio, nunca la ruta completa
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ] },
      {
        // el panel no se puede meter en un marco de otra web (clickjacking)
        source: "/admin",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
      {
        // el panel no se puede meter en un marco de otra web (clickjacking)
        source: "/admin/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
  // permite probar el servidor de desarrollo desde el móvil en la red local
  allowedDevOrigins: ["192.168.*.*", "172.*.*.*", "10.*.*.*", "*.local"],
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
