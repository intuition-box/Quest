import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { File, Files, Folder } from "fumadocs-ui/components/files";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";

import { DelegationFlowDoc } from "./delegation-flow-doc";
import {
  AccountChain,
  AgentChain,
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
} from "./visuals";

/** What a page can use without importing it: Fumadocs' own components, and the app's diagrams. */
export const mdxComponents = {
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
  AgentChain,
  Compare,
  Side,
} satisfies MDXComponents;
