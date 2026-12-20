import { describe, it, expect } from "vitest";
import {
	NO_SOURCES_MARKER,
	createSourcesTransform,
	stripNoSourcesMarker,
} from "@/features/chat/lib/grounding";
import type { Source } from "@/features/chat/types";

const sources: Source[] = [{ documentId: "doc-1", name: "Policy.pdf", page: 1 }];

type TestChunk = { type: string; id?: string; delta?: string; data?: Source[] };

async function runTransform(deltas: string[]) {
	const chunks: TestChunk[] = [
		{ type: "text-start", id: "text-1" },
		...deltas.map((delta) => ({ type: "text-delta", id: "text-1", delta })),
		{ type: "text-end", id: "text-1" },
		{ type: "finish" },
	];
	const input = new ReadableStream<TestChunk>({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(chunk);
			controller.close();
		},
	});
	const transform = createSourcesTransform(sources) as unknown as TransformStream<
		TestChunk,
		TestChunk
	>;

	const output: TestChunk[] = [];
	const reader = input.pipeThrough(transform).getReader();
	for (let read = await reader.read(); !read.done; read = await reader.read()) {
		output.push(read.value);
	}

	return {
		text: output
			.filter((chunk) => chunk.type === "text-delta")
			.map((chunk) => chunk.delta)
			.join(""),
		sources: output.find((chunk) => chunk.type === "data-sources")?.data,
		lastType: output[output.length - 1].type,
	};
}

describe("stripNoSourcesMarker", () => {
	it("keeps grounded text untouched", () => {
		expect(stripNoSourcesMarker("Vacation is 25 days.")).toEqual({
			text: "Vacation is 25 days.",
			grounded: true,
		});
	});

	it("removes the leading marker and marks the answer as ungrounded", () => {
		expect(stripNoSourcesMarker(`${NO_SOURCES_MARKER}\n\nI don't know.`)).toEqual({
			text: "I don't know.",
			grounded: false,
		});
	});

	it("ignores a marker that is not at the start", () => {
		const text = `Answer ${NO_SOURCES_MARKER}`;
		expect(stripNoSourcesMarker(text)).toEqual({ text, grounded: true });
	});
});

describe("createSourcesTransform", () => {
	it("passes grounded text through and attaches sources before finish", async () => {
		const result = await runTransform(["Vacation ", "is 25 days."]);
		expect(result).toEqual({ text: "Vacation is 25 days.", sources, lastType: "finish" });
	});

	it("hides a marker split across deltas and sends empty sources", async () => {
		const result = await runTransform(["[[NO_", "SOURCES]]", "\n\n", "Не знаю"]);
		expect(result).toEqual({ text: "Не знаю", sources: [], lastType: "finish" });
	});

	it("flushes a held partial marker when the text ends", async () => {
		const result = await runTransform(["[[NO"]);
		expect(result).toEqual({ text: "[[NO", sources, lastType: "finish" });
	});
});
