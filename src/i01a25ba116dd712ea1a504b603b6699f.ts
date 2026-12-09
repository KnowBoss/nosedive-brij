import type { ActionCall } from "nosedive-core";
import { idadee164831f531886684684dfaeeafe } from "./idadee164831f531886684684dfaeeafe.ts";
import { ic998e147b385586fb2795d7d7e18573a } from "./ic998e147b385586fb2795d7d7e18573a.ts";

export async function i01a25ba116dd712ea1a504b603b6699f(call: ActionCall): Promise<void> {
	switch (call.usage) {
		case "udadee164831f531886684684dfaeeafe": // serve [--port <n>]
			return idadee164831f531886684684dfaeeafe(call.args, call.ctx);
		case "uc998e147b385586fb2795d7d7e18573a": // serve --foreground [--port <n>]
			return ic998e147b385586fb2795d7d7e18573a(call.args, call.ctx);
		default:
			throw new Error(`serve has no impl for ${call.usage}`);
	}
}
