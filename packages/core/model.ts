import type { WindowsObject, WindowsTarget } from "./windows.ts";
import type { Mobile, Windows, Variables, TestContext, WebKeywords, WS } from "./test-api.d.ts";
import type { AndroidTarget, AndroidObject } from "./android.ts";
import type { PluginKeywords } from "./plugins.ts";
export type { Mobile, Windows, Scalar, TestContext, TestScript, Variables, WebKeywords, WebUI, WS } from "./test-api.d.ts";

export type LocatorSpec =
  | { kind: "label" | "testId" | "css" | "xpath"; value: string }
  | { kind: "role"; role: "button" | "link" | "heading" | "textbox" | "checkbox" | "combobox"; value: string };

export type TestObject = LocatorSpec & { alternatives?: readonly LocatorSpec[] };
export type Profile = {
  android?: AndroidTarget;
  windows?: WindowsTarget;
  baseUrl: string;
  timeoutMs: number;
  navigationTimeoutMs?: number;
  runTimeoutMs: number;
  variables: Variables;
};
export type Project = { name: string; root?: string; objects: Record<string, TestObject>; objectRevisions?: Record<string, string>; mobileObjects?: Record<string, AndroidObject>; windowsObjects?: Record<string, WindowsObject>; profile: Profile; listeners?: readonly string[]; plugins?: readonly string[]; pluginKeywords?: PluginKeywords };
export type Outcome = "passed" | "failed" | "invalid" | "blocked" | "cancelled";

type ListenerContext = Readonly<{ id: string; profile: string; browser: string; signal: AbortSignal }>;
export type TestListenerContext = ListenerContext & Readonly<{ test: string; web: TestContext }>;
export type SuiteListenerContext = ListenerContext & Readonly<{ suite: string }>;
export type ListenerPhase = "beforeTest" | "afterTest" | "beforeSuite" | "afterSuite";
export type ListenerEvent = { listener: string; phase: ListenerPhase; outcome: "passed" | "failed" | "cancelled"; reason?: string };
export type BrowserEvidence = { files: ("failure.png" | "trace.zip" | "failure.webm" | `step-${number}.png`)[]; issues: string[] };

export class StudioError extends Error {
  outcome: Exclude<Outcome, "passed">;
  constructor(outcome: StudioError["outcome"], message: string) {
    super(message);
    this.outcome = outcome;
  }
}

export type Step = {
  action: keyof WebKeywords | keyof WS | `mobile.${keyof Mobile}` | `windows.${keyof Windows}`;
  locatorFallback?: { primary: LocatorSpec; used: LocatorSpec; revision?: string };
  casePath?: string[];
  keywordPath?: string[];
  target?: string;
  status: "passed" | "failed";
  failureOutcome?: StudioError["outcome"];
  durationMs: number;
  expected?: string;
  actual?: string | null;
  reason?: string;
};

export type Result = {
  schemaVersion: 1;
  id: string;
  startedAt: string;
  project?: string;
  profile: string;
  browser: string;
  android?: "fixture" | "appium";
  windows?: "fixture" | "appium";
  test: string;
  source?: { file: string; sha256: string };
  outcome: Outcome;
  steps: Step[];
  listeners?: ListenerEvent[];
  evidence?: BrowserEvidence;
  reason?: string;
};

export type StepProgress = { index: number; action: Step["action"]; status: "running" | Step["status"]; durationMs: number };
