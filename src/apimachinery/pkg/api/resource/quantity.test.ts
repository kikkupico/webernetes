import { describe, expect, it } from "vitest";

import { mustParse, parseQuantity } from "./quantity.js";

describe("Quantity", () => {
	it("prints the canonical form", () => {
		for (const [given, canonical] of [
			["0", "0"],
			["0Gi", "0"],
			[".", "0"],
			[".5", "500m"],
			["1.", "1"],
			["1000", "1k"],
			["1500", "1500"],
			["1500m", "1500m"],
			["2000m", "2"],
			["-2000m", "-2"],
			["1024Mi", "1Gi"],
			["1.5Gi", "1536Mi"],
			["0.5Ki", "512"],
			["1000Ki", "1000Ki"],
			["1e3", "1e3"],
			["1E3", "1e3"],
			["1E", "1E"],
			["0.1n", "1n"],
			["-0.1n", "-1n"],
		] as const) {
			expect(mustParse(given).toString()).toBe(canonical);
		}
	});

	it("refuses what is not a quantity", () => {
		for (const given of ["", "abc", "1x", "1KiB", "1K", "1 Gi", "1.2.3", "+", "m", "1e", "1ee3"]) {
			expect(parseQuantity(given)[1]).toBeInstanceOf(Error);
		}
	});

	it("rounds up to whole units and to thousandths", () => {
		expect(mustParse("100m").value()).toBe(1);
		expect(mustParse("100u").milliValue()).toBe(1);
		expect(mustParse("1k").milliValue()).toBe(1_000_000);
		expect(mustParse("8113624Ki").value()).toBe(8_308_350_976);
		expect(mustParse("100u").roundUpToMilli().toString()).toBe("1m");
	});

	it("adds and compares across suffixes", () => {
		expect(mustParse("500m").add(mustParse("1")).toString()).toBe("1500m");
		expect(mustParse("1Gi").add(mustParse("1Mi")).toString()).toBe("1025Mi");
		expect(mustParse("1k").cmp(mustParse("1000"))).toBe(0);
		expect(mustParse("1Ki").cmp(mustParse("1k"))).toBe(1);
	});
});
