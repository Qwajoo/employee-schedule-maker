import { Section, Points, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import cookiesContent from "@/content/cookies.json";

type Item = { title: string; body: string };

export default function CookiesPage() {
  const content = cookiesContent as unknown as {
    h1: string;
    sections: { id: string; title: string; body: string; items?: Item[] }[];
  };

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="about-cookies" title={content.h1} level={1}>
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
              </Section>
            ) : (
              <Section key={section.id} id={section.id} title={section.title}>
                <p>{inline(section.body)}</p>
              </Section>
            ),
          )}
          <Section id="questions" title="Questions about cookies">
            <p>
              Write to us through the <a href="/contact/">contact form</a> and we will answer what this page does not
              cover.
            </p>
          </Section>
        </Section>
      </main>
      <SiteFooter />
    </>
  );
}
