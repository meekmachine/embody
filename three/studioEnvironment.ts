import { BackSide, Color, Float32BufferAttribute, Mesh, MeshBasicMaterial, PlaneGeometry, Scene, SphereGeometry } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export const CHARACTER_ENVIRONMENT_PRESETS = {
  studio: 'Studio',
  daylight: 'Daylight',
  overcast: 'Overcast',
  sunset: 'Sunset',
  interior: 'Interior',
} as const;
export type CharacterEnvironmentPresetId = keyof typeof CHARACTER_ENVIRONMENT_PRESETS;
export const CHARACTER_ENVIRONMENT_PRESET_IDS = Object.keys(CHARACTER_ENVIRONMENT_PRESETS) as readonly CharacterEnvironmentPresetId[];

type LightPanel = {
  position: [number, number, number];
  size: [number, number];
  color: number;
  radiance: number;
};

type GeneratedEnvironment = {
  zenith: number;
  horizon: number;
  ground: number;
  skyRadiance: number;
  panels: readonly LightPanel[];
};

const ENVIRONMENTS: Record<Exclude<CharacterEnvironmentPresetId, 'studio'>, GeneratedEnvironment> = {
  daylight: {
    zenith: 0x7eb4ff, horizon: 0xddeaff, ground: 0x656762, skyRadiance: 1.45,
    panels: [{ position: [6, 7, 2], size: [1.3, 1.3], color: 0xfff1d6, radiance: 21 }],
  },
  overcast: {
    zenith: 0xe5eaf2, horizon: 0xbfc9d4, ground: 0x66696f, skyRadiance: 1.35,
    panels: [{ position: [-2, 6, 3], size: [6, 4], color: 0xdeedff, radiance: 2.2 }],
  },
  sunset: {
    zenith: 0x676bae, horizon: 0xe9a477, ground: 0x594352, skyRadiance: 0.85,
    panels: [{ position: [6, 1.8, -3], size: [1.9, 1.15], color: 0xffaf58, radiance: 24 }],
  },
  interior: {
    zenith: 0xad9e88, horizon: 0x8b7767, ground: 0x695344, skyRadiance: 0.85,
    panels: [
      { position: [-5, 3, 4], size: [2.8, 4], color: 0xdbe8ff, radiance: 6.5 },
      { position: [3, 4, -5], size: [1.6, 1.2], color: 0xffc68b, radiance: 4.2 },
    ],
  },
};

/** Build a capture-only sky and bright emitters in linear color space. */
export function createStudioEnvironment(preset: CharacterEnvironmentPresetId): Scene & { dispose(): void } {
  if (preset === 'studio') return new RoomEnvironment();

  const settings = ENVIRONMENTS[preset];
  const scene = new Scene();
  scene.name = `CharacterEnvironment:${preset}`;
  const geometry = new SphereGeometry(24, 48, 24);
  const positions = geometry.getAttribute('position');
  const zenith = new Color(settings.zenith);
  const horizon = new Color(settings.horizon);
  const ground = new Color(settings.ground);
  const color = new Color();
  const colors = new Float32Array(positions.count * 3);
  for (let index = 0; index < positions.count; index++) {
    const height = positions.getY(index) / 24;
    color.copy(horizon).lerp(height >= 0 ? zenith : ground, Math.sqrt(Math.abs(height)));
    color.multiplyScalar(settings.skyRadiance).toArray(colors, index * 3);
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const sky = new Mesh(geometry, new MeshBasicMaterial({ side: BackSide, vertexColors: true, toneMapped: false }));
  const emitters = settings.panels.map(({ position, size, color, radiance }) => {
    const material = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(radiance), toneMapped: false });
    const panel = new Mesh(new PlaneGeometry(...size), material);
    panel.position.set(...position);
    panel.lookAt(0, 0, 0);
    return panel;
  });
  const meshes = [sky, ...emitters];
  scene.add(...meshes);
  return Object.assign(scene, {
    dispose() {
      scene.remove(...meshes);
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  });
}
