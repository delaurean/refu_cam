import type { Metadata } from "next";
import { AdminPage } from "@/components/ClientPages";

export const metadata: Metadata = { title: "refu_cam · admin" };

export default function Page() {
  return <AdminPage />;
}
