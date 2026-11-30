import type { Metadata } from "next";
import { AlbumPage } from "@/components/ClientPages";

export const metadata: Metadata = { title: "refu_cam · álbum" };

export default function Page() {
  return <AlbumPage />;
}
