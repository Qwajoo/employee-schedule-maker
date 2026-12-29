import { Section, Points, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import ContactForm from "@/components/site/ContactForm";
import SectionTable, { sectionTable } from "@/components/native/SectionTable";
import contactContent from "@/content/contact.json";

type Item = { title: string; body: string };

export default function ContactPage() {
  const content = contactContent;
  const whatToWrite = content.sections.find((s) => s.id === "what-to-write");
  const cannotHelp = content.sections.find((s) => s.id === "what-we-cannot-help");

  return (
    <>
      <SiteHeader />
      <main id="main">
        <Section id="write-to-us" title={content.h1} level={1}>
          <p>{inline(content.heroText)}</p>
          <ContactForm />
        </Section>

        {whatToWrite ? (
          <Section id={whatToWrite.id} title={whatToWrite.title} lead={inline(whatToWrite.body)} band>
            <Points
              items={(whatToWrite.items as Item[]).map((item) => ({
                title: item.title,
                text: item.body,
                key: item.title,
              }))}
            />
            <SectionTable table={sectionTable(whatToWrite)} />
          </Section>
        ) : null}

        {cannotHelp ? (
          <Section id={cannotHelp.id} title={cannotHelp.title} lead={inline(cannotHelp.body)}>
            {Array.isArray(cannotHelp.items) ? (
              <Points
                items={(cannotHelp.items as Item[]).map((item) => ({
                  title: item.title,
                  text: item.body,
                  key: item.title,
                }))}
              />
            ) : null}
          </Section>
        ) : null}

        <Section id="back" title="Ready to schedule again?">
          <p>
            <a className="esm-button-primary" href={content.ctas[0]?.href ?? "/"}>
              {content.ctas[0]?.label ?? "Back to the schedule maker"}
            </a>
          </p>
        </Section>
      </main>
      <SiteFooter />
    </>
  );
}
