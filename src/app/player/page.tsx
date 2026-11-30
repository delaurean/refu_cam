import type { Metadata } from "next";
import { PlayerPage } from "@/components/ClientPages";

export const metadata: Metadata = { title: "refu_cam · player" };

export default function Page() {
  return <PlayerPage />;
}
