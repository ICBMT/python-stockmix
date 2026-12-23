import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import Shell from "@/components/shell";
import { isAuthed } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  if (!(await isAuthed())) redirect("/login");
  return <Shell>{children}</Shell>;
}
