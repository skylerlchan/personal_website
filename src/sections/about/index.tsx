import Section from "@/components/primitives/Section";
import ScrollFill from "@/components/primitives/ScrollFill";

export const meta = { id: "about", label: "About" };

const FACTS = [
  { label: "Currently", value: "Member of Technical Staff, Multiplier (YC P26)" },
  { label: "Studying", value: "Princeton University" },
  { label: "Researching", value: "Climate, robotics, LLMs" },
  { label: "Based in", value: "Princeton, NJ" },
];

export default function About() {
  return (
    <Section
      id="about"
      eyebrow="About"
      // A plain string, so Section gives it the word-rise. The emphasis that
      // used to be carried by an accent colour is gone with the palette.
      title="I build systems at the edge of research and production."
      description={
        <ScrollFill
          className="max-w-2xl text-lg leading-relaxed sm:text-xl"
          text="From stratospheric climate models to LLM infrastructure for asset managers, I move between deep research and shipping product. The throughline: building things that actually work in the messy real world."
        />
      }
    >
      <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-px bg-border rounded-2xl overflow-hidden border border-border">
        {FACTS.map((f) => (
          <div key={f.label} className="bg-background p-6 sm:p-8">
            <dt className="text-xs font-mono uppercase tracking-[0.18em] text-muted">
              {f.label}
            </dt>
            <dd className="mt-3 text-lg sm:text-xl text-foreground tracking-tight">
              {f.value}
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
