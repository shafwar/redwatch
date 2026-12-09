"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const routes = [
  { href: "/", text: "Overview" },
  { href: "/experiments", text: "Experiments" },
  { href: "/evaluation", text: "Evaluation" },
  { href: "/methodology", text: "Methodology" },
];

export function Navigation() {
  const pathname = usePathname();
  return (
    <header className="masthead">
      <div className="masthead-inner">
        <Link href="/" className="brand" aria-label="RedWatch overview">
          <svg className="brand-mark" width="23" height="22" viewBox="0 0 23 22" fill="none" aria-hidden="true">
            <path d="M2 5h19M2 11h19M2 17h19" stroke="currentColor" strokeWidth="1.6" />
            <path d="M8 2 15 20" stroke="var(--foreground)" strokeWidth="1.6" />
          </svg>
          <span>RedWatch</span>
        </Link>
        <nav aria-label="Main navigation">
          {routes.map(({ href, text }) => {
            const selected = pathname === href || (href !== "/" && pathname.startsWith(href + "/"));
            return <Link key={href} href={href} className="nav-link" aria-current={selected ? "page" : undefined}>{text}</Link>;
          })}
        </nav>
        <span className="masthead-label">Spatial / Temporal</span>
      </div>
    </header>
  );
}
