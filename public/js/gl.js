// WebGL2 plumbing: an additive light layer in HDR, a bloom chain, and the final
// composite over the graded webcam picture. Knows nothing about strings or hands.

const QUAD = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;

const LIGHT_VERTEX = `#version 300 es
layout(location = 0) in vec4 place; // x, y in stage pixels, u, v across the shape
layout(location = 1) in vec4 light; // rgb, falloff
uniform vec2 stage;
out vec2 at;
out vec4 glow;
void main() {
  at = place.zw;
  glow = light;
  gl_Position = vec4(place.x / stage.x * 2.0 - 1.0, 1.0 - place.y / stage.y * 2.0, 0.0, 1.0);
}`;

const LIGHT_FRAGMENT = `#version 300 es
precision highp float;
in vec2 at;
in vec4 glow;
out vec4 color;
void main() {
  float d = length(at);
  color = vec4(glow.rgb * exp(-d * d * glow.a) * smoothstep(1.0, 0.6, d), 1.0);
}`;

const DOWN = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D source;
uniform vec2 texel;
out vec4 color;
void main() {
  vec3 sum = texture(source, uv).rgb * 4.0;
  for (int i = 0; i < 4; i++) sum += texture(source, uv + texel * vec2(i % 2 * 2 - 1, i / 2 * 2 - 1)).rgb;
  color = vec4(sum / 8.0, 1.0);
}`;

const UP = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D source;
uniform vec2 texel;
out vec4 color;
void main() {
  vec3 sum = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    sum += texture(source, uv + texel * vec2(x, y)).rgb * float((2 - abs(x)) * (2 - abs(y)));
  color = vec4(sum / 16.0, 1.0);
}`;

const COMPOSITE = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D video, light, bloom, ambient;
uniform vec2 crop; // visible part of the camera picture
uniform float hasVideo, dim, seed;
out vec4 color;
float noise(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
void main() {
  vec2 cam = (vec2(1.0 - uv.x, 1.0 - uv.y) - 0.5) * crop + 0.5; // mirrored
  vec3 v = texture(video, cam).rgb * hasVideo;
  float luma = dot(v, vec3(0.2126, 0.7152, 0.0722));
  v = mix(vec3(luma), v, 0.82);
  v *= mix(vec3(0.86, 0.95, 1.12), vec3(1.05, 1.0, 0.94), smoothstep(0.0, 0.7, luma)); // cool shadows, warm skin
  vec2 c = uv - 0.5;
  float vignette = 1.0 - 1.1 * dot(c, c);
  // The strings light the room: the wide bloom brightens the picture itself.
  v *= dim * vignette + 0.8 * texture(ambient, uv).rgb;
  vec3 l = texture(light, uv).rgb + texture(bloom, uv).rgb * 0.22;
  l = 1.0 - exp(-l);
  color = vec4(v * (1.0 - l) + l + (noise(gl_FragCoord.xy) - 0.5) / 200.0, 1.0);
}`;

const LABEL_VERTEX = `#version 300 es
uniform vec4 box; // x, y, width, height in stage pixels
uniform vec2 stage;
out vec2 uv;
void main() {
  uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 p = (box.xy + uv * box.zw) / stage;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;

const LABEL_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D source;
uniform float alpha;
out vec4 color;
void main() { color = texture(source, uv) * alpha; }`;

const FLOATS = 8;
const LEVELS = 6;

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = (this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' }));
    if (!gl) throw new Error('WebGL2 is not available');
    gl.getExtension('EXT_color_buffer_float');
    this.programs = {
      light: this.program(LIGHT_VERTEX, LIGHT_FRAGMENT),
      down: this.program(QUAD, DOWN),
      up: this.program(QUAD, UP),
      composite: this.program(QUAD, COMPOSITE),
      label: this.program(LABEL_VERTEX, LABEL_FRAGMENT),
    };
    this.vertices = new Float32Array(FLOATS * 120000);
    this.used = 0;
    this.buffer = gl.createBuffer();
    this.lightArray = gl.createVertexArray();
    this.emptyArray = gl.createVertexArray();
    gl.bindVertexArray(this.lightArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.vertices.byteLength, gl.DYNAMIC_DRAW);
    for (const i of [0, 1]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, FLOATS * 4, i * 16);
    }
    this.front = this.texture();
    this.back = this.texture();
    this.targets = [];
    this.labels = new Map();
    this.videoAspect = 0;
  }

  program(vertex, fragment) {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(program, i);
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  }

  texture() {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  resize(width, height) {
    const { gl } = this;
    Object.assign(this.canvas, { width, height });
    for (const { texture, frame } of this.targets) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(frame);
    }
    this.targets = Array.from({ length: LEVELS + 1 }, (_, level) => {
      const size = { width: Math.ceil(width / 2 ** level), height: Math.ceil(height / 2 ** level) };
      const texture = this.texture();
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, size.width, size.height);
      const frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { texture, frame, ...size };
    });
  }

  // The new camera picture waits in the back texture until its hands are known,
  // so light and fingers never drift apart.
  uploadVideo(video) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.back);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    this.backAspect = video.videoWidth / video.videoHeight;
  }

  showVideo() {
    [this.front, this.back] = [this.back, this.front];
    this.videoAspect = this.backAspect;
  }

  // Fraction of the camera picture that is visible: it always covers the stage.
  crop(aspect = this.videoAspect) {
    const ratio = this.canvas.width / this.canvas.height / (aspect || 1);
    return ratio < 1 ? [ratio, 1] : [1, 1 / ratio];
  }

  // --- light shapes --------------------------------------------------------------

  vertex(x, y, u, v, [r, g, b], gain, falloff) {
    if (this.used + FLOATS > this.vertices.length) return;
    this.vertices.set([x, y, u, v, r * gain, g * gain, b * gain, falloff], this.used);
    this.used += FLOATS;
  }

  dot(x, y, radius, color, gain, falloff = 5) {
    for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [-1, 1], [1, -1], [1, 1]])
      this.vertex(x + u * radius, y + v * radius, u, v, color, gain, falloff);
  }

  // points: [{ x, y, gain, width }]; one continuous band without beads at the joints.
  ribbon(points, color, gain, width, falloff = 5) {
    const edges = points.map((p, i) => {
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(points.length - 1, i + 1)];
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const half = width * (p.width ?? 1);
      return { nx: (-(b.y - a.y) / length) * half, ny: ((b.x - a.x) / length) * half };
    });
    for (let i = 0; i + 1 < points.length; i++) {
      for (const [k, v] of [[i, -1], [i, 1], [i + 1, -1], [i + 1, -1], [i, 1], [i + 1, 1]]) {
        const p = points[k];
        this.vertex(p.x + edges[k].nx * v, p.y + edges[k].ny * v, 0, v, color, gain * (p.gain ?? 1), falloff);
      }
    }
  }

  // --- frame -----------------------------------------------------------------------

  pass({ program, uniforms }, target, textures) {
    const { gl } = this;
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.frame ?? null);
    gl.viewport(0, 0, target?.width ?? this.canvas.width, target?.height ?? this.canvas.height);
    Object.entries(textures).forEach(([name, texture], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(uniforms[name], unit);
    });
    gl.activeTexture(gl.TEXTURE0);
    return uniforms;
  }

  // labels: [{ key, picture, x, y, alpha }], pictures are canvases cached by key.
  render(labels, dim) {
    const { gl, programs, targets } = this;
    const stage = [this.canvas.width, this.canvas.height];

    gl.bindVertexArray(this.lightArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.vertices, 0, this.used);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    let uniforms = this.pass(programs.light, targets[0], {});
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uniforms.stage, ...stage);
    gl.drawArrays(gl.TRIANGLES, 0, this.used / FLOATS);
    this.used = 0;

    gl.bindVertexArray(this.emptyArray);
    gl.disable(gl.BLEND);
    for (let i = 1; i <= LEVELS; i++) {
      uniforms = this.pass(programs.down, targets[i], { source: targets[i - 1].texture });
      gl.uniform2f(uniforms.texel, 1 / targets[i - 1].width, 1 / targets[i - 1].height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.enable(gl.BLEND);
    for (let i = LEVELS - 1; i >= 1; i--) {
      uniforms = this.pass(programs.up, targets[i], { source: targets[i + 1].texture });
      gl.uniform2f(uniforms.texel, 1 / targets[i + 1].width, 1 / targets[i + 1].height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.disable(gl.BLEND);
    uniforms = this.pass(programs.composite, null, {
      video: this.front,
      light: targets[0].texture,
      bloom: targets[1].texture,
      ambient: targets[4].texture,
    });
    gl.uniform2f(uniforms.crop, ...this.crop());
    gl.uniform1f(uniforms.hasVideo, this.videoAspect ? 1 : 0);
    gl.uniform1f(uniforms.dim, dim);
    gl.uniform1f(uniforms.seed, Math.random() * 10);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const { key, picture, x, y, alpha } of labels) {
      if (!this.labels.has(key)) {
        this.labels.set(key, this.texture());
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      }
      uniforms = this.pass(programs.label, null, { source: this.labels.get(key) });
      gl.uniform4f(uniforms.box, x, y, picture.width, picture.height);
      gl.uniform2f(uniforms.stage, ...stage);
      gl.uniform1f(uniforms.alpha, alpha);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
}
