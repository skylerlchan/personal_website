import { CREAM, hex, INK, ORANGE } from "@/components/dot/inks";

/** An address that leads nowhere, and the way back. */
export default function NotFound() {
  return (
    <main style={{ "--ink": hex(CREAM), display: "flex", flexDirection: "column", justifyContent: "center", gap: "1.25rem", minHeight: "100svh", padding: "0 6% 6rem", background: hex(INK), color: hex(CREAM) } as React.CSSProperties}>
      <h1 style={{ fontSize: "min(12.6vw, 5.5rem)", fontWeight: 650, lineHeight: 0.96, letterSpacing: "-0.045em" }}>Nothing here.</h1>
      {/* A plain link: the code of <Link> would be loaded with every page, the front page too. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/" style={{ width: "fit-content", fontSize: "1.25rem", fontWeight: 550, letterSpacing: "-0.018em", textDecoration: "underline", textDecorationColor: hex(ORANGE), textDecorationThickness: "0.12em", textUnderlineOffset: "0.2em" }}>
        To the front page
      </a>
    </main>
  );
}
