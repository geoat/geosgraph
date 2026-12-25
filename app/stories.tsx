import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ArrowUp, MapPin } from "lucide-react";
import Image from "next/image";
import Markdown from "react-markdown";
import { Reader } from "./reader";

export const stories = [
  {
    slug: "christmas-in-the-netherlands",
    date: "2026-12-24",
    author: { ml: "അരുൺ ജിയോ തോമസ്", en: "Arun Geo Thomas" },
    portrait: "/christmas/pic-000.jpg",
    cover: "/christmas/pic-008.jpg",
    location: "Delft, Netherlands",
    category: "Travel & Culture",
    caption: {
      ml: "ഡെൽഫ്റ്റിലെ ഒരു തെരുവിലെ അലങ്കാരങ്ങൾ",
      en: "Christmas lights in a street in Delft",
    },
  },
];
export const languages = ["ml", "en"] as const;
export type Language = (typeof languages)[number];
type Story = (typeof stories)[number];
function file(story: Story, lang: Language) {
  return join(process.cwd(), "content", story.slug, `${lang}.md`);
}
export function editions(story: Story) {
  return languages.filter((lang) => existsSync(file(story, lang)));
}
export function read(story: Story, lang: Language) {
  const [heading, subtitle, ...paragraphs] = readFileSync(
    file(story, lang),
    "utf8",
  )
    .trim()
    .split(/\n\n+/);
  const sections = paragraphs
    .filter((p) => p.startsWith("## "))
    .map((p) => p.slice(3));
  const title = heading.slice(2);
  const path = `/articles/${story.slug}/${lang}`;
  return { story, lang, title, subtitle, path, paragraphs, sections };
}
export function metadataFor({
  title,
  subtitle,
  path,
  story,
  lang,
}: ReturnType<typeof read>) {
  const origin = process.env.NEXT_PUBLIC_SITE_URL;
  const url = (p: string) => (origin ? new URL(p, origin).href : p);
  return {
    title: `${title} | Geosgraph`,
    description: subtitle,
    authors: [{ name: story.author[lang] }],
    alternates: {
      canonical: url(path),
      languages: Object.fromEntries(
        editions(story).map((l) => [l, url(`/articles/${story.slug}/${l}`)]),
      ),
    },
    openGraph: {
      type: "article" as const,
      title,
      description: subtitle,
      publishedTime: story.date,
      ...(origin ? { images: [url(story.cover)], url: url(path) } : {}),
    },
  };
}
const groups: Record<string, number[]> = {
  "/christmas/pic-001.jpg": [1, 2, 3],
  "/christmas/pic-004.jpg": [4, 5],
};
export function Article({
  story,
  lang,
  title,
  subtitle,
  path,
  paragraphs,
  sections,
}: ReturnType<typeof read>) {
  const minutes = Math.ceil(
    paragraphs.join(" ").split(/\s+/).length / (lang === "ml" ? 135 : 210),
  );
  return (
    <Reader
      lang={lang}
      path={path}
      available={editions(story)}
      sections={sections}
      intro={
        <>
          <div className="category" lang="en">
            {story.category}
          </div>
          <h1>{title}</h1>
          <p className="subtitle">{subtitle}</p>
        </>
      }
      byline={
        <>
          <Image
            className="portrait"
            src={story.portrait}
            width={46}
            height={46}
            alt=""
            unoptimized
          />
          <div>
            <strong>{story.author[lang]}</strong>
            <div className="meta" lang="en">
              <time dateTime={story.date}>
                {new Date(story.date).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  timeZone: "UTC",
                })}
              </time>{" "}
              · {minutes} min read
            </div>
          </div>
        </>
      }
    >
      <figure className="hero">
        <Image
          src={story.cover}
          alt={story.caption[lang]}
          width="1600"
          height="900"
          unoptimized
          preload
        />
        <figcaption lang="en">
          <MapPin size={16} />
          {story.location}
        </figcaption>
      </figure>
      <div className="prose">
        {paragraphs.map((p, i) => {
          if (paragraphs[i - 1]?.startsWith("![")) return null;
          if (p.startsWith("## "))
            return (
              <h2 key={p} id={`part-${sections.indexOf(p.slice(3))}`}>
                {p.slice(3)}
              </h2>
            );
          const photo = p.match(/^!\[(.*?)\]\((.*?)\)$/);
          if (photo) {
            const group = groups[photo[2]];
            return (
              <figure key={p}>
                <div className={`photos group${group?.length ?? 1}`}>
                  {(
                    group?.map((n) => `/christmas/pic-00${n}.jpg`) ?? [photo[2]]
                  ).map((src) => (
                    <Image
                      key={src}
                      src={src}
                      unoptimized
                      width={800}
                      height={500}
                      alt={photo[1]}
                    />
                  ))}
                </div>
                <figcaption>{paragraphs[i + 1]}</figcaption>
              </figure>
            );
          }
          return <Markdown key={p}>{p}</Markdown>;
        })}
      </div>
      <footer>
        <a href="/">Geosgraph</a>
        <a href="#top" lang="en">
          Back to top <ArrowUp size={15} />
        </a>
      </footer>
    </Reader>
  );
}
