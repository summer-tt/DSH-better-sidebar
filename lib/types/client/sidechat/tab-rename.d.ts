/** Offer the official Session panel's Rename action on the clicked side conversation tab. */
import type { Context } from '../../shared/context-types.ts';
/** Register only while the host provides the shared menu and permission services. */
export declare function registerSidechatTabRename(ctx: Context): () => Promise<void>;
