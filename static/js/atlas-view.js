"use strict";

// Positions and camera transforms use the capture convention: right, down, forward.
class AtlasView {
    constructor(canvas, poster, status, resetButton) {
        this.canvas = canvas;
        this.poster = poster;
        this.status = status;
        this.resetButton = resetButton;
        this.meshes = [];
        this.pointers = new Map();
        this.frame = 0;
        this.revision = 0;
        this.reset();
        this.bindNavigation();
        new ResizeObserver(() => this.draw()).observe(canvas);
        canvas.addEventListener("webglcontextlost", (event) => {
            event.preventDefault();
            this.revision++;
            this.scene = null;
            this.meshes = [];
            this.gl = null;
            this.showStatus("3D paused while graphics are unavailable.");
        });
        canvas.addEventListener("webglcontextrestored", () => this.load(this.base));
    }

    showStatus(message) {
        this.status.textContent = message;
        this.status.hidden = !message;
        this.canvas.style.visibility = message ? "hidden" : "visible";
        this.poster.hidden = !message;
        this.resetButton.disabled = Boolean(message);
    }

    setupGL() {
        const gl = this.canvas.getContext("webgl2", { antialias: true, alpha: true });
        if (!gl) throw new Error("WebGL 2 unavailable");
        const program = gl.createProgram();
        const shaders = [
            [
                gl.VERTEX_SHADER,
                `#version 300 es
                layout(location=0) in vec3 position;
                layout(location=1) in vec3 normal;
                layout(location=2) in vec2 uv;
                uniform mat4 view, model;
                uniform vec4 lens;
                out vec3 eyeNormal;
                out vec2 texCoord;
                void main() {
                    mat4 pose = view * model;
                    vec3 p = (pose * vec4(position, 1.)).xyz;
                    gl_Position = vec4(lens.x*p.x + lens.z*p.z,
                                      -lens.y*p.y + lens.w*p.z,
                                      1.0025*p.z - 0.020025, p.z);
                    eyeNormal = mat3(pose) * normal;
                    texCoord = vec2(uv.x, 1.-uv.y);
                }`,
            ],
            [
                gl.FRAGMENT_SHADER,
                `#version 300 es
                precision highp float;
                in vec3 eyeNormal;
                in vec2 texCoord;
                uniform sampler2D surface;
                uniform vec3 base;
                out vec4 pixel;
                void main() {
                    vec3 n = normalize(eyeNormal);
                    float key = max(0.,dot(n,vec3(-.42,-.62,-.66)));
                    float fill = max(0.,dot(n,vec3(.78,.38,-.48)));
                    pixel = vec4(texture(surface,texCoord).rgb * base * (.58+.42*key+.12*fill),1.);
                }`,
            ],
        ];
        for (const [kind, source] of shaders) {
            const shader = gl.createShader(kind);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
                throw new Error(gl.getShaderInfoLog(shader));
            gl.attachShader(program, shader);
            gl.deleteShader(shader);
        }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS))
            throw new Error(gl.getProgramInfoLog(program));
        gl.useProgram(program);
        this.uniforms = Object.fromEntries(
            ["lens", "view", "model", "base"].map((name) => [
                name,
                gl.getUniformLocation(program, name),
            ]),
        );
        gl.enable(gl.DEPTH_TEST);
        this.white = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.white);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            1,
            1,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            new Uint8Array([255, 255, 255, 255]),
        );
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        this.gl = gl;
    }

    static readPacket(url) {
        return new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = url;
            script.onload = () => {
                const packet = script.atlasScene;
                script.remove();
                packet ? resolve(packet) : reject(new Error("Invalid scene"));
            };
            script.onerror = () => {
                script.remove();
                reject(new Error("Missing scene"));
            };
            document.head.append(script);
        });
    }

    async load(base) {
        this.base = base;
        const revision = ++this.revision;
        this.disposeScene();
        this.reset();
        this.poster.src = base + "-3d.webp";
        this.showStatus("Loading 3D…");
        try {
            if (!this.gl) this.setupGL();
            const packet = await AtlasView.readPacket(base + "-scene.js");
            if (revision !== this.revision) return;
            const text = atob(packet.data);
            const bytes = new Uint8Array(text.length);
            for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
            const stream = new Blob([bytes])
                .stream()
                .pipeThrough(new DecompressionStream("gzip"));
            const buffer = await new Response(stream).arrayBuffer();
            if (revision !== this.revision) return;
            const array = (Type, [offset, length]) => new Type(buffer, offset, length);
            const hand = packet.hand;
            const positions = new Float32Array(hand.vertices * 3);
            const normals = new Float32Array(positions.length);
            const samples = array(Uint16Array, hand.deltas);
            for (let i = positions.length; i < samples.length; i++)
                samples[i] += samples[i - positions.length];
            const indices = array(Uint32Array, hand.faces);
            this.addMesh(
                positions,
                normals,
                indices,
                null,
                [211 / 255, 178 / 255, 149 / 255],
                null,
                true,
            );
            for (const item of packet.objects) {
                if (revision !== this.revision) return;
                const q = array(Uint16Array, item.positions);
                const points = Float32Array.from(
                    q,
                    (v, i) => item.low[i % 3] + v * item.scale,
                );
                const directions = Float32Array.from(
                    array(Int8Array, item.normals),
                    (v) => v / 127,
                );
                const mesh = this.addMesh(
                    points,
                    directions,
                    array(Uint32Array, item.faces),
                    item.uv && array(Float32Array, item.uv),
                    item.color,
                    array(Float32Array, item.poses),
                    false,
                );
                if (item.texture) {
                    const bitmap = await createImageBitmap(
                        new Blob([array(Uint8Array, item.texture)], {
                            type: "image/webp",
                        }),
                    );
                    if (revision !== this.revision) {
                        bitmap.close();
                        return;
                    }
                    const gl = this.gl;
                    mesh.texture = gl.createTexture();
                    gl.bindTexture(gl.TEXTURE_2D, mesh.texture);
                    gl.texImage2D(
                        gl.TEXTURE_2D,
                        0,
                        gl.RGBA,
                        gl.RGBA,
                        gl.UNSIGNED_BYTE,
                        bitmap,
                    );
                    gl.generateMipmap(gl.TEXTURE_2D);
                    bitmap.close();
                }
            }
            const [w, h] = packet.panel,
                [fx, fy, cx, cy] = packet.lens;
            this.scene = {
                samples,
                positions,
                normals,
                indices,
                hand,
                count: packet.frameCount,
                lens: [(2 * fx) / w, (2 * fy) / h, (2 * cx) / w - 1, 1 - (2 * cy) / h],
                pivot: [
                    ((w / 2 - cx) * packet.depth) / fx,
                    ((h / 2 - cy) * packet.depth) / fy,
                    packet.depth,
                ],
            };
            this.showStatus("");
            this.lastFrame = -1;
            this.setFrame(this.frame);
        } catch (error) {
            if (revision !== this.revision) return;
            this.disposeScene();
            this.showStatus("Interactive 3D unavailable · first frame shown");
            console.warn("Atlas 3D:", error.message);
        }
    }

    addMesh(points, normals, indices, uv, color, poses, dynamic) {
        const gl = this.gl;
        const mesh = {
            vao: gl.createVertexArray(),
            buffers: [],
            count: indices.length,
            color,
            poses,
            texture: this.white,
        };
        this.meshes.push(mesh);
        gl.bindVertexArray(mesh.vao);
        const attribute = (index, size, values) => {
            const buffer = gl.createBuffer();
            mesh.buffers.push(buffer);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(
                gl.ARRAY_BUFFER,
                values,
                dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW,
            );
            gl.enableVertexAttribArray(index);
            gl.vertexAttribPointer(index, size, gl.FLOAT, false, 0, 0);
        };
        attribute(0, 3, points);
        attribute(1, 3, normals);
        if (uv) attribute(2, 2, uv);
        const elements = gl.createBuffer();
        mesh.buffers.push(elements);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        return mesh;
    }

    disposeScene() {
        this.scene = null;
        for (const mesh of this.meshes) {
            this.gl.deleteVertexArray(mesh.vao);
            for (const buffer of mesh.buffers) this.gl.deleteBuffer(buffer);
            if (mesh.texture !== this.white) this.gl.deleteTexture(mesh.texture);
        }
        this.meshes = [];
    }

    setFrame(index) {
        this.frame = index;
        if (!this.scene) return;
        const { samples, positions, normals, indices, hand, count } = this.scene;
        index = Math.max(0, Math.min(count - 1, index));
        if (index === this.lastFrame) return;
        this.lastFrame = index;
        const start = index * positions.length;
        for (let i = 0; i < positions.length; i += 3) {
            for (let axis = 0; axis < 3; axis++)
                positions[i + axis] =
                    hand.origin[axis] + samples[start + i + axis] * hand.quantum;
        }
        normals.fill(0);
        for (let i = 0; i < indices.length; i += 3) {
            const a = indices[i] * 3,
                b = indices[i + 1] * 3,
                c = indices[i + 2] * 3;
            const bx = positions[b] - positions[a],
                by = positions[b + 1] - positions[a + 1],
                bz = positions[b + 2] - positions[a + 2];
            const cx = positions[c] - positions[a],
                cy = positions[c + 1] - positions[a + 1],
                cz = positions[c + 2] - positions[a + 2];
            const nx = by * cz - bz * cy,
                ny = bz * cx - bx * cz,
                nz = bx * cy - by * cx;
            for (let v = 0; v < 3; v++) {
                const j = indices[i + v] * 3;
                normals[j] += nx;
                normals[j + 1] += ny;
                normals[j + 2] += nz;
            }
        }
        for (let i = 0; i < normals.length; i += 3) {
            const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
            normals[i] /= length;
            normals[i + 1] /= length;
            normals[i + 2] /= length;
        }
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.meshes[0].buffers[0]);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.meshes[0].buffers[1]);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, normals);
        this.draw();
    }

    draw() {
        if (!this.scene) return;
        const gl = this.gl,
            canvas = this.canvas,
            dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(canvas.clientWidth * dpr),
            h = Math.round(canvas.clientHeight * dpr);
        if (w === 0 || h === 0) return;
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        gl.viewport(0, 0, w, h);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const [x, y, z] = this.scene.pivot;
        const a = Math.cos(this.yaw),
            b = Math.sin(this.yaw),
            c = Math.cos(this.pitch),
            d = Math.sin(this.pitch);
        // Rotate about the point at the middle of the calibrated crop, then dolly.
        const tx = x * this.distance - a * x - b * z;
        const ty = y * this.distance - d * b * x - c * y + d * a * z;
        const tz = z * this.distance + c * b * x - d * y - c * a * z;
        const view = [
            a,
            d * b,
            -c * b,
            0,
            0,
            c,
            d,
            0,
            b,
            -d * a,
            c * a,
            0,
            tx,
            ty,
            tz,
            1,
        ];
        gl.uniformMatrix4fv(this.uniforms.view, false, view);
        gl.uniform4fv(this.uniforms.lens, this.scene.lens);
        const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        for (const mesh of this.meshes) {
            const offset = this.lastFrame * 16;
            gl.uniformMatrix4fv(
                this.uniforms.model,
                false,
                mesh.poses ? mesh.poses.subarray(offset, offset + 16) : identity,
            );
            gl.uniform3fv(this.uniforms.base, mesh.color);
            gl.bindTexture(gl.TEXTURE_2D, mesh.texture);
            gl.bindVertexArray(mesh.vao);
            gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
        }
        gl.bindVertexArray(null);
    }

    reset() {
        this.yaw = 0;
        this.pitch = 0;
        this.distance = 1;
        this.draw();
    }
    zoom(factor) {
        this.distance = Math.min(2.6, Math.max(0.36, this.distance * factor));
        this.draw();
    }
    orbit(dx, dy) {
        this.yaw += dx;
        this.pitch = Math.max(-1.52, Math.min(1.52, this.pitch + dy));
        this.draw();
    }

    bindNavigation() {
        const c = this.canvas,
            points = this.pointers;
        const spread = () => {
            const [a, b] = points.values();
            return Math.hypot(a.x - b.x, a.y - b.y);
        };
        c.addEventListener("pointerdown", (e) => {
            if (!this.scene || (e.pointerType === "mouse" && e.button !== 0)) return;
            c.focus({ preventScroll: true });
            c.setPointerCapture(e.pointerId);
            points.set(e.pointerId, { x: e.clientX, y: e.clientY });
        });
        c.addEventListener("pointermove", (e) => {
            if (!points.has(e.pointerId)) return;
            const old = points.get(e.pointerId);
            const previous = points.size === 2 ? spread() : 0;
            points.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (points.size === 1)
                this.orbit((e.clientX - old.x) * 0.012, (old.y - e.clientY) * 0.012);
            if (previous > 0 && spread() > 0) this.zoom(previous / spread());
        });
        for (const event of ["pointerup", "pointercancel", "lostpointercapture"])
            c.addEventListener(event, (e) => points.delete(e.pointerId));
        c.addEventListener(
            "wheel",
            (e) => {
                e.preventDefault();
                const pixels =
                    e.deltaY *
                    (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? c.clientHeight : 1);
                this.zoom(Math.exp(Math.max(-1, Math.min(1, pixels * 0.002))));
            },
            { passive: false },
        );
        const keys = {
            ArrowLeft: () => this.orbit(-0.14, 0),
            ArrowRight: () => this.orbit(0.14, 0),
            ArrowUp: () => this.orbit(0, -0.14),
            ArrowDown: () => this.orbit(0, 0.14),
            "+": () => this.zoom(0.85),
            "=": () => this.zoom(0.85),
            "-": () => this.zoom(1 / 0.85),
            Home: () => this.reset(),
        };
        c.addEventListener("keydown", (e) => {
            if (keys[e.key]) {
                e.preventDefault();
                keys[e.key]();
            }
        });
        this.resetButton.addEventListener("click", () => this.reset());
        // A tap immediately after a pinch can deliver pointerup without a click.
        this.resetButton.addEventListener("pointerup", (e) => {
            if (
                e.pointerType === "touch" &&
                e.isPrimary &&
                document.elementFromPoint(e.clientX, e.clientY) === this.resetButton
            ) {
                this.reset();
            }
        });
    }
}
