import { GuestPage } from "@/components/ClientPages";

// refu-cam.vercel.app/<nombre-del-evento> → la cámara de ese evento.
// La página lee el nombre de la dirección en el navegador; las rutas fijas (admin, player, album…) van antes.
export default function Page() {
  return <GuestPage />;
}
