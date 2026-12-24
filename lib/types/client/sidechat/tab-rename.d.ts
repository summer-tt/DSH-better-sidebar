/** Share the official Rename action between the side conversation tab menu and double-click. */
import type { Context } from '../../shared/context-types.ts';
/** Register only while the host provides the shared menu and permission services. */
export declare function registerSidechatTabRename(ctx: Context): () => Promise<void>;
