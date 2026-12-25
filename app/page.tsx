import { Article, metadataFor, read, stories } from "./stories";

const latest = read(stories[0], "ml");
export const metadata = metadataFor(latest);
export default function Home() {
  return <Article {...latest} />;
}
