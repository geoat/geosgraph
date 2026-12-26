import { notFound } from "next/navigation";
import {
  Article,
  editions,
  metadataFor,
  read,
  stories,
} from "../../../stories";
export function generateStaticParams() {
  return stories.flatMap((s) =>
    editions(s).map((lang) => ({
      year: s.date.slice(0, 4),
      slug: s.slug,
      lang,
    })),
  );
}
type Props = { params: Promise<{ year: string; slug: string; lang: string }> };
async function resolve({ params }: Props) {
  const { year, slug, lang } = await params;
  const story = stories.find(
    (s) => s.date.slice(0, 4) === year && s.slug === slug,
  );
  if (!story) notFound();
  const language = editions(story).find((l) => l === lang);
  if (!language) notFound();
  return read(story, language);
}
export async function generateMetadata(props: Props) {
  return metadataFor(await resolve(props));
}
export default async function Page(props: Props) {
  return <Article {...(await resolve(props))} />;
}
