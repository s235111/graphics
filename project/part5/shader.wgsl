const TAU = 6.283185307179586;

struct Uniforms {
	lightViewProj: mat4x4f,
	view: mat4x4f,
	proj: mat4x4f,
	eye_pos: vec4f,
	light_pos: vec4f,
}
struct ModelUniforms {
	transform: mat4x4f,
}
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<uniform> model: ModelUniforms;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var diffuseTexture: texture_2d<f32>;
@group(0) @binding(4) var normalTexture: texture_2d<f32>;
@group(0) @binding(5) var armTexture: texture_2d<f32>;
@group(0) @binding(6) var shadowSampler: sampler_comparison;
@group(0) @binding(7) var shadowTexture: texture_depth_2d;

const Le = vec3f(0.75);
const La = vec3f(0.25);
const ks = vec3f(0.25);

fn shadowSample(world_pos: vec4f) -> f32 {
	// Sample the shadow map for light visibility using PCF
	var shadow_pos = u.lightViewProj * world_pos;
	shadow_pos /= shadow_pos.w;
	let shadow_coord = vec2f(shadow_pos.x * 0.5 + 0.5, shadow_pos.y * -0.5 + 0.5);
	var visibility = 0.0;
	let texel_size = 1.0 / vec2f(textureDimensions(shadowTexture));
	for (var y = -1.5; y <= 1.5; y += 1.0) {
		for (var x = -1.5; x <= 1.5; x += 1.0) {
			let sample_coord = shadow_coord + vec2f(x, y) * texel_size;
			visibility += textureSampleCompareLevel(shadowTexture, shadowSampler, sample_coord, shadow_pos.z - 0.001);
		}
	}
	visibility *= 0.0625;
	return visibility;
}

struct VSOut {
	@builtin(position) pos: vec4f,
	@location(0) world_pos: vec4f,
	@location(1) world_normal: vec4f,
	@location(2) texcoord: vec2f,
}

@vertex
fn main_vs(@location(0) pos: vec4f, @location(1) normal: vec4f, @location(2) texcoord: vec2f) -> VSOut {
	// Get the model vectors in world space
	let world_pos = model.transform * pos;
	let world_normal = model.transform * normal;

	// Output the results for the fragment shader
	var out: VSOut;
	out.pos = u.proj * u.view * world_pos;
	out.world_pos = world_pos;
	out.world_normal = world_normal;
	out.texcoord = texcoord;
	return out;
}

@fragment
fn main_fs(@location(0) world_pos: vec4f, @location(1) world_normal: vec4f, @location(2) texcoord: vec2f) -> @location(0) vec4f {
	// Sample the shadow map for light visibility using PCF
	var visibility = shadowSample(world_pos);

	// Renormalise the normal
	let normal = normalize(world_normal);

	// Calculate the needed vectors
	let ωi = normalize(u.light_pos - world_pos);
	//let ωr = reflect(ωi, normal);
	let ωo = normalize(world_pos - u.eye_pos);
	let ωh = normalize(ωi - ωo);

	// Sample the textures and calculate their corresponding values
	let kd = textureSample(diffuseTexture, samp, texcoord).rgb;
	let ka = kd;
	let norm = textureSample(normalTexture, samp, texcoord).rgb * 2 - 1;
	let arm = textureSample(armTexture, samp, texcoord).rgb;
	visibility *= arm.r;
	let s = exp2(3 - arm.g);

	// Calculate the lighting values
	let Li = visibility * Le;
	let Lrd = kd * Li * max(dot(normal, ωi), 0.0);
	let Lra = ka * La;
	//let Lrs = ks * Li * pow(max(dot(ωr, ωo), 0), s);
	let Lrs = ks * Li * pow(max(dot(ωh, normal), 0), s);
	let Lo = Lrd + Lrs + Lra;

	// Use the result as the final colour
	return vec4f(Lo, 1.0);
}

struct TerrainVSOut {
	@builtin(position) pos: vec4f,
	@location(0) world_pos: vec4f,
	@location(1) world_normal: vec4f,
}

@vertex
fn terrain_vs(@location(0) pos: vec4f, @location(1) normal: vec4f) -> TerrainVSOut {
	// Get the model vectors in world space
	let world_pos = model.transform * pos;
	let world_normal = model.transform * normal;

	// Output the results for the fragment shader
	var out: TerrainVSOut;
	out.pos = u.proj * u.view * world_pos;
	out.world_pos = world_pos;
	out.world_normal = world_normal;
	return out;
}

fn triplanarBlendFactors(world_normal: vec3f) -> vec3f {
	var factors = world_normal;
	factors *= factors;
	factors *= factors;
	factors *= factors;
	factors /= factors.x + factors.y + factors.z;
	return factors;
}

fn triplanarSample(texture: texture_2d<f32>, samp: sampler, world_pos: vec4f, world_normal: vec3f, blend_factors: vec3f) -> vec4f {
	let side = sign(world_normal);
	let axes = mat3x4f(
		textureSample(texture, samp, world_pos.zy * vec2f(-side.x, -1)),
		textureSample(texture, samp, world_pos.xz * vec2f(1, side.y)),
		textureSample(texture, samp, world_pos.xy * vec2f(side.z, -1)),
	);
	return axes * blend_factors;
}

fn textureSampleNormal(texture: texture_2d<f32>, samp: sampler, world_pos: vec3f, world_normal: vec3f, orientation: mat3x3f) -> vec3f {
	let texcoord = (orientation * world_pos).xy;
	let surface_normal = textureSample(texture, samp, vec2f(texcoord.x, -texcoord.y)).rgb * 2 - 1;
	let local_z = orientation * world_normal;
	let local_x = normalize(vec3f(local_z.z, 0, -local_z.x));
	let local_y = cross(local_z, local_x);
	let local_direction = mat3x3f(local_x, local_y, local_z);
	return transpose(orientation) * local_direction * surface_normal;
}

fn triplanarSampleNormal(texture: texture_2d<f32>, samp: sampler, world_pos: vec4f, world_normal: vec3f, blend_factors: vec3f) -> vec4f {
	let side = sign(world_normal);
	let axes = mat3x3f(
		textureSampleNormal(texture, samp, world_pos.xyz, world_normal, mat3x3f(0, 0, side.x, 0, 1, 0, -side.x, 0, 0)),
		textureSampleNormal(texture, samp, world_pos.xyz, world_normal, mat3x3f(1, 0, 0, 0, 0, side.y, 0, -side.y, 0)),
		textureSampleNormal(texture, samp, world_pos.xyz, world_normal, mat3x3f(side.z, 0, 0, 0, 1, 0, 0, 0, side.z)),
	);
	return vec4f(normalize(axes * blend_factors), 0.0);
}

@fragment
fn terrain_fs(@location(0) world_pos: vec4f, @location(1) world_normal: vec4f) -> @location(0) vec4f {
	// Sample the shadow map for light visibility using PCF
	var visibility = shadowSample(world_pos);

	// Renormalise the normal
	let flat_normal = normalize(world_normal);

	// Calculate the needed vectors
	let ωi = normalize(u.light_pos - world_pos);
	//let ωr = reflect(ωi, normal);
	let ωo = normalize(world_pos - u.eye_pos);
	let ωh = normalize(ωi - ωo);

	// Sample the textures using triplanar mapping and calculate their corresponding values
	let blend_factors = triplanarBlendFactors(flat_normal.xyz);
	let sample_pos = world_pos * 0.5;
	let kd = triplanarSample(diffuseTexture, samp, sample_pos, flat_normal.xyz, blend_factors).rgb;
	let ka = kd;
	let normal = triplanarSampleNormal(normalTexture, samp, sample_pos, flat_normal.xyz, blend_factors);
	let arm = triplanarSample(armTexture, samp, sample_pos, flat_normal.xyz, blend_factors).rgb;
	visibility *= arm.r;
	let s = exp2(4 - 2 * arm.g);

	// Calculate the lighting values
	let Li = visibility * Le;
	let Lrd = kd * Li * max(dot(normal, ωi), 0.0);
	let Lra = ka * La;
	//let Lrs = ks * Li * pow(max(dot(ωr, ωo), 0), s);
	let Lrs = ks * Li * pow(max(dot(ωh, normal), 0), s);
	let Lo = Lrd + Lrs + Lra;

	// Use the result as the final colour
	return vec4f(Lo, 1.0);
}

@vertex
fn light_vs(@location(0) pos: vec4f) -> @builtin(position) vec4f {
	return u.lightViewProj * model.transform * pos;
}

@fragment
fn light_fs() {}
