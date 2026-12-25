// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { MeshoptDecoder } from 'meshoptimizer/decoder'
import {
  AmbientLight,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  FrontSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  type MeshStandardMaterial,
  NeutralToneMapping,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { HEIGHT, type Key, WIDTH } from './device.ts'
import { DISTANCE } from './pose.ts'
import model from './models/display-board.glb.gz'

/** The glass, in centimeters. The buttons stick out by a fifth of a millimeter. */
export const BOARD = { width: 5.06, height: 7.31 }
/** The lit part of the panel, in centimeters. */
export const PANEL = { width: 4.32, height: 5.76 }
const TRAVEL = 0.045
/** Whole steps keep the pixels of the panel square and sharp when the texture gets smaller. */
const SHARP = 3

/** Where the board is on the page, in CSS pixels, and how it is turned. */
export interface Pose {
  x: number
  y: number
  /** CSS pixels for one centimeter. */
  scale: number
  yaw: number
  pitch: number
  roll: number
}
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

async function load() {
  const unzipped = new Response(new Blob([model]).stream().pipeThrough(new DecompressionStream('gzip')))
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const gltf = await loader.parseAsync(await unzipped.arrayBuffer(), '')
  return gltf.scene
}

// The mesh has no texture coordinates. The grain comes from the position on the board.
const grain = `
float hash3(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x), mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x), mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z);
}`
function addGrain(material: MeshStandardMaterial, size: number, amount: number) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.grainSize = { value: size }
    shader.uniforms.grainAmount = { value: amount }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrain;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvGrain = transformed * length(modelMatrix[0].xyz);',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vGrain;\nuniform float grainSize;\nuniform float grainAmount;' +
          grain,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float grainFade = clamp(1.5 - length(fwidth(vGrain * grainSize)), 0., 1.);
        float grainValue = noise3(vGrain * grainSize) * .65 + noise3(vGrain * grainSize * 2.7) * .35 - .5;
        roughnessFactor = clamp(roughnessFactor * (1. + grainValue * grainAmount * grainFade), .04, 1.);
        diffuseColor.rgb *= 1. + grainValue * grainAmount * .22 * grainFade;`,
      )
  }
  material.customProgramCacheKey = () => 'grain'
}

type Finish = Partial<
  Pick<MeshPhysicalMaterial, 'metalness' | 'roughness' | 'clearcoat' | 'clearcoatRoughness'>
> & {
  color?: number
  grain?: [number, number]
}
/** What differs from the Blender scene, where Cycles does more of the work. */
const finishes: Record<string, Finish> = {
  'Solder mask': {
    color: 0x0a3d94,
    metalness: 0,
    roughness: 0.52,
    clearcoat: 0.75,
    clearcoatRoughness: 0.24,
    grain: [42, 0.5],
  },
  Traces: { color: 0x0d4fb4, metalness: 0.05, roughness: 0.45, clearcoat: 0.75, clearcoatRoughness: 0.2 },
  Substrate: { color: 0x0a2f6e, metalness: 0, roughness: 0.6 },
  'FR4 edge': { metalness: 0, roughness: 0.75, grain: [50, 0.9] },
  Silkscreen: { metalness: 0, roughness: 0.6 },
  'Glass edge': { metalness: 0, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.03 },
  'Glass surround': { metalness: 0, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03 },
  Gold: { metalness: 1, roughness: 0.27, grain: [60, 0.5] },
  Tin: { metalness: 1, roughness: 0.32, grain: [70, 0.7] },
  Steel: { metalness: 1, roughness: 0.28, grain: [50, 0.5] },
  'Nickel shield': { metalness: 1, roughness: 0.3, grain: [45, 0.5] },
  'Ni plated brass': { metalness: 1, roughness: 0.28, grain: [45, 0.5] },
  Resin: { metalness: 0, roughness: 0.62, grain: [52, 0.8] },
  Polymer: { metalness: 0, roughness: 0.55, grain: [52, 0.7] },
  'Plastic latch': { metalness: 0, roughness: 0.48, grain: [48, 0.6] },
  'JST housing': { metalness: 0, roughness: 0.42, grain: [38, 0.4] },
  'LCD carrier': { metalness: 0, roughness: 0.4 },
  'FPC amber': { metalness: 0.1, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2 },
}
const sheets = new Set(['Silkscreen', 'Etching', 'Traces', 'Via', 'Substrate'])
function finish(root: Object3D) {
  const done = new Map<string, MeshPhysicalMaterial>()
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return
    node.castShadow = node.receiveShadow = !/^Glass/.test((node.material as MeshStandardMaterial).name)
    const from = node.material as MeshStandardMaterial
    let material = done.get(from.name)
    if (!material) {
      const { grain: texture, color, ...rest } = finishes[from.name] ?? {}
      material = new MeshPhysicalMaterial({
        name: from.name,
        color: color ?? from.color,
        metalness: from.metalness,
        roughness: from.roughness,
        // Printed parts are flat sheets. For closed parts, thin walls that face away can shine through.
        side: sheets.has(from.name) ? DoubleSide : FrontSide,
        ...rest,
      })
      if (texture) addGrain(material, ...texture)
      done.set(from.name, material)
    }
    node.material = material
  })
}

/** A dark studio with softboxes. It makes the reflections, so that no picture must be loaded. */
function studio() {
  const scene = new Scene()
  scene.background = new Color(0.12, 0.125, 0.135)
  const panel = (
    at: [number, number, number],
    width: number,
    height: number,
    power: number,
    tint = 0xffffff,
  ) => {
    const light = new Mesh(
      new PlaneGeometry(width, height),
      new MeshBasicMaterial({ color: new Color(tint).multiplyScalar(power), side: DoubleSide }),
    )
    light.position.set(...at)
    light.lookAt(0, 0, 0)
    scene.add(light)
  }
  panel([-6, 7, 5], 6, 4, 9)
  panel([8, 3, 2], 2, 7, 7, 0xeaf3ff)
  panel([-8, -1, -3], 2, 8, 6, 0xeaf3ff)
  panel([0, 8, -6], 9, 3, 7)
  panel([3, -7, 5], 7, 2, 1.6, 0xfff1e0)
  panel([5, 4, -8], 4, 4, 4)
  // The glass faces these two. They separate the black frame from the dark page.
  panel([-6, -5, 9], 7, 5, 0.8)
  panel([-9, 1.5, 7], 1.2, 9, 1.2)
  return scene
}

function shadowSprite() {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { strength: { value: 0.3 }, size: { value: new Vector2() }, blur: { value: 0.55 } },
    vertexShader: `varying vec2 at; uniform vec2 size; uniform float blur;
      void main() { at = position.xy * (size + 2. * blur); gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 0., 1.); }`,
    fragmentShader: `varying vec2 at; uniform vec2 size; uniform float blur; uniform float strength;
      void main() {
        vec2 q = abs(at) - size * .5 + blur;
        float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - blur;
        gl_FragColor = vec4(0., 0., 0., strength * pow(smoothstep(blur, -blur, d), 1.4));
      }`,
  })
  return new Mesh(new PlaneGeometry(1, 1), material)
}

export async function boardScene(canvas: HTMLCanvasElement) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true })
  renderer.toneMapping = NeutralToneMapping
  renderer.outputColorSpace = SRGBColorSpace
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  renderer.setClearColor(0, 0)

  const scene = new Scene()
  const camera = new PerspectiveCamera()
  camera.position.z = DISTANCE
  camera.updateMatrixWorld()
  const maker = new PMREMGenerator(renderer)
  const environment = maker.fromScene(studio(), 0.06)
  maker.dispose()
  scene.environment = environment.texture

  const sun = new DirectionalLight(0xffffff, 1.6)
  sun.position.set(-5, 9, 12)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 4, far: 28 })
  sun.shadow.bias = -0.0006
  sun.shadow.normalBias = 0.012
  sun.shadow.radius = 3
  scene.add(sun, new AmbientLight(0xffffff, 0.25))

  const board = new Group()
  board.rotation.order = 'YXZ'
  const parts = await load()
  finish(parts)
  board.add(parts)
  scene.add(board)
  const shadow = shadowSprite()
  shadow.renderOrder = -1
  scene.add(shadow)

  // The visible picture is several times larger than the panel, so that each pixel keeps its hard edge.
  const small = document.createElement('canvas')
  small.width = WIDTH
  small.height = HEIGHT
  const large = document.createElement('canvas')
  large.width = WIDTH * SHARP
  large.height = HEIGHT * SHARP
  const smallContext = small.getContext('2d') as CanvasRenderingContext2D
  const largeContext = large.getContext('2d') as CanvasRenderingContext2D
  largeContext.fillRect(0, 0, large.width, large.height)
  largeContext.imageSmoothingEnabled = false
  const picture = new CanvasTexture(large)
  picture.colorSpace = SRGBColorSpace
  picture.minFilter = LinearMipmapLinearFilter
  picture.magFilter = LinearFilter
  picture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())

  const screen = parts.getObjectByName('screen') as Mesh
  screen.geometry.computeBoundingBox()
  const middle = new Vector3()
  screen.updateWorldMatrix(true, false)
  screen.geometry.boundingBox?.applyMatrix4(screen.matrixWorld).getCenter(middle)
  screen.visible = false
  // The picture shines through the glass. The black base adds only the reflections of the glass.
  const display = new Mesh(
    new PlaneGeometry(PANEL.width, PANEL.height),
    new MeshPhysicalMaterial({
      color: 0,
      roughness: 0.1,
      emissive: 0xffffff,
      emissiveMap: picture,
      envMap: environment.texture,
      envMapIntensity: 0.12,
    }),
  )
  display.material.toneMapped = false
  display.position.copy(middle)
  // The gap to the glass is too small for the depth buffer when the board is small.
  display.position.z += 0.01
  board.add(display)
  // Edge smoothing can let thin parts behind the glass through. While the front is visible, nothing
  // covers it, so it goes over the finished board with a new depth buffer.
  const glass: Mesh[] = []
  parts.traverse((node) => {
    if (node instanceof Mesh && node.material.name.startsWith('Glass')) glass.push(node)
  })
  for (const node of [...glass, display]) node.renderOrder = 2
  // A softbox in the whole glass would turn the black frame gray.
  for (const node of glass) {
    const material = node.material as MeshPhysicalMaterial
    material.envMap = environment.texture
    material.envMapIntensity = 0.4
  }
  const [outwards, toCamera] = [new Vector3(), new Vector3()]
  glass[0].renderOrder = 1
  glass[0].onBeforeRender = () => {
    outwards.set(0, 0, 1).transformDirection(board.matrixWorld)
    toCamera.copy(middle).applyMatrix4(board.matrixWorld).sub(camera.position).negate()
    if (outwards.dot(toCamera) > 0) renderer.clearDepth()
  }

  const buttons = Object.fromEntries(
    (['boot', 'reset', 'wake'] as Key[]).map((key) => {
      const node = parts.getObjectByName('button-' + key) as Mesh
      const center = new Vector3()
      node.geometry.computeBoundingBox()
      node.updateWorldMatrix(true, false)
      node.geometry.boundingBox?.clone().applyMatrix4(node.matrixWorld).getCenter(center)
      return [key, { node, center, rest: node.position.x }]
    }),
  ) as Record<Key, { node: Mesh; center: Vector3; rest: number }>

  let view: Box = { x: 0, y: 0, width: 1, height: 1 }
  let ratio = 0
  function place(pose: Pose) {
    board.rotation.set(pose.pitch, pose.yaw, pose.roll)
    board.updateMatrixWorld(true)
    // The perspective stays centered on the board, wherever it is on the page.
    const zoom = pose.scale * DISTANCE
    const [near, far] = [DISTANCE - 12, DISTANCE + 12]
    camera.projectionMatrix.set(
      ...([(2 * zoom) / view.width, 0, 1 - (2 * (pose.x - view.x)) / view.width, 0] as const),
      ...([0, (2 * zoom) / view.height, (2 * (pose.y - view.y)) / view.height - 1, 0] as const),
      ...([0, 0, -(far + near) / (far - near), (-2 * far * near) / (far - near)] as const),
      ...([0, 0, -1, 0] as const),
    )
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  }
  const point = new Vector3()
  function onPage(local: Vector3) {
    point.copy(local).applyMatrix4(board.matrixWorld).project(camera)
    return {
      x: view.x + ((point.x + 1) / 2) * view.width,
      y: view.y + ((1 - point.y) / 2) * view.height,
    }
  }
  await renderer.compileAsync(scene, camera)
  const ray = new Raycaster()
  const pointer = new Vector2()
  return {
    draw(pose: Pose, box: Box) {
      const wanted = Math.min(devicePixelRatio || 1, 2)
      if (box.width !== view.width || box.height !== view.height || wanted !== ratio) {
        ratio = wanted
        renderer.setPixelRatio(ratio)
        renderer.setSize(box.width, box.height, false)
      }
      view = box
      place(pose)
      const turn = Math.abs(Math.cos(pose.yaw))
      shadow.position.set(0.12, -0.5, -4)
      shadow.material.uniforms.size.value.set(BOARD.width * Math.max(0.16, turn), BOARD.height)
      renderer.render(scene, camera)
    },
    show(pixels: Uint8ClampedArray<ArrayBuffer>) {
      smallContext.putImageData(new ImageData(pixels, WIDTH, HEIGHT), 0, 0)
      largeContext.drawImage(small, 0, 0, large.width, large.height)
      picture.needsUpdate = true
    },
    push(key: Key, down: boolean) {
      const { node, rest } = buttons[key]
      node.position.x = rest - (down ? TRAVEL : 0)
    },
    /** The panel pixel at a point of the page. A finger that slides off the panel has none. */
    pixel(x: number, y: number) {
      pointer.set(((x - view.x) / view.width) * 2 - 1, 1 - ((y - view.y) / view.height) * 2)
      ray.setFromCamera(pointer, camera)
      const uv = ray.intersectObject(display, false)[0]?.uv
      if (!uv) return
      return {
        x: Math.min(WIDTH - 1, Math.floor(uv.x * WIDTH)),
        y: Math.min(HEIGHT - 1, Math.floor((1 - uv.y) * HEIGHT)),
      }
    },
    /** Where a point of the page hits the board, from -1 to 1 on each axis. Up is positive. */
    hit(x: number, y: number) {
      pointer.set(((x - view.x) / view.width) * 2 - 1, 1 - ((y - view.y) / view.height) * 2)
      ray.setFromCamera(pointer, camera)
      const at = ray.intersectObject(parts, true)[0]?.point
      if (!at) return
      board.worldToLocal(at)
      const part = (value: number, size: number) => Math.max(-1, Math.min(1, (2 * value) / size))
      return { x: part(at.x, BOARD.width), y: part(at.y, BOARD.height) }
    },
    /** Where the controls are for this pose, without drawing. */
    controls(pose: Pose) {
      place(pose)
      const half = new Vector3(PANEL.width / 2, PANEL.height / 2, 0)
      const corners = [
        [-1, 1],
        [1, 1],
        [1, -1],
        [-1, -1],
      ].map(([sx, sy]) => onPage(new Vector3(sx * half.x, sy * half.y, 0).add(middle)))
      return {
        panel: corners,
        boot: onPage(buttons.boot.center),
        reset: onPage(buttons.reset.center),
        wake: onPage(buttons.wake.center),
      }
    },
    theme(dark: boolean) {
      shadow.material.uniforms.strength.value = dark ? 0.62 : 0.3
      scene.environmentIntensity = dark ? 0.66 : 0.8
      sun.intensity = dark ? 1.5 : 1.9
      renderer.toneMappingExposure = dark ? 0.95 : 1
    },
    dispose() {
      environment.dispose()
      renderer.dispose()
    },
  }
}
type BoardScene = Awaited<ReturnType<typeof boardScene>>
/** What the page needs from a board. The pictures in flat.ts have one image for each state. */
export type Renderer = Omit<BoardScene, 'draw'> & { draw(pose: Pose, box: Box, open: boolean): void }
