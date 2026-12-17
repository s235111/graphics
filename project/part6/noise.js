export function sample(x, y, z) {
	let value = y;
	value += Math.sin(0.25 * x * Math.PI);
	value += Math.sin(1.00 * y * Math.PI);
	value += Math.sin(0.25 * z * Math.PI);
	value += Math.sin(x * Math.PI) * 0.25;
	value += Math.min(x * x + y * y + z * z - 16, 2);
	return value;
}
