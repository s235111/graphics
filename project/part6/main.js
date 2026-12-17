import { add, flatten, length, lookAt, lookFromVectors, lookVectors, mat4, mult, normalize, perspective, scale, sizeof, subtract } from "../../MV.js";
import { generateMipmaps, numMipLevels } from "../../mipmap.js";

// Initialise WebGPU and canvas
const adapter = await navigator.gpu?.requestAdapter();
const device = await adapter?.requestDevice();
const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("webgpu");
const format = navigator.gpu.getPreferredCanvasFormat();
ctx.configure({ device, format });

// Create the shader module
const wgslPath = document.querySelector("link[type=\"text/wgsl\"]").href;
const code = await fetch(wgslPath).then(_ => _.text());
const module = device.createShaderModule({ code });

// Make a simple plane with texture coordinates
const ground = {
	vertices: new Float32Array([-9, -4, 9, 1, 9, -4, 9, 1, -9, -4, -9, 1, 9, -4, -9, 1]),
	normals: new Float32Array([0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0]),
	texcoords: new Float32Array([0, 3, 3, 3, 0, 0, 3, 0]),
	indices: new Uint32Array([0, 1, 2, 2, 1, 3]),
};

// Helper function for creating vertex buffers containing a single vector attribute
function createVertexBuffer(byteLength, dimensions, shaderLocation) {
	const buffer = device.createBuffer({
		size: byteLength,
		usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
	});

	const layout = {
		arrayStride: sizeof["vec" + dimensions],
		attributes: [{
			format: "float32x" + dimensions,
			offset: 0,
			shaderLocation: shaderLocation,
		}],
	};

	return [buffer, layout];
}

// Create the vertex buffers and their layout descriptors
const [positionBuffer, positionBufferLayout] = createVertexBuffer(ground.vertices.byteLength, 4, 0);
const [normalBuffer, normalBufferLayout] = createVertexBuffer(ground.normals.byteLength, 4, 1);
const [texcoordBuffer, texcoordBufferLayout] = createVertexBuffer(ground.texcoords.byteLength, 2, 2);

// Create the index buffer
const indexBuffer = device.createBuffer({
	size: ground.indices.byteLength,
	usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
});

// Write to all the buffers
device.queue.writeBuffer(positionBuffer, 0, ground.vertices);
device.queue.writeBuffer(normalBuffer, 0, ground.normals);
device.queue.writeBuffer(texcoordBuffer, 0, ground.texcoords);
device.queue.writeBuffer(indexBuffer, 0, ground.indices);

// Read the ground texture and write it to the GPU
async function loadTexture(path, mipmap) {
	const image = await fetch(path).then(_ => _.blob()).then(createImageBitmap);
	const texture = device.createTexture({
		size: image,
		format: "rgba8unorm",
		mipLevelCount: mipmap ? numMipLevels(image.width, image.height) : 1,
		usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
	});
	device.queue.copyExternalImageToTexture({ source: image }, { texture }, image);
	if (mipmap) generateMipmaps(device, texture);
	return texture;
}
async function loadMaterial(name, mipmap) {
	const path = "../../textures/" + name;
	const [diffuse, normal, arm] = await Promise.all(["diff", "nor", "arm"].map(_ => loadTexture(`${path}_${_}.png`, mipmap)));
	return { diffuse, normal, arm };
}
const groundTexture = await loadTexture("../../textures/xamp23.png", false);
const concreteMaterial = await loadMaterial("concrete_pavement_02", true);
const rockMaterial = await loadMaterial("rock_pitted_mossy", true);
const grassyRockMaterial = await loadMaterial("rocky_terrain_03", true);

// Create a sampler for the textures
const sampler = device.createSampler({
	addressModeU: "repeat",
	addressModeV: "repeat",
	magFilter: "linear",
	minFilter: "linear",
});

const shadowSampler = device.createSampler({ compare: "less", magFilter: "linear" });

// Create the render pipeline for the ground
const mainPipeline = device.createRenderPipeline({
	layout: "auto",
	vertex: { module, entryPoint: "main_vs", buffers: [positionBufferLayout, normalBufferLayout, texcoordBufferLayout] },
	fragment: { module, entryPoint: "main_fs", targets: [{ format }] },
	depthStencil: { depthWriteEnabled: true, depthCompare: "less", format: "depth24plus" },
	primitive: { topology: "triangle-list", cullMode: "back" },
});

// Create the render pipeline for the terrain
const terrainPipeline = device.createRenderPipeline({
	layout: "auto",
	vertex: { module, entryPoint: "terrain_vs", buffers: [positionBufferLayout, normalBufferLayout] },
	fragment: { module, entryPoint: "terrain_fs", targets: [{ format }] },
	depthStencil: { depthWriteEnabled: true, depthCompare: "less", format: "depth24plus" },
	primitive: { topology: "triangle-list", cullMode: "back" },
});

// Create the render pipeline for drawing shadows
const shadowPipeline = device.createRenderPipeline({
	layout: "auto",
	vertex: { module, entryPoint: "light_vs", buffers: [positionBufferLayout] },
	fragment: { module, entryPoint: "light_fs", targets: [] },
	depthStencil: { depthWriteEnabled: true, depthCompare: "less", format: "depth32float" },
	primitive: { topology: "triangle-list", cullMode: "back" },
});

// Create the projection matrices
const projection = perspective(90, canvas.width / canvas.height, 0.1, 32);
const lightProjection = perspective(90, 1, 0.1, 32);
// Convert the OpenGL-style projection matrix from MV.js to WebGPU-style
// This is equivalent to using the Mst as mentioned in the slides
for (let i = 0; i < 4; i++) projection[2][i] = (projection[2][i] + projection[3][i]) * 0.5;
for (let i = 0; i < 4; i++) lightProjection[2][i] = (lightProjection[2][i] + lightProjection[3][i]) * 0.5;

// Create the global uniform buffer
const uniformBuffer = device.createBuffer({
	size: 3 * sizeof["mat4"] + 2 * sizeof["vec4"],
	usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
});
// Everything else gets written with update() further down
device.queue.writeBuffer(uniformBuffer, 2 * sizeof["mat4"], flatten(projection));

// Create the uniform buffer for the ground
const groundUniformBuffer = device.createBuffer({
	size: sizeof["mat4"],
	usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
});
// The model matrix is just the identity matrix in this case
device.queue.writeBuffer(groundUniformBuffer, 0, flatten(mat4()));

// Create the depth texture
const depthTexture = device.createTexture({
	size: canvas,
	format: "depth24plus",
	usage: GPUTextureUsage.RENDER_ATTACHMENT,
});

// Create the shadow depth texture
const shadowTexture = device.createTexture({
	size: [1024, 1024],
	format: "depth32float",
	usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
});

// Create single pixel textures as defaults if the appropriate texture is unspecified
const whiteTexture = device.createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
const flatTexture = device.createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
device.queue.writeTexture({ texture: whiteTexture }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
device.queue.writeTexture({ texture: flatTexture }, new Uint8Array([128, 128, 255, 255]), { bytesPerRow: 4 }, [1, 1]);

function createBindGroups(modelUniformBuffer, material, pipeline) {
	const mainBindGroup = device.createBindGroup({
		layout: pipeline.getBindGroupLayout(0),
		entries: [
			{ binding: 0, resource: { buffer: uniformBuffer } },
			{ binding: 1, resource: { buffer: modelUniformBuffer } },
			{ binding: 2, resource: sampler },
			{ binding: 3, resource: (material.diffuse ?? whiteTexture).createView() },
			{ binding: 4, resource: (material.normal ?? flatTexture).createView() },
			{ binding: 5, resource: (material.arm ?? whiteTexture).createView() },
			{ binding: 6, resource: shadowSampler },
			{ binding: 7, resource: shadowTexture.createView() },
		],
	});

	const shadowBindGroup = device.createBindGroup({
		layout: shadowPipeline.getBindGroupLayout(0),
		entries: [
			{ binding: 0, resource: { buffer: uniformBuffer } },
			{ binding: 1, resource: { buffer: modelUniformBuffer } },
		],
	});

	return [mainBindGroup, shadowBindGroup];
}

// Define the bind groups
const [groundBindGroup, groundShadowBindGroup] = createBindGroups(groundUniformBuffer, concreteMaterial, mainPipeline);

// Create the worker used for mesh generation
const meshWorker = new Worker("./worker.js", { type: "module" });
const chunks = new Map();
const CHUNK_SIZE = 8;
meshWorker.addEventListener("message", e => {
	const { vertices, normals, indices, origin: [x, y, z] } = e.data;
	const chunkKey = `${x},${y},${z}`;
	const existingChunk = chunks.get(chunkKey);
	existingChunk?.positionBuffer?.destroy();
	existingChunk?.normalBuffer?.destroy();
	existingChunk?.indexBuffer?.destroy();
	existingChunk?.uniformBuffer?.destroy();
	const [positionBuffer, positionBufferLayout] = createVertexBuffer(vertices.byteLength, 4, 0);
	const [normalBuffer, normalBufferLayout] = createVertexBuffer(normals.byteLength, 4, 1);
	const indexBuffer = device.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
	const uniformBuffer = device.createBuffer({ size: sizeof["mat4"], usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
	device.queue.writeBuffer(positionBuffer, 0, vertices);
	device.queue.writeBuffer(normalBuffer, 0, normals);
	device.queue.writeBuffer(indexBuffer, 0, indices);
	device.queue.writeBuffer(uniformBuffer, 0, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]));
	const [bindGroup, shadowBindGroup] = createBindGroups(uniformBuffer, rockMaterial, terrainPipeline);
	chunks.set(chunkKey, {
		x, y, z, ready: true,
		vertices, normals, indices,
		positionBuffer, normalBuffer, indexBuffer, uniformBuffer,
		positionBufferLayout, normalBufferLayout,
		bindGroup, shadowBindGroup,
	});
	console.log(`Generated chunk at (${x}, ${y}, ${z}) with ${vertices.length} vertices`);
});

function render() {
	const encoder = device.createCommandEncoder();

	// Shadow pass
	const shadowPass = encoder.beginRenderPass({
		colorAttachments: [],
		depthStencilAttachment: {
			view: shadowTexture.createView(),
			depthLoadOp: "clear",
			depthStoreOp: "store",
			depthClearValue: 1.0,
		},
	});

	shadowPass.setPipeline(shadowPipeline);
	shadowPass.setVertexBuffer(0, positionBuffer);
	shadowPass.setIndexBuffer(indexBuffer, "uint32");

	shadowPass.setBindGroup(0, groundShadowBindGroup);
	shadowPass.drawIndexed(6);

	for (const chunk of chunks.values()) {
		if (!chunk.ready) continue;
		shadowPass.setVertexBuffer(0, chunk.positionBuffer);
		shadowPass.setIndexBuffer(chunk.indexBuffer, "uint32");
		shadowPass.setBindGroup(0, chunk.shadowBindGroup);
		shadowPass.drawIndexed(chunk.indices.length);
	}

	shadowPass.end();

	// Main pass
	const pass = encoder.beginRenderPass({
		colorAttachments: [{
			view: ctx.getCurrentTexture().createView(),
			loadOp: "clear",
			storeOp: "store",
			clearValue: { r: 0.3921, g: 0.5843, b: 0.9294, a: 1.0 },
		}],
		depthStencilAttachment: {
			view: depthTexture.createView(),
			depthLoadOp: "clear",
			depthStoreOp: "store",
			depthClearValue: 1.0,
		},
	});

	pass.setPipeline(mainPipeline);
	pass.setVertexBuffer(0, positionBuffer);
	pass.setVertexBuffer(1, normalBuffer);
	pass.setVertexBuffer(2, texcoordBuffer);
	pass.setIndexBuffer(indexBuffer, "uint32");

	pass.setBindGroup(0, groundBindGroup);
	pass.drawIndexed(6);

	for (const chunk of chunks.values()) {
		if (!chunk.ready) continue;
		pass.setPipeline(terrainPipeline);
		pass.setVertexBuffer(0, chunk.positionBuffer);
		pass.setVertexBuffer(1, chunk.normalBuffer);
		pass.setIndexBuffer(chunk.indexBuffer, "uint32");
		pass.setBindGroup(0, chunk.bindGroup);
		pass.drawIndexed(chunk.indices.length);
	}

	pass.end();

	// Submit everything to the GPU
	device.queue.submit([encoder.finish()]);
}

// Mesh resolution slider
const meshResolutionSlider = document.getElementById("meshres");
meshResolutionSlider.addEventListener("input", e => {
	//meshWorker.postMessage([-4, -4, -4, 8, Math.pow(2, -meshResolutionSlider.valueAsNumber)]);
});

// Camera controls
let yaw = 0;
let pitch = 0;
let cameraPos = [0, 0, 6];
const keys = { KeyW: "forward", KeyA: "left", KeyS: "back", KeyD: "right", Space: "up", ShiftLeft: "down" };
const keyStates = Object.fromEntries(Object.values(keys).map(key => [key, false]));
const sensitivitySlider = document.getElementById("sensitivity");
const speedSlider = document.getElementById("speed");
canvas.addEventListener("mousemove", e => {
	if (document.pointerLockElement !== canvas) return;
	const sensitivity = sensitivitySlider.valueAsNumber;
	yaw += e.movementX * sensitivity;
	pitch -= e.movementY * sensitivity;
	if (Math.abs(pitch) > 90) pitch = Math.sign(pitch) * 90;
});
canvas.addEventListener("click", e => {
	if (e.button !== 0) return;
	if (document.pointerLockElement === canvas) {
		document.exitPointerLock();
		navigator.keyboard?.unlock();
	} else {
		canvas.requestPointerLock();
		navigator.keyboard?.lock(Object.keys(keys));
	}
});
document.addEventListener("keydown", e => { if (keys[e.code]) { keyStates[keys[e.code]] = true; e.preventDefault(); } });
document.addEventListener("keyup", e => { if (keys[e.code]) { keyStates[keys[e.code]] = false; e.preventDefault(); } });


let rotation = 0;
const r = 16;
const ly = 4;
const TAU = 2 * Math.PI;
const rpmSlider = document.getElementById("light");
let generationTimer = 0;
function update(dt) {
	// Vector calculations for camera orientation and movement
	// Not having operator overloading in Javascript sucks...
	const [forward, right, up] = lookVectors(yaw, pitch);
	let movement = scale(keyStates.forward - keyStates.back, forward);
	movement = add(movement, scale(keyStates.right - keyStates.left, right));
	movement = add(movement, scale(keyStates.up - keyStates.down, [0, 1, 0]));
	if (length(movement) > 0) movement = normalize(movement);
	movement = scale(speedSlider.valueAsNumber * dt, movement);
	// Update the camera position and calculate the view matrix
	cameraPos = add(cameraPos, movement);
	const view = lookFromVectors(cameraPos, forward, right, up);
	// Update the point light position and calculate the light view-projection matrix
	rotation += rpmSlider.valueAsNumber / 60 * dt;
	const lx = Math.sin(rotation * TAU) * r;
	const lz = Math.cos(rotation * TAU) * r;
	const lightView = lookAt([lx, ly, lz], [0, 0, 0], [0, 1, 0]);
	const lightViewProj = flatten(mult(lightProjection, lightView));
	// Update everything on the GPU
	device.queue.writeBuffer(uniformBuffer, 0, lightViewProj);
	device.queue.writeBuffer(uniformBuffer, sizeof["mat4"], flatten(view));
	device.queue.writeBuffer(uniformBuffer, 3 * sizeof["mat4"], flatten([...cameraPos, 1]));
	device.queue.writeBuffer(uniformBuffer, 3 * sizeof["mat4"] + sizeof["vec4"], new Float32Array([lx, ly, lz, 1]));
	// Queue mesh generation
	generationTimer -= dt;
	if (generationTimer > 0) return;
	generationTimer = 1;
	const [cx, cy, cz] = cameraPos.map(_ => Math.floor(_ / CHUNK_SIZE) * CHUNK_SIZE);
	const meshScale = Math.pow(2, -meshResolutionSlider.valueAsNumber);
	const generationRadius = 3 * CHUNK_SIZE;
	for (let y = cy - generationRadius; y <= cy + generationRadius; y += CHUNK_SIZE) {
		for (let z = cz - generationRadius; z <= cz + generationRadius; z += CHUNK_SIZE) {
			for (let x = cx - generationRadius; x <= cx + generationRadius; x += CHUNK_SIZE) {
				const chunkKey = `${x},${y},${z}`;
				if (chunks.has(chunkKey) || y < -16 || y > 16) continue;
				chunks.set(chunkKey, { x, y, z, ready: false });
				meshWorker.postMessage([x, y, z, CHUNK_SIZE, meshScale]);
				console.log(`Queued chunk at (${x}, ${y}, ${z})`);
			}
		}
	}
	for (const [key, chunk] of chunks.entries()) {
		if (length(subtract(chunk.x, chunk.y, chunk.z, [cx, cy, cz])) <= generationRadius + 2 * CHUNK_SIZE) continue;
		chunk?.positionBuffer?.destroy();
		chunk?.normalBuffer?.destroy();
		chunk?.indexBuffer?.destroy();
		chunk?.uniformBuffer?.destroy();
		chunks.delete(key);
		console.log(`Deleted chunk at (${chunk.x}, ${chunk.y}, ${chunk.z})`);
	}
}

let lastTime = 0;
function animate(time) {
	update((time - lastTime) / 1000);
	lastTime = time;
	render();
	requestAnimationFrame(animate);
}
animate(0);
