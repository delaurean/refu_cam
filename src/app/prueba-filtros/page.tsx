import { notFound } from "next/navigation";
import { FilterTestPage } from "@/components/ClientPages";

// Solo en desarrollo: pasa una imagen por todos los filtros para ajustarlos sin cámara.
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <FilterTestPage />;
}
