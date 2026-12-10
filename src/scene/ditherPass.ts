import * as THREE from 'three'

/** How many screen pixels (CSS px) one dithered pixel covers. */
const PIXEL_SIZE = 2

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

// Ordered (Bayer 4x4) dithering of the scene's brightness down to three inks:
// ink, slate and paper. The threshold pattern is aligned to the low-res pixel
// grid so every dithered dot is one chunky pixel.
const FRAGMENT = /* glsl */ `
  uniform sampler2D tScene;
  uniform float pixelScale;
  uniform vec3 ink;
  uniform vec3 slate;
  uniform vec3 paper;
  varying vec2 vUv;

  float bayer4(vec2 p) {
    int x = int(mod(p.x, 4.0));
    int y = int(mod(p.y, 4.0));
    int i = x + y * 4;
    int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
    return (float(m[i]) + 0.5) / 16.0;
  }

  void main() {
    vec3 linear = texture2D(tScene, vUv).rgb;
    float lum = pow(dot(linear, vec3(0.2126, 0.7152, 0.0722)), 1.0 / 2.2);
    // A little contrast so paper and ink come out solid and only the mid-tones dither.
    lum = smoothstep(0.1, 0.88, lum);
    float threshold = bayer4(floor(gl_FragCoord.xy / pixelScale));

    // Two bands: ink -> slate below the middle, slate -> paper above it.
    float band = lum * 2.0;
    vec3 colour;
    if (band < 1.0) colour = band > threshold ? slate : ink;
    else colour = band - 1.0 > threshold ? paper : slate;
    gl_FragColor = vec4(colour, 1.0);
  }
`

const srgb = (hex: number) => {
  const c = new THREE.Color()
  c.setHex(hex, THREE.LinearSRGBColorSpace) // written straight to the screen, no conversion
  return c
}

/**
 * Renders the scene at a fraction of the screen resolution, then draws it to
 * the screen dithered to the three-ink palette with hard, unfiltered pixels.
 */
export class DitherPass {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  })
  private readonly quadScene = new THREE.Scene()
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly material: THREE.ShaderMaterial

  constructor(palette: { ink: number; slate: number; paper: number }) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        tScene: { value: this.target.texture },
        pixelScale: { value: PIXEL_SIZE },
        ink: { value: srgb(palette.ink) },
        slate: { value: srgb(palette.slate) },
        paper: { value: srgb(palette.paper) },
      },
      depthTest: false,
      depthWrite: false,
    })
    this.quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material))
  }

  /** Call on resize with the size of the canvas in CSS pixels. */
  setSize(width: number, height: number, pixelRatio: number): void {
    this.target.setSize(Math.max(1, Math.floor(width / PIXEL_SIZE)), Math.max(1, Math.floor(height / PIXEL_SIZE)))
    this.material.uniforms.pixelScale.value = PIXEL_SIZE * pixelRatio
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    renderer.setRenderTarget(this.target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.render(this.quadScene, this.quadCamera)
  }
}
