import type { ActionCall } from "nosedive-core";
import { ie7fce899137558dcbcc27fdb884b83f1 } from "./ie7fce899137558dcbcc27fdb884b83f1.ts";

export async function i01a25ba129dd73a683bc79fc700db339(call: ActionCall): Promise<void> {
	switch (call.usage) {
		case "ue7fce899137558dcbcc27fdb884b83f1": // stop
			return ie7fce899137558dcbcc27fdb884b83f1(call.args, call.ctx);
		default:
			throw new Error(`stop has no impl for ${call.usage}`);
	}
}
