/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
type Format = "DecimalExponent" | "BinarySI" | "DecimalSI";

const nano = 1_000_000_000n;
const decimalSuffixes = ["n", "u", "m", "", "k", "M", "G", "T", "P", "E"];
const binarySuffixes = ["", "Ki", "Mi", "Gi", "Ti", "Pi", "Ei"];

// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go ErrFormatWrong.
export const errFormatWrong = new Error(
	"quantities must match the regular expression '^([+-]?[0-9.]+)([eEinumkKMGTP]*[-+]?[0-9]*)$'",
);

function divideRoundingAwayFromZero(value: bigint, by: bigint): bigint {
	const quotient = value / by;
	if (value % by === 0n) {
		return quotient;
	}
	return value > 0n ? quotient + 1n : quotient - 1n;
}

/**
 * A fixed-point number of a resource, such as "500m" CPUs or "1Gi" of memory.
 * Upstream keeps an int64 or an arbitrary-precision decimal; nothing smaller
 * than a nano-unit is kept there, so a count of nano-units holds the same here.
 */
// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go Quantity.
export class Quantity {
	constructor(
		private readonly nanos: bigint,
		private readonly format: Format,
	) {}

	// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go Quantity.Sign.
	sign(): -1 | 0 | 1 {
		return this.nanos === 0n ? 0 : this.nanos > 0n ? 1 : -1;
	}

	// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go Quantity.Cmp.
	cmp(other: Quantity): -1 | 0 | 1 {
		return this.nanos === other.nanos ? 0 : this.nanos > other.nanos ? 1 : -1;
	}

	// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go Quantity.Add.
	add(other: Quantity): Quantity {
		return new Quantity(this.nanos + other.nanos, this.nanos === 0n ? other.format : this.format);
	}

	/** The amount in whole units, rounded up. */
	// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go Quantity.Value.
	value(): number {
		return Number(divideRoundingAwayFromZero(this.nanos, nano));
	}

	/** The amount in thousandths, rounded up. */
	// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go Quantity.MilliValue.
	milliValue(): number {
		return Number(divideRoundingAwayFromZero(this.nanos, nano / 1000n));
	}

	/** Drops what is smaller than a thousandth, rounding up. */
	// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go Quantity.RoundUp(Milli).
	roundUpToMilli(): Quantity {
		const milli = nano / 1000n;
		return new Quantity(divideRoundingAwayFromZero(this.nanos, milli) * milli, this.format);
	}

	// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go Quantity.CanonicalizeBytes.
	toString(): string {
		if (this.nanos === 0n) {
			return "0";
		}
		const size = this.nanos < 0n ? -this.nanos : this.nanos;
		if (this.format === "BinarySI" && size >= 1024n * nano) {
			let number = divideRoundingAwayFromZero(this.nanos, nano);
			let power = 0;
			while (number % 1024n === 0n && power < binarySuffixes.length - 1) {
				number /= 1024n;
				power++;
			}
			return `${number}${binarySuffixes[power]}`;
		}
		let number = this.nanos;
		let power = 0;
		while (number % 1000n === 0n && power < decimalSuffixes.length - 1) {
			number /= 1000n;
			power++;
		}
		if (this.format === "DecimalExponent") {
			const exponent = power * 3 - 9;
			return exponent === 0 ? `${number}` : `${number}e${exponent}`;
		}
		return `${number}${decimalSuffixes[power]}`;
	}
}

// Models staging/src/k8s.io/apimachinery/pkg/api/resource/suffix.go suffixHandler.interpret.
function interpretSuffix(
	suffix: string,
): { numerator: bigint; denominator: bigint; format: Format } | undefined {
	const binary = binarySuffixes.indexOf(suffix);
	if (binary > 0) {
		return { numerator: 1024n ** BigInt(binary), denominator: 1n, format: "BinarySI" };
	}
	const decimal = decimalSuffixes.indexOf(suffix);
	const exponent = decimal >= 0 ? decimal * 3 - 9 : Number(/^[eE]([-+]?\d+)$/.exec(suffix)?.[1]);
	if (!Number.isInteger(exponent) || Math.abs(exponent) > 100) {
		return undefined;
	}
	return {
		numerator: exponent > 0 ? 10n ** BigInt(exponent) : 1n,
		denominator: exponent < 0 ? 10n ** BigInt(-exponent) : 1n,
		format: decimal >= 0 ? "DecimalSI" : "DecimalExponent",
	};
}

// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go ParseQuantity.
export function parseQuantity(
	str: string,
): [quantity: Quantity, err: undefined] | [quantity: undefined, err: Error] {
	const match = /^([+-]?)(\d*)(?:\.(\d*))?([^\d.].*)?$/.exec(str);
	if (!str || !match) {
		return [undefined, errFormatWrong];
	}
	const [, sign = "", whole = "", fraction, suffix = ""] = match;
	if (whole === "" && fraction === undefined) {
		return [undefined, errFormatWrong];
	}
	const scale = interpretSuffix(suffix);
	if (!scale) {
		return [undefined, errFormatWrong];
	}
	const digits = BigInt(`0${whole}${fraction ?? ""}`) * (sign === "-" ? -1n : 1n);
	const nanos = divideRoundingAwayFromZero(
		digits * scale.numerator * nano,
		scale.denominator * 10n ** BigInt(fraction?.length ?? 0),
	);
	return [new Quantity(nanos, scale.format), undefined];
}

// Models staging/src/k8s.io/apimachinery/pkg/api/resource/quantity.go MustParse.
export function mustParse(str: string): Quantity {
	const [quantity, err] = parseQuantity(str);
	if (err) {
		throw new Error(`cannot parse '${str}': ${err.message}`);
	}
	return quantity;
}
