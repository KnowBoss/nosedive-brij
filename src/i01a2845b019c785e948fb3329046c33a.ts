import type { ActionCall } from "nosedive-core";
import { i92a1ead4aa815392802b2610833ed5b4 } from "./i92a1ead4aa815392802b2610833ed5b4.ts";

export async function i01a2845b019c785e948fb3329046c33a(call: ActionCall): Promise<void> {
	switch (call.usage) {
		case "u92a1ead4aa815392802b2610833ed5b4": // fixture [--threads <n>] [--messages <n>] [--long <n>] [--titled <n>] [--questions <n>] [--parked <n>] [--special <n>] [--efforts <n>] [--seed <n>] [--into <dir>] [--katy <dir>]
			return i92a1ead4aa815392802b2610833ed5b4(call.args, call.ctx);
		default:
			throw new Error(`fixture has no impl for ${call.usage}`);
	}
}
