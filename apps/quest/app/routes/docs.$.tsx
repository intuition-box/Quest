import { Suspense, useEffect } from 'react'

import { DelegationFlowDoc } from '@components/docs/DelegationFlowDoc'
import {
  AccountChain,
  Compare,
  Expansion,
  Fact,
  Facts,
  ReputationCycle,
  ScoreSplit,
  SetupSteps,
  ShareSplit,
  Side,
  StatusTrack,
  ThreeWays,
  VoiceFlow,
  VotePath,
  WeekTimeline,
} from '@components/docs/Visuals'
import { docs } from '@lib/docs/collections'
import { RemixFramework } from '@lib/docs/framework'
import { source } from '@lib/docs/source.server'
import type {
  LinksFunction,
  LoaderFunctionArgs,
  MetaFunction,
} from '@remix-run/node'
import { useLoaderData, type ClientLoaderFunctionArgs } from '@remix-run/react'
import docsTheme from '@styles/docs.css?url'
import type { PageTree } from 'fumadocs-core/server'
import type { CompiledMDXFile } from 'fumadocs-mdx/runtime/vite'
import { Accordion, Accordions } from 'fumadocs-ui/components/accordion'
import { File, Files, Folder } from 'fumadocs-ui/components/files'
import { Step, Steps } from 'fumadocs-ui/components/steps'
import { Tab, Tabs } from 'fumadocs-ui/components/tabs'
import { DocsLayout } from 'fumadocs-ui/layouts/docs'
import defaultMdxComponents from 'fumadocs-ui/mdx'
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from 'fumadocs-ui/page'
import { RootProvider } from 'fumadocs-ui/provider/base'

/**
 * The documentation, at /docs: every page under `content/docs`, laid out by
 * Fumadocs (sidebar, table of contents, search). It sits outside the app's
 * shell and loads its own stylesheet, on these routes only.
 */
export const links: LinksFunction = () => [
  { rel: 'stylesheet', href: '/docs-styles.css' },
  { rel: 'stylesheet', href: docsTheme },
]

export async function loader({ params }: LoaderFunctionArgs) {
  const slugs = (params['*'] ?? '').split('/').filter(Boolean)
  const page = source.getPage(slugs)
  if (!page) throw new Response('Not found', { status: 404 })
  return {
    path: page.path,
    title: page.data.title,
    description: page.data.description ?? null,
    tree: source.pageTree,
  }
}

export const meta: MetaFunction<typeof loader> = ({ data }) =>
  data
    ? [
        { title: `${data.title} · Quest docs` },
        ...(data.description
          ? [{ name: 'description', content: data.description }]
          : []),
      ]
    : [{ title: 'Quest docs' }]

/** What a page can use without importing it: Fumadocs' own components, and the app's diagrams. */
const mdxComponents = {
  ...defaultMdxComponents,
  // Fumadocs' own: numbered steps, tabs, and answers that open
  Steps,
  Step,
  Tabs,
  Tab,
  Accordions,
  Accordion,
  Files,
  Folder,
  File,
  // the app's diagrams
  DelegationFlow: DelegationFlowDoc,
  Facts,
  Fact,
  WeekTimeline,
  VoiceFlow,
  SetupSteps,
  VotePath,
  ScoreSplit,
  ShareSplit,
  StatusTrack,
  ThreeWays,
  ReputationCycle,
  Expansion,
  AccountChain,
  Compare,
  Side,
}

/**
 * The compiled pages already loaded, by path. Moving between pages, the client
 * loader loads the next one before it is shown, so the screen never blanks.
 * On the first paint nothing is loaded yet: the component waits under the
 * Suspense boundary. (The app renders in the browser only, see `ClientOnly`
 * in root.tsx, and so do these pages.)
 */
const loaded = new Map<
  string,
  CompiledMDXFile<{ title: string; description?: string }>
>()
async function load(path: string) {
  const read = docs.doc[path]
  if (!loaded.has(path) && read) loaded.set(path, await read())
}

export async function clientLoader({ serverLoader }: ClientLoaderFunctionArgs) {
  const data = await serverLoader<typeof loader>()
  await load(data.path)
  return data
}

function Content({ path }: { path: string }) {
  const page = loaded.get(path)
  // first paint: wait for the page's code
  if (!page) throw load(path)
  const { toc, default: Mdx, frontmatter } = page
  return (
    <DocsPage toc={toc} tableOfContent={{ style: 'clerk' }}>
      <DocsTitle>{frontmatter.title}</DocsTitle>
      <DocsDescription>{frontmatter.description}</DocsDescription>
      <DocsBody>
        <Mdx components={mdxComponents} />
      </DocsBody>
    </DocsPage>
  )
}

export default function DocsRoute() {
  const { tree, path } = useLoaderData<typeof loader>()

  // Fumadocs reads its dark colours from a class on <html>, which also covers the search dialog
  useEffect(() => {
    document.documentElement.classList.add('dark')
    return () => document.documentElement.classList.remove('dark')
  }, [])

  return (
    <RemixFramework>
      {/* Fumadocs loads its search dialog lazily, which React 18 only accepts under a Suspense boundary */}
      <Suspense fallback={null}>
        <RootProvider
          theme={{ enabled: false }}
          search={{ options: { api: '/api/docs-search' } }}
        >
          <div className="dark bg-fd-background text-fd-foreground">
            <DocsLayout
              tree={tree as PageTree.Root}
              nav={{
                title: <span className="font-semibold">Quest docs</span>,
                url: '/docs',
              }}
              links={[{ text: 'Back to Quest', url: '/app' }]}
              githubUrl="https://github.com/intuition-box/Quest"
              themeSwitch={{ enabled: false }}
            >
              <Content path={path} />
            </DocsLayout>
          </div>
        </RootProvider>
      </Suspense>
    </RemixFramework>
  )
}
