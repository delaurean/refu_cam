"use client";
// Las pantallas dependen del navegador (cámara, canvas, localStorage, URL): solo en el cliente.
import dynamic from "next/dynamic";

export const GuestPage = dynamic(() => import("./GuestApp"), { ssr: false });
export const AdminPage = dynamic(() => import("./AdminApp"), { ssr: false });
export const PlayerPage = dynamic(() => import("./PlayerApp"), { ssr: false });
export const AlbumPage = dynamic(() => import("./AlbumApp"), { ssr: false });
export const LoginPage = dynamic(() => import("./LoginApp"), { ssr: false });
export const FilterTestPage = dynamic(() => import("./FilterTest"), { ssr: false });
