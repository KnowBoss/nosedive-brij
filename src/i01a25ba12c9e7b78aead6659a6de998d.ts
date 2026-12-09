import type { ActionCall } from "nosedive-core";
import { ib18aa3df4d7451ffa90353e6f4190b06 } from "./ib18aa3df4d7451ffa90353e6f4190b06.ts";

export async function i01a25ba12c9e7b78aead6659a6de998d(call: ActionCall): Promise<void> {
	switch (call.usage) {
		case "ub18aa3df4d7451ffa90353e6f4190b06": // status
			return ib18aa3df4d7451ffa90353e6f4190b06(call.args, call.ctx);
		default:
			throw new Error(`status has no impl for ${call.usage}`);
	}
}
