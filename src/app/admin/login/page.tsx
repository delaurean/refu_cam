import type { Metadata } from "next";
import { LoginPage } from "@/components/ClientPages";

export const metadata: Metadata = { title: "refu_cam · entrar" };

export default function Page() {
  return <LoginPage />;
}
