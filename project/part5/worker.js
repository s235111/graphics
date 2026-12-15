import { sample } from "./noise.js";

addEventListener("message", e => {
	const mesh = buildMesh(...e.data);
	postMessage(mesh, { transfer: [mesh.vertices.buffer, mesh.normals.buffer] });
});

// Configurations taken from https://gist.github.com/dwilliamson/72c60fcd287a94867b4334b42a7888ad
const cubeConfigurations = `\
,380,910,938139,a21,01881a8a2823,0a29a0,23a38a89a,b32,82b028,12992b9b3930,1292b9b89,1b3ab1,0181a8ab8,30b09b9ab,ab99b8,8\
74,703407,497791710708,497917137,a21487,23aa37a74a40a01,49779a7a2720708,9a4a234a3437,83443242b4b7,b72742402,30849141242\
772b,12992442b4b7,83443141a4ab4b7,01a0a7ab7407,3089749b79ab,9749b79ab,459,905503538584,145041,843453513,5a44a2421419,19\
084585a8a33a2,5a4a24204,5a44a88a2823,b32594,90550252b5b8584,30bb04b45b51b12,12b1b4b84514,5a44ab4b3431419,019a45a84ab8,0\
4345a34a3ab,a45a84ab8,587985,905035375,081871751,371175,19229828727525a,9013a235a375,5a2528208758,3a235a375,b7227525929\
8283,0292b7927975,08372b712751,72b712751,831819b7a75a,b7aa75019,5a77ab083,5a77ab,6a5,380a56,a16610609695,a1661363868969\
5,256152,018815856862823,950560620,956963623893,2a33a535636b,6b55b858050252a,a1230939535bb56,12ab56b95b89,6b5b35315,150\
56b05b0b8,95005335636b,b56b95b89,54aa48a87a76,54aa40a03a37a76,495a10a08a86687,49516a176137,768862821815854,015054236376\
,954687608620,236637954,6b783282a8a44a5,b764a542a402,a12b76083495,6b7a12954,6b7348354315,014415b76,495830b76,54976b,96a\
469,84334636a3a9390,a16106046,4686a1861813,192942462,190438423462,042246,438423462,2a33a939434636b,90292a84b46b,a120b30\
6b046,84bb4612a,19414b46b31b,6b44b8190,0b306b046,6b44b8,7686a8a98,903936376a96,08118aa87a76,16a176137,627219729798,7633\
62901,687608620,236637,76ba32a83a98,90aa0276b,b7630812a,2a16b7,1933986b7,901b76,830b76,76b,7b6,78668060363b,7b6910,7866\
8969161363b,a6116717b1b2,23b78070171661a,b2772070979a7a6,23b8678a689a,367263,786806026,129926967973930,897912792726,a61\
671731,01881771a7a6,a67a707309a0,8678a689a,b4864b,3b0b60640,08118b1b6164149,3b6369649139,a6116414818b1b2,3b261a601640,b\
20b08a69649,49669a3b2,834324264,260064,830291249264,291249264,3181a6816864,61a601640,a69964308,49669a,65bb59b94b47,7849\
0393b9b55b6,65bb51b10b04b47,8475b653b513,5a6b21b19b97794,b238471905a6,5a627b247204,784b23a65,479973932926965,7840590650\
26,304347125265,125526847,a65794719731,5a6901847,307704a65,65a478,65b59b98b,3b00b99b6965,51610861868b,5b653b513,65a9219\
b298b,23b1905a6,08228b5a6,b23a65,832825265985,059065026,652251830,125526,83993165a,1905a6,830a65,65a,a7b57a,3b00ba0a505\
7078,95005707b0ba0a1,a13a3b958578,b27217157,b23180178157,20b095b05b57,95885723b,2a3a53573,2a5258578028,2a1509530573,785\
5892a1,153357,180178157,509530573,958857,54a48a8ba,40503b50b5ba,5498108a18ba,3b11ba495,b21b141548b4,541140b23,b28820549\
,b23954,2a33a88a5854,4a542a402,083954a12,a12954,348354315,014415,495083,549,4797b9ba9,478b03b90ba9,a10a07047ba7,a1bb134\
78,19229bb94b47,84701923b,27b247204,7843b2,73432a43a4a9,2a00a9784,470073a12,847a12,794719731,901847,470073,847,8b99ba,b\
03b90ba9,8108a18ba,a1bb13,9219b298b,01923b,08228b,b23,a32a83a98,90aa02,30812a,a12,193398,901,830,\
`.split(",").map(_ => Array.from(_, _ => parseInt(_, 16)));

//     v7 ────e6──── v6
//     /│           /│
//   e7 │         e5 │
//   / e11        / e10
// v4 ────e4──── v5  │
//  │   │        │   │
//  │  v3 ────e2─│── v2
// e8  /         e9 /
//  │ e3         │ e1
//  │/           │/
// v0 ────e0──── v1
const edgeCorners = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

function buildMesh(ox, oy, oz, size, scale) {
	const _edges = new Map();
	const _vertices = [];
	const _normals = [];
	const _indices = [];
	const stride = size / scale;
	const stride1 = stride + 1;
	for (let y = 0; y < stride; y++) {
		for (let z = 0; z < stride; z++) {
			for (let x = 0; x < stride; x++) {
				const x0 = x * scale, y0 = y * scale, z0 = z * scale;
				const x1 = x0 + scale, y1 = y0 + scale, z1 = z0 + scale;
				const cubeCorners = [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]];
				const samples = cubeCorners.map(([x, y, z]) => sample(x + ox, y + oy, z + oz));
				const configuration = samples.reduce((c, s, i) => c | ((s < 0) << i), 0);
				for (const edge of cubeConfigurations[configuration]) {
					const axis = edge < 8 ? edge & 1 : 2;
					const axisEdge = edge < 8 ? edge >> 1 : edge - 8;
					let [perp1, perp2, along] = [[z, y, x], [x, y, z], [x, z, y]][axis];
					perp1 += ((axisEdge + 1) >> (edge >= 8)) & 1;
					perp2 += ((axisEdge >> 1) + (edge >= 8)) & 1;
					const edgeIndex = perp1 + stride1 * (perp2 + stride1 * (along + stride * axis));
					if (_edges.has(edgeIndex)) {
						_indices.push(_edges.get(edgeIndex));
						continue;
					}
					_edges.set(edgeIndex, _vertices.length / 4);
					_indices.push(_vertices.length / 4);
					const [a, b] = edgeCorners[edge];
					const [ax, ay, az] = cubeCorners[a];
					const [bx, by, bz] = cubeCorners[b];
					const sa = samples[a];
					const sb = samples[b];
					const t = sa / (sa - sb);
					const vx = ax + t * (bx - ax);
					const vy = ay + t * (by - ay);
					const vz = az + t * (bz - az);
					_vertices.push(vx, vy, vz, 1);
				}
			}
		}
	}
	for (let i = 0; i < _vertices.length;) {
		let [ax, ay, az, , bx, by, bz, , cx, cy, cz] = _vertices.slice(i, i += 12);
		ax -= cx, ay -= cy, az -= cz;
		bx -= cx, by -= cy, bz -= cz;
		let nx = ay * bz - az * by;
		let ny = az * bx - ax * bz;
		let nz = ax * by - ay * bx;
		const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
		nx /= length, ny /= length, nz /= length;
		_normals.push(nx, ny, nz, 0, nx, ny, nz, 0, nx, ny, nz, 0);
	}
	const vertices = new Float32Array(_vertices);
	const normals = new Float32Array(_normals);
	const indices = new Uint32Array(_indices);
	return { vertices, normals, indices, origin: [ox, oy, oz] };
}
