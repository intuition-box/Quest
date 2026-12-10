import { Suspense, use, useEffect } from "react";

import { useFumadocsLoader } from "fumadocs-core/source/client";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from "fumadocs-ui/layouts/docs/page";
import { RootProvider } from "fumadocs-ui/provider/react-router";

import { mdxComponents } from "@/docs/mdx-components";
import { docs, source } from "@/docs/source";

import type { Route } from "./+types/docs-page";

import docsCss from "@/docs/docs.css?url";

/**
 * The documentation, at /docs (spec/plan/docs.md): every page under
 * `content/docs`, laid out by Fumadocs (sidebar, table of contents, search).
 * It sits outside the app's shell and loads its own stylesheet, on these
 * routes only.
 */
export const links: Route.LinksFunction = () => [
  { rel: "stylesheet", href: docsCss },
];

export async function loader({ params }: Route.LoaderArgs) {
  const slugs = params["*"].split("/").filter(Boolean);
  const page = source.getPage(slugs);
  if (!page) throw new Response("Not found", { status: 404 });
  return {
    path: page.path,
    title: page.data.title,
    description: page.data.description ?? null,
    pageTree: await source.serializePageTree(source.getPageTree()),
  };
}

export const meta: Route.MetaFunction = ({ loaderData }) =>
  loaderData
    ? [
        { title: `${loaderData.title} · Quest docs` },
        ...(loaderData.description
          ? [{ name: "description", content: loaderData.description }]
          : []),
      ]
    : [{ title: "Quest docs" }];

/** One page: its compiled MDX is loaded by path, on the server and in the browser alike. */
function Content({
  path,
  title,
  description,
}: {
  path: string;
  title: string;
  description: string | null;
}) {
  const page = docs.client().getPage(path);
  if (!page) throw new Error(`Unknown docs page: ${path}`);
  const { toc } = use(page.load());
  const Mdx = page.body;
  return (
    <DocsPage toc={toc} tableOfContent={{ style: "clerk" }}>
      <DocsTitle>{title}</DocsTitle>
      {description && <DocsDescription>{description}</DocsDescription>}
      <DocsBody>
        <Mdx components={mdxComponents} />
      </DocsBody>
    </DocsPage>
  );
}

export default function DocsRoute({ loaderData }: Route.ComponentProps) {
  const { pageTree, ...page } = useFumadocsLoader(loaderData);

  // Fumadocs reads its dark colours from a class on <html>, which also covers the search dialog
  useEffect(() => {
    document.documentElement.classList.add("dark");
    return () => document.documentElement.classList.remove("dark");
  }, []);

  return (
    <RootProvider
      theme={{ enabled: false }}
      search={{ options: { api: "/api/docs-search" } }}
    >
      <div className="dark bg-fd-background text-fd-foreground">
        <DocsLayout
          tree={pageTree}
          nav={{
            title: <span className="font-semibold">Quest docs</span>,
            url: "/docs",
          }}
          links={[{ text: "Back to Quest", url: "/app" }]}
          githubUrl="https://github.com/intuition-box/Quest"
          themeSwitch={{ enabled: false }}
        >
          <Suspense fallback={null}>
            <Content {...page} />
          </Suspense>
        </DocsLayout>
      </div>
    </RootProvider>
  );
}
