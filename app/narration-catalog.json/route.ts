import { editions, read, stories } from "../stories";

export const dynamic = "force-static";

export function GET() {
  return Response.json(
    stories.flatMap((story) =>
      editions(story).map((lang) => {
        const { path, title, narration } = read(story, lang);
        return { path, title, lang, date: story.date, segments: narration };
      }),
    ),
  );
}
