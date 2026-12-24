/**
 * The official side-conversation backend forks at the latest stored event,
 * including a running turn, and renders in the host's Side chat tab.
 *
 * The official `@deepseek-ai/dsh-client-ui-sidechat` plugin is the product
 * backend now. Everything downstream of an entry point belongs to the host:
 * the child is a plain `origin: 'side'` fork, the host Chat composer drives
 * it, and the tab is the official plugin's tab (one tab per conversation,
 * listed in the host Session panel). This module detects the plugin, forks
 * the child, opens its tab and seeds the draft. The official renderer keeps
 * the composer visible for initial focus while inherited history loads.
 */
import type { Context } from '../../shared/context-types.ts';
/** The official side-conversation plugin's package id (its tab type id too). */
export declare const OFFICIAL_SIDECHAT_PLUGIN_ID = "@deepseek-ai/dsh-client-ui-sidechat";
/** The host resource address that opens one side conversation tab. */
export declare function officialSidechatAddress(childId: string): string;
/** One Remote result, structurally (the plugin never imports the Remote package). */
type RemoteResult<T> = {
    readonly ok: true;
    readonly value: T;
} | {
    readonly ok: false;
    readonly error: {
        readonly code?: string;
        readonly details?: {
            readonly sessionId?: string;
        };
    };
};
/** The `sidechat/fork` Remote method the official plugin mounts (alpha.4+). */
export type OfficialSidechatFork = (request: {
    sessionId: string;
    titlePrefix?: string;
}) => Promise<RemoteResult<{
    readonly sessionId: string;
}>>;
/** Bind or clear the official `sidechat/fork` Remote (called by the client entry). */
export declare function bindOfficialSidechatFork(fork: OfficialSidechatFork | undefined): void;
/**
 * Whether the official side-conversation plugin currently holds the host's
 * `sidechat` kind. Only then is the official engine offerable: the engine IS
 * that plugin's fork flow and tab, so offering it without the plugin would
 * promise a tab nothing can draw.
 * @param ctx - the client context.
 * @returns true while the official plugin's tab type is in force.
 */
export declare function officialSidechatInstalled(ctx: Context): boolean;
/** Whether the plugin should use the official engine for a new side chat. */
export declare function sidechatUsesOfficialEngine(ctx: Context): boolean;
/** A single guide tab owns its retry state. Never share it across tabs or Remote lifetimes. */
export interface SidechatAttempt {
    readonly source: string;
    pending: boolean;
    published?: {
        id: string;
        signal: AbortSignal;
    };
}
/** Fork once, then wait until the client can retain the published child. */
export declare function forkOfficialSidechat(ctx: Context, sessionId: string, draft?: string, attempt?: SidechatAttempt): Promise<string>;
export declare function openOfficialSidechat(ctx: Context, sessionId: string, draft?: string): Promise<string>;
/**
 * Resolve the conversation a new side chat forks from.
 *
 * Side conversations do not nest, and the Host refuses a side source. When an
 * entry point fires while a side conversation is the one on screen (the start
 * page card lives in that tab too), the source is therefore its parent — the
 * main conversation that lists it — not the side child.
 * @param ctx - the client context.
 * @param sessionId - the conversation the entry point saw on screen.
 * @returns the main conversation to fork from.
 */
export declare function sidechatSourceOf(ctx: Context, sessionId: string): string;
/**
 * Start a side conversation for a draft-bearing entry point (selection, clue,
 * rewrite, the hub's new button).
 *
 * There is ONE backend now: the official plugin's `sidechat.fork`. A
 * deployment without that plugin has no side conversations at all, and the
 * entry point's caller (the hub) offers the install action instead of falling
 * back to the retired subagent engine.
 * @param ctx - the client context.
 * @param sessionId - the conversation the entry point saw on screen.
 * @param text - the draft to pre-fill (empty opens an empty side chat).
 * @returns the forked child id.
 */
export declare function startSideConversation(ctx: Context, sessionId: string, text: string): Promise<string | undefined>;
export {};
