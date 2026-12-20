import type { InferUIMessageChunk } from "ai";
import type { ChatMessage, Source } from "@/features/chat/types";

type ChatChunk = InferUIMessageChunk<ChatMessage>;

/**
 * The model starts its reply with this marker when the answer is NOT backed by the
 * retrieved chunks (it doesn't know, it declined, or it answered from the file
 * inventory). The marker is never shown to the user and no source chips are attached.
 */
export const NO_SOURCES_MARKER = "[[NO_SOURCES]]";

export function stripNoSourcesMarker(text: string): { text: string; grounded: boolean } {
	const trimmed = text.trimStart();
	if (!trimmed.startsWith(NO_SOURCES_MARKER)) return { text, grounded: true };
	return { text: trimmed.slice(NO_SOURCES_MARKER.length).trimStart(), grounded: false };
}

/**
 * Hides the leading marker from the streamed text and emits the `data-sources` part
 * once the answer is complete (right before `finish`) — empty when ungrounded.
 */
export function createSourcesTransform(sources: Source[]) {
	let heldText = "";
	let isDecided = false;
	let isGrounded = true;
	let isTrimmingAfterMarker = false;

	return new TransformStream<ChatChunk, ChatChunk>({
		transform(chunk, controller) {
			if (chunk.type === "text-delta") {
				if (isDecided) {
					if (!isTrimmingAfterMarker) {
						controller.enqueue(chunk);
						return;
					}
					const delta = chunk.delta.trimStart();
					if (delta) {
						isTrimmingAfterMarker = false;
						controller.enqueue({ ...chunk, delta });
					}
					return;
				}

				heldText += chunk.delta;
				const candidate = heldText.trimStart();
				const couldBeMarker =
					candidate.length < NO_SOURCES_MARKER.length && NO_SOURCES_MARKER.startsWith(candidate);
				if (couldBeMarker) return;

				isDecided = true;
				const stripped = stripNoSourcesMarker(heldText);
				isGrounded = stripped.grounded;
				isTrimmingAfterMarker = !stripped.grounded && !stripped.text;
				if (stripped.text) controller.enqueue({ ...chunk, delta: stripped.text });
				return;
			}

			if (chunk.type === "text-end" && !isDecided) {
				isDecided = true;
				if (heldText) controller.enqueue({ type: "text-delta", id: chunk.id, delta: heldText });
			}

			if (chunk.type === "finish") {
				controller.enqueue({
					type: "data-sources",
					id: "sources",
					data: isGrounded ? sources : [],
				});
			}

			controller.enqueue(chunk);
		},
	});
}
