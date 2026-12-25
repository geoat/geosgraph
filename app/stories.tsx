import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ArrowUp, MapPin } from "lucide-react";
import type { Root } from "mdast";
import { toString as markdownText } from "mdast-util-to-string";
import Image from "next/image";
import Markdown from "react-markdown";
import readingTime from "reading-time";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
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
  const source = readFileSync(file(story, lang), "utf8");
  const [heading, deck, ...blocks] = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .parse(source).children;
  const title = markdownText(heading);
  const subtitle = markdownText(deck);
  const body = source.slice(deck.position?.end.offset).trim();
  const sections = blocks
    .filter((node) => node.type === "heading" && node.depth === 2)
    .map((node) => markdownText(node));
  const minutes = Math.ceil(
    readingTime(blocks.map((node) => markdownText(node)).join(" "), {
      wordsPerMinute: lang === "ml" ? 135 : 210,
    }).minutes,
  );
  const path = `/articles/${story.slug}/${lang}`;
  return { story, lang, title, subtitle, path, body, minutes, sections };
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
function sectionLinks() {
  return (tree: Root) => {
    let index = 0;
    for (const block of tree.children) {
      if (block.type === "heading" && block.depth === 2) {
        block.data = { ...block.data, hProperties: { id: `part-${index++}` } };
      }
    }
  };
}
export function Article({
  story,
  lang,
  title,
  subtitle,
  path,
  body,
  minutes,
  sections,
}: ReturnType<typeof read>) {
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
      <div className="prose prose-stone dark:prose-invert">
        <Markdown
          remarkPlugins={[remarkGfm, sectionLinks]}
          components={{
            p({ node, children }) {
              const items =
                node?.children.filter(
                  (n) => n.type !== "text" || n.value.trim(),
                ) ?? [];
              const images = items
                .filter((n) => n.type === "element")
                .filter((n) => n.type === "element" && n.tagName === "img");
              if (!images.length || images.length !== items.length)
                return <p>{children}</p>;
              const caption = String(images[0].properties.title ?? "");
              return (
                <figure className="not-prose">
                  <div className={`photos group${images.length}`}>
                    {images.map((img) => {
                      const src = String(img.properties.src);
                      return (
                        <Image
                          key={src}
                          src={src}
                          unoptimized
                          width={800}
                          height={500}
                          alt={String(img.properties.alt ?? "")}
                        />
                      );
                    })}
                  </div>
                  {caption && <figcaption>{caption}</figcaption>}
                </figure>
              );
            },
            table({ children }) {
              return (
                <div className="table-scroll">
                  <table>{children}</table>
                </div>
              );
            },
          }}
        >
          {body}
        </Markdown>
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
