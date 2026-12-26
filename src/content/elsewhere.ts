import { SITE_CONFIG } from "@/lib/constants";

/** Where else to find him. In a file of its own: the front page needs these at once, and the rest of resume.ts only when somebody asks for more. */
export const ELSEWHERE = [
  { label: "Email", href: `mailto:${SITE_CONFIG.email}` },
  { label: "Book a call", href: "https://cal.com/skyler" },
  { label: "GitHub", href: "https://github.com/skylerlchan" },
  { label: "LinkedIn", href: "https://www.linkedin.com/in/skylerchan" },
  { label: "X", href: "https://x.com/SkylerChan17" },
];
