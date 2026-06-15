// Mirror of agent src/lib/realtime/sequence.ts; keep in sync.
//
// Per-sender monotonic u32 sequence counter for canonical v1 frames.
//
// CB-03 §6: sequence starts at 1, increments per outbound frame, and
// resets to 1 on reconnect. One tracker per direction per connection.

export class SequenceTracker {
	private next = 1;

	/** Return the next sequence number and advance the counter. */
	take(): number {
		return this.next++;
	}

	/** Reset to 1. Call after a relay reconnect. */
	reset(): void {
		this.next = 1;
	}
}
