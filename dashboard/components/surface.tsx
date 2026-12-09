import Image from "next/image";
import { Film } from "lucide-react";
import type { ReactNode } from "react";

export function Empty({ children }: {children: ReactNode}) {
  return <div className="empty-state"><Film size={21}/><p>{children}</p></div>;
}
export function Still({ src, alt, className = "", eager = false }: { src: string; alt: string; className?: string; eager?: boolean }) {
  return <Image className={className} unoptimized src={src} alt={alt} width={1280} height={720} loading={eager ? "eager" : "lazy"} />;
}
