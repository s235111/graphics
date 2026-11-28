// Code to convert format from https://gist.github.com/dwilliamson/72c60fcd287a94867b4334b42a7888ad
// Paste only the array into a devtools console and then run everything here

//          Mine                     Theirs
//     v7 ────e6──── v6          v6 ────e6──── v7
//     /│           /│           /│           /│
//   e7 │         e5 │        e11 │        e10 │
//   / e11        / e10        /  e7        /  e5
// v4 ────e4──── v5  │       v2 ────e2──── v3  │
//  │   │        │   │        │   │        │   │
//  │  v3 ────e2─│── v2       │  v4 ────e4─│── v5
// e8  /         e9 /        e3  /         e1 /
//  │ e3         │ e1         │ e8         │ e9
//  │/           │/           │/           │/
// v0 ────e0──── v1          v0 ────e0──── v1
const vertMap = [0, 1, 5, 4, 2, 3, 7, 6];
const edgeMap = [0, 9, 4, 8, 2, 10, 6, 11, 3, 1, 5, 7];

const original = $_.map(_ => _.slice(0, -1));
const mapped = edgesMapped.map((_, i) => {
	let k = 0;
	for (let j = 0; j < 8; j++) {
		if (i & (1 << j)) continue;
		k |= 1 << vertMap[j];
	}
	return original[k].map(_ => edgeMap[_]);
});

const str = mapped.map(_ => _.map(_ => _.toString(16)).join("")).join(",");
let wrappedStr = "";
for (let i = 0; i < str.length;) {
	wrappedStr += str.slice(i, i += 119) + "\\\n";
}
wrappedStr = wrappedStr.slice(0, -1);
