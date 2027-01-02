import type {Agenda, Change, SystemStatus, Transport} from "./agenda";
// Thin wrapper over the Tauri commands/events. Every call is a no-op when the
// page is opened in a plain browser, so the island can be iterated on with
// `npm run dev` alone.

import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Settings } from "./state";
import type { RecapHistory, RecapPrefs } from "../recap/summary";
import { safeNovoError, type NativeAccountStatus, type NovoChatModel, type ConversationSummary, type AccountConversation, type CompanionChatRequest, type NovoLocalContext, type NovoAssistantAction } from './novo-chat';
import type { NovoWorkContextInput } from './novo-work-context';

export interface NovoWorkContext {
  projectLabel: string | null;
  focusSummary: string;
  source: string;
  status: string;
  observedAt: string;
  expiresAt: string;
  canClear: boolean;
}
export interface NovoContextFolder {id:string;name:string}
export interface DesktopAppChoice {id:string;name:string;available:boolean;allowed:boolean;canOpen:boolean;canControl:boolean;canRead:boolean}
export interface DesktopElementChoice {id:string;label:string;role:string;enabled:boolean;canFocus:boolean;toggleState:"on"|"off"|null;selected:boolean|null;canInvoke?:boolean;canSetText?:boolean}
export interface DesktopWindowImage {id?:string;canClick?:boolean;dataUrl:string;width:number;height:number}
export interface DesktopElementSnapshot {controls:DesktopElementChoice[];truncated:boolean}
export interface DesktopWindowChoice {id:string;appId:string;title:string;minimized:boolean;maximized:boolean}
export interface LocalProjectArtifact {id:string;summary:string;baseCommit:string|null;changedPaths:string[];verificationStatus:'passed'|'failed'|'not_run'|null;modifiedAt:string|null;workspaceReady:boolean;patchReady:boolean}

export const IS_TAURI =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!IS_TAURI) return null;
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    console.error(`[novo] ${cmd} failed`, err);
    return null;
  }
}

export interface BootInfo {
  settings: Settings;
  /** Logical screen rect of the monitor the island lives on. */
  screen: { x: number; y: number; width: number; height: number; scale: number };
  version: string;
  hookPath: string;
  /** False where the OS has no global cursor (Wayland): see Island.followPageCursor. */
  cursorPoll: boolean;
}

export const Bridge = {
  boot: () => call<BootInfo>("boot"),
  /** The system's languages as the webview sees them, for Rust's own texts (i18n.rs). */
  setSystemLanguages: (languages: string[]) => call<void>("set_system_languages", { languages }),

  saveSettings: (settings: Settings) => call<void>("save_settings", { settings }),

  /** Shrink the window down to the invisible wake strip (hidden) or back to full. */
  setCollapsed: (collapsed: boolean) => call<void>("set_collapsed", { collapsed }),

  /**
   * Pushes the island shape in window coordinates. Rust flips click-through from
   * its own cursor poll, so the flag is never a frame behind a click.
   */
  setIslandRect: (x: number, y: number, width: number, height: number) =>
    call<void>("set_island_rect", { x, y, width, height }),

  /** Give the window keyboard focus (chat field) and take it away again. */
  focusWindow: (focused: boolean) => call<void>("focus_window", { focused }),

  reposition: () => call<void>("reposition"),

  /** Displays the island can be pinned to: `key` is what `settings.screen` stores. */
  listMonitors: () => call<{ key: string; label: string }[]>("list_monitors"),

  openUrl: (url: string) => call<void>("open_url", { url }),

  /** "Open terminal" → opens the folder in VS Code when `code` is on PATH. */
  openInVSCode: (path: string | null) => call<boolean>("open_in_vscode", { path }),

  /**
   * "Open terminal": the window the session runs in when Rust found it
   * (Windows), else the folder in VS Code.
   */
  openSession: (sessionId: string | null, path: string | null) =>
    call<boolean>("open_session", { sessionId, path }),

  /** Reopens one exact Codex CLI session by UUID; it does not send a prompt. */
  checkCodexSessionResume: (sessionId: string) =>
    callOrThrow<void>("codex_session_resume_check", { sessionId }),
  codexResumeSession: (sessionId: string) =>
    callOrThrow<{ state: "launched_unverified" }>("codex_resume_session", { sessionId }),

  /** The Claude desktop app, for the Claude Desktop pill (Windows only). */
  openClaudeDesktop: () => call<boolean>("open_claude_desktop"),

  /** The diff card's ↗: an existing file, in VS Code; never launched by its type. */
  openFileInVSCode: (path: string) => call<boolean>("open_file_in_vscode", { path }),

  quit: () => call<void>("quit_app"),

  openSettingsWindow: (section?:'account'|'assistant'|'connections'|'desktop') => call<void>("open_settings_window",{section:section??null}),
  openNovo: () => call<void>("companion_panel_open"),
  novoAccountStatus: () => IS_TAURI ? novoCall<NativeAccountStatus>('novo_account_status') : Promise.resolve<NativeAccountStatus>({state:'demo',authorization:null,lastVerifiedAt:null,revocationPending:false}),
  desktopAppCatalog: (refresh=false,codexOnly=false) => callOrThrow<DesktopAppChoice[]>('desktop_app_catalog',{refresh,codexOnly}),
  desktopAppPermissionsSet: (appId:string,permissions:{open:boolean;control:boolean;read:boolean}) => callOrThrow<{app:DesktopAppChoice;policy:Settings['desktopPolicy']}>('desktop_app_permissions_set',{appId,permissions}),
  desktopAppAllowedSet: (appId:string,enabled:boolean) => callOrThrow<string[]>('desktop_app_allowed_set',{appId,enabled}),
  desktopAppOpen: (appId:string,requestId?:string) => callOrThrow<{kind:string;focus?:'not_confirmed'}>('desktop_app_open',{appId,requestId:requestId??null}),
  desktopActionCancel: (requestId:string) => callOrThrow<void>('desktop_action_cancel',{requestId}),
  desktopAppWindows: (appId:string) => callOrThrow<DesktopWindowChoice[]>('desktop_app_windows',{appId}),
  desktopPlan: (goal:string,requestId:string,planner:'novo'|'openjarvis'|'openultron'='novo') => callOrThrow<unknown>('desktop_plan',{goal,requestId,planner}),
  desktopClickCapture: (captureId:string,requestId:string,x:number,y:number,operation:'move'|'click'|'scroll-up'|'scroll-down') => callOrThrow<void>('desktop_click_capture',{captureId,requestId,x,y,operation}),
  desktopAnalyzeCapture: (captureId:string,requestId:string) => callOrThrow<string>('desktop_analyze_capture',{captureId,requestId}),
  desktopCaptureDiscard: () => callOrThrow<void>('desktop_capture_discard'),
  desktopCapture: (windowId:string,requestId:string) => callOrThrow<DesktopWindowImage>('desktop_capture',{windowId,requestId}),
  desktopElements: (windowId:string,requestId:string) => callOrThrow<DesktopElementSnapshot>('desktop_elements',{windowId,requestId}),
  desktopElementAction: (elementId:string,action:'point'|'focus'|'toggle'|'select'|'invoke'|'set-text',requestId:string,text?:string) => callOrThrow<void>('desktop_element_action',{elementId,action,requestId,text:text??null}),
  desktopWindowAction: (windowId:string,action:'focus'|'minimize'|'maximize'|'restore',requestId?:string) => callOrThrow<void>('desktop_window_action',{windowId,action,requestId:requestId??null}),
  novoAgenda: () => novoCall<Agenda>("novo_agenda"),
  novoLifeBrief: () => novoCall<unknown>("novo_life_brief"),
  changeAgenda: (input:Change) => novoCall<{id:string}>("novo_agenda_change",{input}),
  islandStatus: () => callOrThrow<SystemStatus>("island_status"),
  mediaControl: (source:string,action:Transport) => callOrThrow<boolean>("media_control",{source,action}),
  novoChatModels: () => novoCall<NovoChatModel[]>('novo_chat_models'),
  projectWorkRuntimes: () => novoCall<import('./project-work').ProjectWorkRuntime[]>('project_work_runtimes'),
  projectWorkArtifacts: () => callOrThrow<LocalProjectArtifact[]>('project_work_artifacts'),
  projectWorkOpenArtifact: (artifactId:string) => callOrThrow<void>('project_work_open_artifact',{artifactId}),
  novoConversations: () => novoCall<ConversationSummary[]>('novo_conversations'),
  novoConversationGet: (id:string) => novoCall<AccountConversation>('novo_conversation_get',{id}),
  novoChatStart: (input:CompanionChatRequest) => novoCall<void>('novo_chat_start',{input}),
  novoChatCancel: (requestId:string) => novoCall<void>('novo_chat_cancel',{requestId}),
  novoAssistantActions: () => novoCall<NovoAssistantAction[]>('novo_assistant_actions'),
  voiceChoices: () => callOrThrow<import('./local-speech').LocalVoice[]>('voice_choices'),
  voiceSpeak: (requestId:string,text:string) => callOrThrow<void>('voice_speak',{requestId,text}),
  voiceStop: (requestId:string) => callOrThrow<void>('voice_stop',{requestId}),
  voicePrecision: (enabled:boolean) => callOrThrow<void>('voice_precision',{enabled}),
  voiceCheck: () => callOrThrow<{microphone:boolean;resources:boolean;memory:boolean;precision?:boolean;model?:'base'|'tiny'|'small';activation:'phrase'|'wake'|'unavailable'}>('voice_check'),
  voiceWakeWait: (requestId:string,stopOnly=false) => callOrThrow<boolean|'phrase'>('voice_wake_wait',{requestId,stopOnly}),
  voiceWakeCancel: (requestId:string) => callOrThrow<void>('voice_wake_cancel',{requestId}),
  voiceInputStart: (requestId:string,wakeId?:string,handsFree=false) => callOrThrow<void>('voice_input_start',{requestId,...(handsFree?{handsFree:true}:{}),...(wakeId?{wakeId}:{})}),
  voiceInputFinish: (requestId:string) => callOrThrow<void>('voice_input_finish',{requestId}),
  voiceInputCancel: (requestId:string) => callOrThrow<void>('voice_input_cancel',{requestId}),
  decideAssistantAction: (id:string,revision:number,decision:'confirm'|'deny') => novoCall<NovoAssistantAction>('novo_assistant_action_decide',{id,revision,decision}),
  novoWorkContextGet: () => novoCall<{context:NovoWorkContext|null}>('companion_work_context_get'),
  novoWorkContextSave: (input:NovoWorkContextInput) => novoCall<{context:NovoWorkContext}>('companion_work_context_save',{input}),
  novoWorkContextClear: () => novoCall<{cleared:boolean}>('companion_work_context_clear'),
  contextFoldersList: () => callOrThrow<NovoContextFolder[]>('companion_context_folders_list'),
  contextFoldersPick: () => callOrThrow<NovoContextFolder[]>('companion_context_folders_pick'),
  contextFoldersRemove: (id:string) => callOrThrow<NovoContextFolder[]>('companion_context_folders_remove',{folderId:id}),
  contextSearch: (query:string) => callOrThrow<NovoLocalContext>('companion_context_search',{query}),

  /** Writes to %LOCALAPPDATA%\Coucou\coucou.log, next to the Rust lines. */
  log: (message: string) => call<void>("log_line", { message }),

  // ── Claude Code hooks ─────────────────────────────────────────────────────
  hooksStatus: () => call<HookStatus>("hooks_status"),
  /** Pill ID → whether that agent's hooks reach Coucou (read-only, Mac #183). */
  agentHooksStatus: () => call<Record<string, boolean>>("agent_hooks_status"),
  /** Diff to show before anything is written. `install: false` previews removal. */
  hooksPreview: (install: boolean) => callOrThrow<HookPreview>("hooks_preview", { install }),
  /**
   * Writes ~/.claude/settings.json — only ever after an explicit click, and only
   * when the file still matches the preview the user looked at.
   */
  hooksApply: (install: boolean, fingerprint: string) =>
    callOrThrow<string>("hooks_apply", { install, fingerprint }),

  // ── Other agents (Gemini CLI, Codex, Cursor…) ─────────────────────────────
  agentHooksList: () => call<AgentHookStatus[]>("agent_hooks_list"),
  /** Diff to show before anything is written. `install: false` previews removal. */
  agentHooksPreview: (agent: string, install: boolean) =>
    callOrThrow<AgentHookPlan>("agent_hooks_preview", { agent, install }),
  /**
   * Writes the agent's config — only ever after an explicit click, and only when
   * it still matches the preview the user looked at. Returns the backups taken.
   */
  agentHooksApply: (agent: string, install: boolean, fingerprint: string) =>
    callOrThrow<string>("agent_hooks_apply", { agent, install, fingerprint }),
  // ── Plan usage: the status line relay, installed apart from the hooks ──────
  /** Diff of the status line change. `install: false` previews taking the relay out. */
  statusLinePreview: (install: boolean) => callOrThrow<HookPreview>("status_line_preview", { install }),
  /** Same rules as hooksApply: an explicit click, and only for the diff that was shown. */
  statusLineApply: (install: boolean, fingerprint: string) =>
    callOrThrow<string>("status_line_apply", { install, fingerprint }),
  /**
   * Asks the Codex CLI (`codex app-server`) for its plan limits, as Codex's
   * /status does. The raw `account/rateLimits/read` result, or null when Codex
   * is missing, not signed in or slow (15 s).
   */
  codexPlanUsage: () => call<unknown>("codex_plan_usage"),

  approvalDecision: (requestId: string, decision: "allow" | "deny") =>
    call<void>("approval_decision", { requestId, decision }),
  /** "The card is up" — until this lands the relay only waits a moment. */
  approvalAck: (requestId: string) => call<void>("approval_ack", { requestId }),
  /** Answers a question Claude Code asked: question text → chosen label. */
  approvalAnswer: (requestId: string, answers: Record<string, string | string[]>) =>
    call<void>("approval_answer", { requestId, answers }),

  /** "Nobody can act on this" — Claude Code asks in the terminal right away. */
  approvalDecline: (requestId: string) => call<void>("approval_decline", { requestId }),

  // ── Chat, files, secrets ──────────────────────────────────────────────────
  /** One chat turn. The API key and any file bytes never leave Rust. */
  chatSend: (query: string, context: ChatContext | null) =>
    callOrThrow<{ text: string }>("chat_send", { query, context }),
  codexChatSend: (query: string) => callOrThrow<{ text: string }>("codex_chat_send", { query }),
  codexChatReset: () => callOrThrow<void>("codex_chat_reset"),
  chatReset: () => call<void>("chat_reset"),
  /**
   * The models a provider offers, for the picker in the chat view. Rust asks
   * the provider only when it has a key (or a server address).
   */
  chatModels: (provider: string) => callOrThrow<ModelInfo[]>("chat_models", { provider }),
  /** Settings → Local models → Connect: does the server answer, and with which models? */
  /** The custom server's key, bound to the address it is entered for. */
  localSetKey: (url: string, key: string) => call<void>("local_set_key", { url, key }),

  localConnect: (provider: "ollama" | "lmstudio" | "custom", url: string) =>
    callOrThrow<LocalServer>("local_connect", { provider, url }),
  /** Copies a dropped file into the inbox. */
  ingestFile: (path: string) => callOrThrow<DroppedFile>("ingest_file", { path }),
  /** Only ever tells you whether a key exists — never its value. */
  secretPresent: (key: string) => call<boolean>("secret_present", { key }),
  secretSet: (key: string, value: string) => callOrThrow<void>("secret_set", { key, value }),
  secretClear: (key: string) => callOrThrow<void>("secret_clear", { key }),

  // ── Integrations ──────────────────────────────────────────────────────────
  refreshIntegration: (id: string) => call<void>("refresh_integration", { id }),
  /** The GitHub card is on screen: refetch that part if it is stale. */
  githubRefresh: (section: "pulse" | "activity") => call<void>("github_refresh", { section }),
  /** Opens the configured n8n instance in the browser. */
  openN8n: () => call<void>("open_n8n"),

  /** Tray → Pause. Stops the integration pollers, not just the island. */
  setPaused: (paused: boolean) => call<void>("set_paused", { paused }),

  // ── Global shortcuts ──────────────────────────────────────────────────────
  /** How each global shortcut went when Rust last registered them. */
  shortcutsStatus: () => call<ShortcutsReport>("shortcuts_status"),
  /** Lets go of every global shortcut while Settings records a new one. */
  shortcutsSuspend: (suspended: boolean) => call<void>("shortcuts_suspend", { suspended }),

  // ── Weekly recap ──────────────────────────────────────────────────────────
  /** Turns and decisions from `since` (Unix seconds) on, plus the recap prefs. */
  recapHistory: (since: number) => call<RecapHistory>("recap_history", { since: Math.floor(since) }),
  recapPrefs: () => call<RecapPrefs>("recap_prefs"),
  recapSetEnabled: (enabled: boolean) => call<void>("recap_set_enabled", { enabled }),
  recapSetHideProjects: (hide: boolean) => call<void>("recap_set_hide_projects", { hide }),
  /** `week` is the Monday (YYYY-MM-DD) the recap opened on its own for. */
  recapMarkShown: (week: string) => call<void>("recap_mark_shown", { week }),
  recapClear: () => call<void>("recap_clear"),
  /** Writes the PNG (a data URL) into Pictures or Downloads; returns its path. */
  recapSavePng: (data: string, week: string) => callOrThrow<string>("recap_save_png", { data, week }),
  /** Opens the folder of the image saved last. */
  recapRevealSaved: () => call<void>("recap_reveal_saved"),

  // ── Mochi on the desktop (src-tauri/src/desktop.rs) ───────────────────────
  desktopInfo: () => call<DesktopInfo>("desktop_mochi_info"),
  /** Dragged out of the island: (x, y) is the pointer in island-window coordinates. */
  desktopPickUp: (x: number, y: number) => call<boolean>("desktop_mochi_pick_up", { x, y }),
  /** Linux: the pointer moved during that drag (Windows carries him from Rust). */
  desktopCarry: (x: number, y: number) => call<void>("desktop_mochi_carry", { x, y }),
  desktopCarryEnd: (x: number, y: number) => call<void>("desktop_mochi_carry_end", { x, y }),
  /** A drag started on the desktop Mochi; resolves to his top-left corner. */
  desktopDragBegin: () => call<[number, number] | null>("desktop_mochi_drag_begin"),
  /** X11: top-left corner, physical pixels. */
  desktopDragMove: (x: number, y: number) => call<void>("desktop_mochi_drag_move", { x, y }),
  desktopDragEnd: (x: number, y: number) => call<void>("desktop_mochi_drag_end", { x, y }),
  /** From the island to his spot. False: no spot on any connected display. */
  desktopFlyOut: () => call<boolean>("desktop_mochi_fly_out"),
  /** To the island, then hidden. `forget`: he lives in the island again. */
  desktopFlyHome: (forget: boolean) => call<boolean>("desktop_mochi_fly_home", { forget }),
  /** Asleep, the cursor poll stops. */
  desktopSetAsleep: (asleep: boolean) => call<void>("desktop_mochi_set_asleep", { asleep }),
};

export type ShortcutStatus =
  | "active" | "off" | "inUse" | "duplicate" | "invalid"
  | "typesCharacter" | "unsupported" | "notPorted";

export interface ShortcutsReport {
  actions: { id: string; status: ShortcutStatus; typed?: string }[];
  /** "wayland" or "no-display" when no global shortcut can be registered. */
  blocked: string | null;
  /** `<executable> --shortcut`: append an action id for a desktop shortcut. */
  command: string;
}

/** How the desktop Mochi's window works here (platform::DesktopMode). */
export type DesktopMode = "poll" | "window" | "layer" | "off";

export interface DesktopInfo {
  mode: DesktopMode;
  /** He was on the desktop when the app last quit. */
  onDesktop: boolean;
}

/** An event for one window only (island ⇄ desktop Mochi). Never throws. */
export async function emitToWindow(label: string, event: string, payload?: unknown) {
  if (!IS_TAURI) return;
  try {
    await emitTo(label, event, payload);
  } catch (err) {
    console.error(`[novo] emit ${event} failed`, err);
  }
}

export interface IntegrationUpdate {
  id: string;
  data: Record<string, unknown>;
  error: string | null;
  event: { success: boolean; label: string; detail: string | null } | null;
}

export type ChatContext =
  | { kind: "file"; name: string; path: string }
  | { kind: "window"; appName: string; title: string; url?: string };

export interface ModelInfo {
  id: string;
  label: string;
}

export interface LocalServer {
  /** The address as it is stored. */
  url: string;
  models: string[];
  /** The address is this machine. */
  loopback: boolean;
}

export interface DroppedFile {
  name: string;
  path: string;
  size: number;
}

export interface HookStatus {
  installed: boolean;
  /** Coucou's status line relay (plan usage) is the status line in settings.json. */
  planRelayInstalled: boolean;
  settingsPath: string;
  hookPath: string;
  hookReady: boolean;
}

/** One agent other than Claude Code, as agents.rs reports it. */
export interface AgentHookStatus {
  /** The `--agent` name; its pill is `agent_<id>`. */
  id: string;
  name: string;
  installed: boolean;
  /** The file (or files, one per line) Coucou writes. */
  path: string;
  hookReady: boolean;
  /** The island can allow or deny this agent's permission requests. */
  approvals: boolean;
  /** What to do once it is written. */
  note: string;
}

export interface AgentHookPlan {
  diff: string;
  /** Where each existing file is copied first, one per line; "" when none. */
  backup: string;
  path: string;
  fingerprint: string;
}

export interface HookPreview {
  diff: string;
  backup: string;
  settingsPath: string;
  /** Hand back to hooksApply so only the reviewed diff is ever written. */
  fingerprint: string;
}

/** Same as `call`, but surfaces the error so the UI can show what went wrong. */
async function callOrThrow<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!IS_TAURI) throw new Error("not running inside Novo");
  return invoke<T>(cmd, args);
}

/** Novo credentials remain in Rust; errors cross this boundary by known code only. */
async function novoCall<T>(cmd:string,args?:Record<string,unknown>):Promise<T> {
  if(!IS_TAURI)throw safeNovoError({code:'demo'});
  try{return await invoke<T>(cmd,args);}
  catch(error){throw safeNovoError(error);}
}

export type BridgeEvent =
  | { name: "cursor"; payload: { x: number; y: number } }
  | { name: "tray"; payload: string }
  | { name: "hook"; payload: Record<string, unknown> }
  | { name: "screen-changed"; payload: null };

export interface DragDropPayload {
  type: "enter" | "over" | "drop" | "leave";
  paths?: string[];
}

interface WebView2Bridge {
  postMessageWithAdditionalObjects(message: unknown, objects: ArrayLike<unknown>): void;
}

/**
 * Files dragged onto the island. Only reaches us when the window takes the mouse.
 *
 * On Windows WebView2 takes the drop itself, as in Edge — Tauri's drop handling
 * never sees drags from the classic Explorer folder view (see
 * src-tauri/src/webview_drop.rs). Enter/over/leave come straight from the page;
 * the drop hands the File objects to Rust, which answers with their real paths
 * as a `file-drag` event. Elsewhere (Linux) Tauri's own drag events still do it.
 */
export async function onDragDrop(handler: (e: DragDropPayload) => void) {
  if (!IS_TAURI) return () => {};
  const webview = (window as unknown as { chrome?: { webview?: WebView2Bridge } }).chrome?.webview;
  if (!webview) {
    return getCurrentWebview().onDragDropEvent((event) => {
      handler(event.payload as DragDropPayload);
    });
  }
  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
  // dragenter/dragleave fire for every element crossed; only the outermost pair counts.
  let depth = 0;

  const onEnter = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (depth++ === 0) handler({ type: "enter" });
  };
  const onOver = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    // Without this WebView2 refuses the drop — or navigates to the file.
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    handler({ type: "over" });
  };
  const onLeave = (e: DragEvent) => {
    if (!hasFiles(e) || depth === 0) return;
    if (--depth === 0) handler({ type: "leave" });
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    depth = 0;
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) {
      handler({ type: "drop", paths: [] });
      return;
    }
    webview.postMessageWithAdditionalObjects("coucou-file-drop", files);
  };

  window.addEventListener("dragenter", onEnter);
  window.addEventListener("dragover", onOver);
  window.addEventListener("dragleave", onLeave);
  window.addEventListener("drop", onDrop);
  const unlisten = await listen<DragDropPayload>("file-drag", (e) => handler(e.payload));
  return () => {
    window.removeEventListener("dragenter", onEnter);
    window.removeEventListener("dragover", onOver);
    window.removeEventListener("dragleave", onLeave);
    window.removeEventListener("drop", onDrop);
    unlisten();
  };
}

export async function onEvent<T>(name: string, handler: (payload: T) => void) {
  if (!IS_TAURI) return () => {};
  return listen<T>(name, (e) => handler(e.payload));
}
