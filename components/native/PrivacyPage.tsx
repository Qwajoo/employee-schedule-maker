import { Section, Points, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import privacyContent from "@/content/privacy.json";

type Item = { title: string; body: string };

export default function PrivacyPage() {
  const content = privacyContent;

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="about-policy" title={content.h1} level={1}>
          {content.sections.map((section) =>
            section.items ? (
              <Section key={section.id} id={section.id} title={section.title} lead={inline(section.body)}>
                <Points
                  items={(section.items as Item[]).map((item) => ({
                    title: item.title,
                    text: item.body,
                    key: item.title,
                  }))}
                />
                <SectionTable table={sectionTable(section)} />
              </Section>
            ) : (
              <Section key={section.id} id={section.id} title={section.title}>
                <p>{inline(section.body)}</p>
                <SectionTable table={sectionTable(section)} />
              </Section>
            ),
          )}
          <Section id="last-updated" title="Last updated">
            <p>
              <time dateTime="2026-12-29">29 December 2026</time>
            </p>
          </Section>
        </Section>
      </main>
      <SiteFooter />
    </>
  );
}
